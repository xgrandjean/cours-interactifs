// ============================================================================
// STORAGE.JS — Couche d'abstraction pour le stockage des données
// ============================================================================
// Chargé EN PREMIER avant tout autre script qui utilise le stockage.
//
// Responsabilités de CE fichier uniquement :
//   - Charger config.json et instancier le bon provider
//   - Maintenir le cache localStorage (lecture offline)
//   - Gérer la queue d'opérations hors-ligne et la resynchronisation
//   - Afficher la bannière de statut
//
// Les providers (provider.supabase.js, provider.sqlite.js) sont de simples
// clients HTTP sans logique de cache. Tout le cache est ici.
//
// API publique :
//   await storage.get(key)     → valeur ou null (cache si hors-ligne)
//   await storage.set(key, v)  → upsert (queue si hors-ligne)
//   await storage.remove(key)  → suppression (queue si hors-ligne)
//   await storage.keys()       → clés backend + clés en cache
// ============================================================================

// ============================================================================
// CONSTANTES
// ============================================================================

const STORAGE_KEYS = {
    COURSE_PROGRESS:      'course_progress',
    USER_PROGRESS:        'userProgress',
    USER_ANSWERS:         'userAnswers',
    QUESTION_ATTEMPTS:    'question_attempts',
    CHAPTER_CONFIG:       'chapter_config',
    COURSE_READ_PROGRESS: 'courseProgress'
};

const APP_CONFIG = {
    PASSING_SCORE:            80,
    SUCCESS_FEEDBACK_DURATION: 3000,
    ERROR_FEEDBACK_DURATION:   5000,
    MAX_NOTE:                 20
};

const SYNC_QUEUE_KEY  = '_sync_queue';
const CACHE_PREFIX    = '_cache_';

// Une lecture qui suit de près une écriture de CETTE page rend la valeur écrite (cache), sans
// interroger le serveur : c'est la parade du bug « mode examen qui se décoche ». Au-delà, ou pour
// une clé que la page n'a pas écrite, c'est le serveur qui fait foi (voir storage.get).
const FENETRE_ECRITURE_MS = 15000;
const _ecrituresRecentes = new Map();   // clé → instant de la dernière écriture de cette page
const _lecturesEnCours   = new Map();   // clé → promesse d'une lecture serveur déjà partie
const _ecrituresEnVol    = new Map();   // clé → { enCours, attente } (uneEcritureALaFois)
const ONLINE_BANNER_ID = 'storage-online-banner';

/**
 * Une seule exécution de `ecrire` à la fois pour une même clé (19/11/2026). Pendant qu'une
 * exécution tourne, les valeurs qui arrivent ne font que remplacer celle « en attente » : à la fin,
 * seule la DERNIÈRE part. Chaque appelant reçoit une promesse qui se résout quand SA valeur — ou
 * une plus récente — a été traitée. `ecrire` ne doit pas lever (storage._ecrire met en file).
 * Sert aussi à saveProgress (progressManager.js), par window.uneEcritureALaFois.
 */
function uneEcritureALaFois(cle, valeur, ecrire, carte = _ecrituresEnVol) {
    let etat = carte.get(cle);
    if (!etat) { etat = { enCours: null, attente: null }; carte.set(cle, etat); }

    if (etat.enCours) {
        if (!etat.attente) {
            let resoudre;
            const promesse = new Promise(r => { resoudre = r; });
            etat.attente = { valeur, promesse, resoudre };
        } else {
            etat.attente.valeur = valeur;
        }
        return etat.attente.promesse;
    }

    const lancer = (v) => {
        etat.enCours = (async () => {
            try {
                await ecrire(v);
            } catch (e) {
                console.warn('[storage] écriture de "' + cle + '" :', e && e.message);
            } finally {
                const suite = etat.attente;
                etat.attente = null;
                etat.enCours = null;
                if (suite) lancer(suite.valeur).then(suite.resoudre, suite.resoudre);
                else carte.delete(cle);
            }
        })();
        return etat.enCours;
    };
    return lancer(valeur);
}

// ============================================================================
// CACHE LOCAL
// ============================================================================

const Cache = {
    get(key) {
        const raw = localStorage.getItem(CACHE_PREFIX + key);
        if (raw === null) return null;
        try { return JSON.parse(raw); } catch { return null; }
    },
    set(key, value) {
        localStorage.setItem(CACHE_PREFIX + key, JSON.stringify(value));
    },
    remove(key) {
        localStorage.removeItem(CACHE_PREFIX + key);
    },
    keys() {
        const result = [];
        for (let i = 0; i < localStorage.length; i++) {
            const k = localStorage.key(i);
            if (k && k.startsWith(CACHE_PREFIX)) {
                result.push(k.slice(CACHE_PREFIX.length));
            }
        }
        return result;
    }
};

// ============================================================================
// QUEUE DE SYNCHRONISATION HORS-LIGNE
// ============================================================================

// FIABILISÉE LE 2026-11-19. Des élèves restaient « en attente » jusqu'à changer de page : la file
// n'était rejouée qu'au chargement d'une page, après une autre écriture réussie ou sur l'événement
// `online` — que le navigateur n'émet jamais quand c'est le SERVEUR qui ne répond pas. Désormais :
//   - une seule opération par clé : la dernière version remplace les précédentes (chaque copie
//     contient toute la progression ; en rejouer dix consommait la bande passante pour rien) ;
//   - une relance automatique (RELANCES_MS), et tout de suite au retour sur l'onglet ;
//   - une synchronisation déjà en cours n'est plus un échec (« undefined opération(s) ») : le
//     second appel attend la première ;
//   - ce qu'une écriture ajoute PENDANT un rejeu n'est plus effacé à la fin du rejeu ;
//   - avant de rejouer une progression, la garde des corrections du formateur
//     (window.StorageRejeu.avantRejeu, posée par progressManager.js).
const RELANCES_MS = [15000, 30000, 60000, 120000, 300000];

// RELANCE ÉTALÉE (19/11/2026). Appwrite autorise 120 écritures par minute pour toute la salle
// (mesuré), compteur remis à zéro à la minute pleine. Après un refus (429), toute la classe
// réessayait à +15 s, d'un bloc, et se refaisait refuser. Désormais : après un 429, on vise la
// minute suivante, à un instant tiré au hasard dans ses 20 premières secondes ; après une autre
// panne, le délai prévu ±20 %. Les élèves ne reviennent plus ensemble.
const ETALEMENT_429_MS = 20000;
function delaiRelance(rang, dernierStatut, maintenant = Date.now(), hasard = Math.random) {
    if (dernierStatut === 429) {
        const jusquALaMinute = 60000 - (maintenant % 60000);
        return jusquALaMinute + 1000 + Math.floor(hasard() * ETALEMENT_429_MS);
    }
    const base = RELANCES_MS[Math.min(rang, RELANCES_MS.length - 1)];
    return Math.round(base * (0.8 + 0.4 * hasard()));
}

// Une copie par clé, dans l'ordre de la DERNIÈRE écriture de chacune.
function compacterFile(queue) {
    const derniere = new Map();
    queue.forEach((op, i) => derniere.set(op && op.key, i));
    return queue.filter((op, i) => derniere.get(op && op.key) === i);
}

const SyncManager = {
    _syncing: false,
    _syncEnCours: null,   // la promesse du rejeu en cours : un second appel l'attend
    _minuterie: null,
    _essai: 0,            // rang dans RELANCES_MS
    _prochainEssai: 0,    // instant de la prochaine relance (pour la bannière)
    _dernierStatut: null, // code HTTP du dernier échec (429 : relance calée sur la minute)

    /** Retient la cause du dernier échec, pour le calendrier de relance. */
    noterEchec(e) {
        this._dernierStatut = (e && typeof e.status === 'number') ? e.status : null;
    },

    /**
     * Les opérations qui attendent VRAIMENT (un échec) : une sauvegarde simplement différée
     * (`differe`, sauvegarde groupée) n'est pas une attente à annoncer à l'élève.
     */
    enAttenteVisible() {
        return this.getQueue().filter(op => !op.differe).length;
    },

    _seq: 0,              // numéro d'ordre des opérations mises en file par CETTE page

    enqueue(operation) {
        const queue = this.getQueue().filter(op => op.key !== operation.key);
        queue.push({ ...operation, timestamp: Date.now(), seq: ++this._seq });
        localStorage.setItem(SYNC_QUEUE_KEY, JSON.stringify(queue));
    },

    getQueue() {
        let queue;
        try { queue = JSON.parse(localStorage.getItem(SYNC_QUEUE_KEY)) || []; }
        catch { return []; }
        if (!Array.isArray(queue)) return [];
        // Une file écrite avant le 2026-11-19 peut porter dix copies d'une même clé : elle est
        // ramenée à une seule par clé, et réécrite, à la première lecture.
        const compacte = compacterFile(queue);
        if (compacte.length !== queue.length) {
            try { localStorage.setItem(SYNC_QUEUE_KEY, JSON.stringify(compacte)); } catch { /* lecture seule */ }
        }
        return compacte;
    },

    clearQueue() {
        localStorage.removeItem(SYNC_QUEUE_KEY);
    },

    /**
     * Retire de la queue toutes les opérations dont la clé satisfait le prédicat.
     *
     * Nécessaire pour purger réellement des données : supprimer une clé ne suffit pas
     * si une écriture la concernant dort encore dans la queue — elle serait rejouée
     * au prochain chargement de page et recréerait la donnée effacée.
     *
     * @param {(cle: string) => boolean} predicat
     * @returns {number} nombre d'opérations retirées
     */
    dropQueued(predicat) {
        const queue = this.getQueue();
        if (queue.length === 0) return 0;

        const restantes = queue.filter(op => !predicat(op.key));
        const retirees  = queue.length - restantes.length;

        if (retirees > 0) {
            if (restantes.length > 0) localStorage.setItem(SYNC_QUEUE_KEY, JSON.stringify(restantes));
            else this.clearQueue();
        }
        return retirees;
    },

    /** Retire la copie de sécurité d'une sauvegarde groupée (`differe`) de `key` : rien de neuf à envoyer. */
    retirerDifferee(key) {
        const queue = this.getQueue();
        const restantes = queue.filter(op => !(op.key === key && op.differe));
        if (restantes.length === queue.length) return 0;
        if (restantes.length > 0) localStorage.setItem(SYNC_QUEUE_KEY, JSON.stringify(restantes));
        else this.clearQueue();
        return 1;
    },

    /**
     * Retire l'opération en file de `key` si elle a été mise en file AVANT `seqLimite` (rendue
     * caduque par une écriture partie après elle). Un numéro d'ordre et non une heure : deux
     * opérations dans la même milliseconde se distinguent. Une opération d'une page précédente
     * (sans `seq`) est toujours plus ancienne.
     */
    retirerAnciennes(key, seqLimite) {
        const queue = this.getQueue();
        const restantes = queue.filter(op => !(op.key === key && (op.seq || 0) <= seqLimite));
        if (restantes.length === queue.length) return 0;
        if (restantes.length > 0) localStorage.setItem(SYNC_QUEUE_KEY, JSON.stringify(restantes));
        else this.clearQueue();
        return queue.length - restantes.length;
    },

    hasPending() {
        return this.getQueue().length > 0;
    },

    /** Une écriture de cette clé attend-elle d'être rejouée (hors ligne) ? */
    hasPendingFor(key) {
        return this.getQueue().some(op => op.key === key);
    },

    /**
     * Rejoue les opérations en attente via le provider courant.
     *
     * Un rejeu déjà en cours n'est pas un échec : on attend sa fin et on rend son résultat
     * (avant le 2026-11-19, le second appel rendait `{ reason: 'already_syncing' }` sans
     * `failed`, et la bannière affichait « undefined opération(s) en attente »).
     *
     * Au premier échec, le rejeu s'arrête : le serveur ne répond pas, inutile d'attendre dix
     * secondes par opération restante. Elles restent en file, et la relance les reprendra.
     *
     * @returns {Promise<{success: boolean, count: number, failed: number}>} `failed` est le nombre
     *          d'opérations encore en file après le rejeu
     */
    async sync() {
        if (this._syncEnCours) return this._syncEnCours;
        this._syncEnCours = this._rejouer().finally(() => { this._syncEnCours = null; });
        return this._syncEnCours;
    },

    async _rejouer() {
        const queue = this.getQueue();
        if (queue.length === 0) return { success: true, count: 0, failed: 0 };

        this._syncing = true;
        let syncedCount = 0;
        const reussies = new Set();   // key + timestamp : ce qui a été écrit pendant ce rejeu
        const provider = window._storageProvider;

        try {
            for (const op of queue) {
                try {
                    if (op.type === 'set') {
                        let valeur = op.value;
                        // La garde des corrections du formateur (progressManager.js) : une
                        // progression rejouée tard ne doit pas effacer une correction publiée
                        // entre-temps. Si la garde échoue, on rejoue la valeur telle quelle.
                        const rejeu = window.StorageRejeu;
                        if (rejeu && typeof rejeu.avantRejeu === 'function') {
                            try {
                                const preparee = await rejeu.avantRejeu(op);
                                if (preparee !== undefined) valeur = preparee;
                            } catch (e) {
                                console.warn('[Sync] garde avant rejeu de "' + op.key + '" :', e.message);
                            }
                        }
                        if (op.pont && window.StudentProgressBridge) {
                            // Écrite par la fonction serveur : rejouée par elle (19/11/2026).
                            const r = await window.StudentProgressBridge.ecrire(op.pont.slug, op.pont.token, op.pont.key, valeur);
                            if (!r || !r.ok) {
                                const e = new Error((r && r.erreur) || 'pont injoignable');
                                const statut = /\b(\d{3})\b/.exec(String(r && r.erreur || ''));
                                if (statut) e.status = Number(statut[1]);
                                throw e;
                            }
                        } else {
                            await provider.set(op.key, valeur);
                        }
                    } else if (op.type === 'remove') {
                        await provider.remove(op.key);
                    }
                    reussies.add(op.key + '|' + op.timestamp);
                    syncedCount++;
                } catch (e) {
                    console.warn('[Sync] Échec sync de "' + op.key + '":', e.message);
                    this.noterEchec(e);
                    break;
                }
            }
        } finally {
            // Relire la file : une écriture a pu y ajouter une opération PENDANT le rejeu.
            // On ne retire que ce qui vient d'être écrit, à l'identique (même clé, même instant).
            const restantes = this.getQueue().filter(op => !reussies.has(op.key + '|' + op.timestamp));
            if (restantes.length > 0) localStorage.setItem(SYNC_QUEUE_KEY, JSON.stringify(restantes));
            else this.clearQueue();
            this._syncing = false;
        }

        if (syncedCount > 0 && reussies.size === queue.length) { this._essai = 0; this._dernierStatut = null; }
        else if (syncedCount > 0) this._essai = 0;   // le serveur répond : relancer vite si besoin
        const failed = this.getQueue().length;
        return { success: failed === 0, count: syncedCount, failed };
    },

    /**
     * Programme la prochaine relance tant que la file n'est pas vide : 15 s, 30 s, 1 min, 2 min,
     * puis toutes les 5 min, à ±20 % ; après un 429, la minute suivante (delaiRelance). Rien à
     * rejouer : la minuterie s'arrête et le rang revient à zéro.
     */
    planifier() {
        if (!this.hasPending()) {
            this.annulerRelance();
            this._essai = 0;
            this._dernierStatut = null;
            return;
        }
        if (this._minuterie) return;
        const delai = delaiRelance(this._essai, this._dernierStatut);
        this._prochainEssai = Date.now() + delai;
        this._minuterie = setTimeout(() => {
            this._minuterie = null;
            this._essai++;
            synchroniserFile();
        }, delai);
    },

    annulerRelance() {
        if (this._minuterie) clearTimeout(this._minuterie);
        this._minuterie = null;
        this._prochainEssai = 0;
    }
};

// ============================================================================
// SYNCHRONISER LA FILE — le seul chemin, et le seul qui parle à la bannière
// ============================================================================
// Tous les déclencheurs passent par ici : chargement de la page, écriture réussie, relance
// programmée, retour sur l'onglet, `online`, bouton « Réessayer maintenant ». La bannière dit
// ce qu'il y a dans la file, pas ce qu'a rendu un appel.

let _attenteAnnoncee = false;   // la bannière a montré une attente : on dira quand c'est fini
let _tickBanniere = null;

function texteAttente() {
    const n = SyncManager.enAttenteVisible();
    const reste = SyncManager._prochainEssai ? Math.max(0, Math.ceil((SyncManager._prochainEssai - Date.now()) / 1000)) : 0;
    return '⏳ ' + n + ' enregistrement(s) en attente'
        + (reste > 0 ? ' — nouvel essai dans ' + reste + ' s' : '');
}

function afficherEtatFile() {
    if (_tickBanniere) { clearInterval(_tickBanniere); _tickBanniere = null; }
    // Une sauvegarde simplement différée (sauvegarde groupée) n'est pas une attente à annoncer.
    if (SyncManager.enAttenteVisible() === 0) {
        if (_attenteAnnoncee) {
            _attenteAnnoncee = false;
            StatusBanner.show('success', '✅ Vos réponses sont enregistrées');
            setTimeout(() => { if (SyncManager.enAttenteVisible() === 0) StatusBanner.hide(); }, 3000);
        }
        return;
    }
    _attenteAnnoncee = true;
    const action = { libelle: 'Réessayer maintenant', faire: () => synchroniserFile() };
    StatusBanner.show('offline', texteAttente(), action);
    // Le compte à rebours de la prochaine relance, tant que la bannière l'affiche.
    _tickBanniere = setInterval(() => {
        if (SyncManager.enAttenteVisible() === 0 || SyncManager._syncing) { clearInterval(_tickBanniere); _tickBanniere = null; return; }
        StatusBanner.show('offline', texteAttente(), action);
    }, 1000);
}

async function synchroniserFile() {
    SyncManager.annulerRelance();
    if (!SyncManager.hasPending()) { afficherEtatFile(); return; }
    if (!window._storageProvider) { SyncManager.planifier(); afficherEtatFile(); return; }
    if (_tickBanniere) { clearInterval(_tickBanniere); _tickBanniere = null; }
    if (SyncManager.enAttenteVisible() > 0) StatusBanner.show('syncing', '🔄 Enregistrement de vos réponses en attente…');
    await SyncManager.sync();
    SyncManager.planifier();
    afficherEtatFile();
}

// ============================================================================
// BANNIÈRE DE STATUT
// ============================================================================

const StatusBanner = {
    /** @param {{libelle: string, faire: Function}} [action] un bouton après le texte (« Réessayer maintenant ») */
    show(type, message, action) {
        let banner = document.getElementById(ONLINE_BANNER_ID);
        if (!banner) {
            banner = document.createElement('div');
            banner.id = ONLINE_BANNER_ID;
            banner.style.cssText = `
                position: fixed; top: 0; left: 0; right: 0;
                z-index: 99999; padding: 8px 16px;
                text-align: center; font-size: 14px; font-weight: 600;
                font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
                transition: transform 0.3s ease, opacity 0.3s ease;
            `;
            document.body.insertBefore(banner, document.body.firstChild);
            const existingPad = parseInt(getComputedStyle(document.body).paddingTop) || 0;
            document.body.style.paddingTop = (existingPad + 36) + 'px';

            const closeBtn = document.createElement('span');
            closeBtn.textContent = '✕';
            closeBtn.style.cssText = `
                position: absolute; right: 12px; top: 50%;
                transform: translateY(-50%); cursor: pointer; font-size: 16px; opacity: 0.8;
            `;
            closeBtn.onclick = () => this.hide();
            banner.appendChild(closeBtn);
        }

        const colors = {
            offline: { bg: '#fff3cd', text: '#856404', border: '#ffc107' },
            syncing: { bg: '#cce5ff', text: '#004085', border: '#b8daff' },
            success: { bg: '#d4edda', text: '#155724', border: '#c3e6cb' },
            error:   { bg: '#f8d7da', text: '#721c24', border: '#f5c6cb' }
        };
        const c = colors[type] || colors.offline;

        let textSpan = banner.querySelector('.banner-text');
        if (!textSpan) {
            textSpan = document.createElement('span');
            textSpan.className = 'banner-text';
            textSpan.style.marginRight = '24px';
            banner.insertBefore(textSpan, banner.lastChild);
        }
        textSpan.textContent = message;

        let bouton = banner.querySelector('.banner-action');
        if (action && action.libelle) {
            if (!bouton) {
                bouton = document.createElement('button');
                bouton.type = 'button';
                bouton.className = 'banner-action';
                bouton.style.cssText = `
                    margin-right: 24px; padding: 2px 10px; border-radius: 4px; cursor: pointer;
                    font: inherit; font-size: 13px; border: 1px solid currentColor;
                    background: transparent; color: inherit;
                `;
                banner.insertBefore(bouton, banner.lastChild);
            }
            bouton.textContent = action.libelle;
            bouton.onclick = action.faire;
            bouton.hidden = false;
        } else if (bouton) {
            bouton.hidden = true;
        }

        banner.style.background = c.bg;
        banner.style.color = c.text;
        banner.style.borderBottom = '2px solid ' + c.border;
        banner.style.transform = 'translateY(0)';
        banner.style.opacity = '1';
    },

    hide() {
        const banner = document.getElementById(ONLINE_BANNER_ID);
        if (!banner) return;
        banner.style.transform = 'translateY(-100%)';
        banner.style.opacity = '0';
        setTimeout(() => {
            banner.remove();
            document.body.style.paddingTop = '';
        }, 300);
    },

    remove() {
        const banner = document.getElementById(ONLINE_BANNER_ID);
        if (banner) banner.remove();
        document.body.style.paddingTop = '';
    }
};

// ============================================================================
// CHARGEMENT DYNAMIQUE DU PROVIDER
// ============================================================================

function injectScript(src) {
    return new Promise(function (resolve, reject) {
        if (document.querySelector('script[src="' + src + '"]')) {
            resolve();
            return;
        }
        const script = document.createElement('script');
        script.src = src;
        script.onload = resolve;
        script.onerror = () => reject(new Error('Impossible de charger ' + src));
        document.head.appendChild(script);
    });
}

function storagePath(relativePath) {
    const base = (window.BASE || '').replace(/\/$/, '');
    return base + '/storage/' + relativePath;
}

let _loadedConfig = null;

/* ─── Mode de la plateforme : personnel ou web ──────────────────────────────
 *
 * Ce mode est une propriété du DÉPLOIEMENT, décidée une fois pour toutes, et
 * non un réglage qu'un site pourrait se donner à lui-même.
 *
 * Auparavant il vivait dans la base, sous la clé `platform_mode` d'app_data, et
 * le tableau de bord offrait un bouton « Passer ce site en mode Web ». Un site
 * personnel pouvait donc se convertir en place — ou être converti par accident
 * — et la page de connexion devait interroger la base AVANT de savoir quoi
 * afficher, ce qui exigeait une policy RLS spéciale pour rendre cette seule clé
 * lisible à un visiteur non connecté.
 *
 * Les deux modes sont désormais totalement séparés :
 *
 *   · le site partagé du fournisseur EST en mode web dès sa naissance ;
 *   · le fork d'un formateur EST personnel, et rien ne le fait basculer.
 *
 * D'où un fichier à part, storage/mode.json, et non une clé de config.json :
 * ce dernier est réécrit par XSpro à chaque déploiement de fork, et y placer le
 * mode aurait rendu à XSpro le pouvoir de le changer — reconstituant par une
 * autre porte le mélange qu'on supprime ici.
 *
 * ABSENT VAUT PERSONNEL. Le dépôt modèle ne livre pas ce fichier : un fork est
 * donc personnel sans que personne n'ait rien à faire, et une synchronisation
 * depuis le modèle ne peut jamais l'écraser puisqu'il n'y existe pas.
 */

let _modePlateforme = null;

async function loadMode() {
    if (_modePlateforme) return _modePlateforme;

    try {
        const reponse = await fetch(storagePath('mode.json'), { cache: 'no-store' });
        if (reponse.ok) {
            const donnees = await reponse.json();
            _modePlateforme = (donnees && donnees.mode === 'web') ? 'web' : 'personnel';
        } else {
            // 404 attendu et normal sur un déploiement personnel.
            _modePlateforme = 'personnel';
        }
    } catch (e) {
        // Fichier illisible, JSON invalide, réseau coupé : on retombe sur le
        // mode le moins engageant. Se tromper vers « personnel » laisse un
        // formulaire mot de passe ; se tromper vers « web » afficherait une
        // connexion GitHub qui ne mène nulle part.
        _modePlateforme = 'personnel';
    }

    window.MODE_PLATEFORME = _modePlateforme;
    console.log('[storage] Mode de plateforme :', _modePlateforme);
    return _modePlateforme;
}

async function loadConfig() {
    if (_loadedConfig) return _loadedConfig;

    var config = null;

    // ── Electron : priorité à parametresCoursServer.json (config Electron) ──
    if (window.IS_ELECTRON) {
        // On demande la config au process main par IPC plutôt que par fetch() :
        // en mode packagé, coursInteractifs/ vit À L'INTÉRIEUR de app.asar alors
        // que parametresCoursServer.json vit EN DEHORS — un fetch sur un chemin
        // file:// calculé depuis window.location (donc toujours relatif à
        // l'intérieur de l'archive) ne peut jamais atteindre le vrai fichier une
        // fois packagé, même si ça fonctionne par coïncidence en dev (les deux
        // chemins coïncident alors). L'IPC, lui, part du process main qui connaît
        // le vrai chemin (Globals.appliPath) dans les deux cas.
        //
        // window.top résout TOUJOURS la fenêtre de plus haut niveau, quelle que
        // soit la profondeur d'imbrication — contrairement à window.parent, qui
        // ne remonte que d'un cran. window.top === window quand la page n'est pas
        // dans une iframe (ex: popup de simulation ouvert par window.open(), cf.
        // simulation.js + setWindowOpenHandler côté XSpro), donc un seul test
        // couvre uniformément : cette fenêtre elle-même, une iframe simple (Suivi
        // des réponses), et une iframe imbriquée à deux niveaux (vue formateur
        // d'une soumission élève, cf. teacherSubmissions.js) — la fenêtre XSpro
        // tout en haut a toujours require, peu importe combien d'iframes séparent
        // cette page d'elle.
        var ipcConfig = null;
        if (window.top && typeof window.top.require === 'function') {
            try { ipcConfig = window.top.require('electron').ipcRenderer; }
            catch (e) { /* ignoré, fallback fetch ci-dessous */ }
        }
        if (ipcConfig) {
            try {
                config = await ipcConfig.invoke('serveur-local:getConfig');
                //console.log('[storage] Config chargée via IPC serveur-local:getConfig (Electron)');
            } catch (e) {
                console.info('[storage] IPC serveur-local:getConfig indisponible, fallback fetch:', e.message);
            }
        }

        // Fallback : page ouverte en file:// sans nodeIntegration accessible
        // (tests directs hors XSpro, sans le setWindowOpenHandler) — valable
        // seulement si window.BASE coïncide avec le dossier réel contenant
        // parametresCoursServer.json (dev).
        if (!config) {
            var base = (window.BASE || '').replace(/\/$/, '');
            var appRoot = base.substring(0, base.lastIndexOf('/'));
            var electronConfigUrl = appRoot + '/parametresCoursServer.json';
            // console.log('[storage] Tentative config Electron : ' + electronConfigUrl);
            try {
                var resp = await fetch(electronConfigUrl);
                if (resp.ok) {
                    config = await resp.json();
                    //console.log('[storage] Config chargée depuis parametresCoursServer.json (Electron)');
                }
            } catch (e) {
                console.info('[storage] parametresCoursServer.json indisponible, fallback config.json');
            }
        }
    }

    // ── Fallback config.json (standalone, ou si Electron sans parametresCoursServer.json) ──
    if (!config) {
        // config.json est la seule source de vérité, y compris sur GitHub Pages :
        // deploySite() (XSpro) le maintient à jour avec le mode réellement configuré
        // (supabase ou appwrite), et le workflow deploy.yml ne l'écrase plus.
        var configFile = 'config.json';
        //console.log('[storage] Chargement config: ' + configFile);
        var resp = await fetch(storagePath(configFile));
        if (!resp.ok) throw new Error(configFile + ': HTTP ' + resp.status);
        config = await resp.json();
    }

    _loadedConfig = config;
    return config;
}

// ── Persistance de la session formateur (Phase 2 du plan multi-formateur) ──
//
// setOwnerSession() ne posait le jeton et l'owner_id QUE sur les instances de
// provider, en mémoire. Or teacher-login.html enchaîne aussitôt sur
// window.location.replace(... teacher.html) : la navigation détruisait la
// session à l'instant même où elle venait d'être créée. Le formateur arrivait
// sur le tableau de bord marqué « authentifié » dans sessionStorage, mais sans
// jeton ni owner_id sur le provider — la RLS de la base commune refusant alors
// jusqu'à la lecture, le flux de connexion GitHub ne pouvait pas aboutir. Ce
// n'était donc pas seulement « la session ne survit pas à un rechargement » :
// elle ne survivait pas à la redirection qui suit la connexion.
//
// sessionStorage et non localStorage, pour deux raisons :
//   - les drapeaux teacher_authenticated / teacher_role / teacher_name y sont
//     déjà. Poser le jeton ailleurs les ferait expirer à des moments
//     différents, et l'on se retrouverait « authentifié » sans session, ou
//     l'inverse — deux états incohérents que rien ne rattraperait ;
//   - le site s'ouvre sur des postes partagés. Un jeton de formateur qui
//     survit à la fermeture du navigateur y est un risque que rien n'impose de
//     prendre, alors qu'une navigation et un rechargement restent couverts.
const CLE_SESSION_JETON = 'formateur_access_token';
const CLE_SESSION_OWNER = 'formateur_owner_id';

function _persisterSession(accessToken, ownerId) {
    try {
        if (accessToken && ownerId) {
            sessionStorage.setItem(CLE_SESSION_JETON, accessToken);
            sessionStorage.setItem(CLE_SESSION_OWNER, ownerId);
        } else {
            sessionStorage.removeItem(CLE_SESSION_JETON);
            sessionStorage.removeItem(CLE_SESSION_OWNER);
        }
    } catch (e) {
        // sessionStorage peut être refusé (navigation privée stricte, stockage
        // bloqué). La session reste alors valable pour la page en cours, ce qui
        // vaut mieux que d'échouer : on prévient et on continue.
        console.warn('[storage] Session formateur non persistée :', e && e.message);
    }
}

function _lireSessionPersistee() {
    try {
        const jeton = sessionStorage.getItem(CLE_SESSION_JETON);
        const owner = sessionStorage.getItem(CLE_SESSION_OWNER);
        return (jeton && owner) ? { accessToken: jeton, ownerId: owner } : null;
    } catch (e) {
        return null;
    }
}

// Les deux providers doivent recevoir la même session : app_data et
// parcours_data sont deux instances distinctes, filtrées chacune par owner_id.
function _poserSessionSurProviders(provider, accessToken, ownerId) {
    if (provider && typeof provider.setSession === 'function') {
        provider.setSession(accessToken, ownerId);
    }
    if (window._parcoursProvider && typeof window._parcoursProvider.setSession === 'function') {
        window._parcoursProvider.setSession(accessToken, ownerId);
    }
}

/* ─── Une base en veille (11/12/2026) ────────────────────────────────────────
 *
 * Quand les apprenants passent sur un autre site (XEdu sur xspro.fr), le formateur met l'ancienne base en
 * veille depuis XPro : une seule clé, base_veille = { adresse, depuis }, rien d'effacé. Le site la lit avant
 * de servir quoi que ce soit et, si elle est là, affiche un avis avec le lien vers la nouvelle adresse — la même
 * page, avec son parcours et son jeton. Pas de redirection automatique (décision de l'utilisateur) : l'élève
 * lit l'avis et clique. Une lecture refusée ou en échec vaut « pas en veille » : on ne ferme pas un site sur un
 * doute. Sur un serveur XEdu, la veille est celle de l'espace d'UN formateur (les autres formateurs du serveur ne
 * sont pas touchés) : elle se demande par le parcours de la page (?parcours=, ou celui de la session) ou par le nom
 * du formateur (?formateur=, son lien court) ; une page qui ne nomme ni l'un ni l'autre n'est pas concernée. « Pas en veille » est retenu dix minutes par onglet, pour ne pas ajouter une lecture distante à
 * chaque page (docs/echanges-base-cours.md de XPro).
 */
const CLE_VEILLE_BASE = 'base_veille';
const DUREE_PAS_EN_VEILLE_MS = 10 * 60 * 1000;

async function lireVeilleBase(provider, providerName) {
    const memo = 'veille_base_verifiee_' + providerName;
    // Un formateur connecté dans l'onglet n'est jamais arrêté : c'est lui qui pose et retire la veille.
    try { if (sessionStorage.getItem('teacher_authenticated') === 'true') return null; } catch (_) { /* stockage refusé */ }
    try {
        const vu = Number(sessionStorage.getItem(memo) || 0);
        if (vu && Date.now() - vu < DUREE_PAS_EN_VEILLE_MS) return null;
    } catch (_) { /* sessionStorage refusé : on lit à chaque fois */ }
    let valeur = null;
    try {
        if (typeof provider.veille === 'function') {
            const params = new URLSearchParams(window.location.search);
            let parcours = params.get('parcours');
            try { if (!parcours) parcours = sessionStorage.getItem('parcours:current:slug'); } catch (_) { /* idem */ }
            const formateur = parcours ? null : params.get('formateur');
            if (!parcours && !formateur) return null;
            valeur = await provider.veille({ parcours, formateur });
        } else {
            valeur = await provider.get(CLE_VEILLE_BASE);
        }
    } catch (_) { return null; }
    if (typeof valeur === 'string') { try { valeur = JSON.parse(valeur); } catch (_) { valeur = null; } }
    if (valeur && typeof valeur.adresse === 'string' && /^https?:\/\//i.test(valeur.adresse)) return valeur;
    try { sessionStorage.setItem(memo, String(Date.now())); } catch (_) { /* rien */ }
    return null;
}

// La même page sur le nouveau site : le chemin sous la base du site, et ses paramètres (parcours, jeton).
// Le lien de l'avis. Une page qui nomme son parcours (?parcours=, le lien de l'apprenant) : la même page sur le nouveau
// site, paramètres compris (jeton). Sinon, le parcours de la session de l'onglet : la page de connexion du nouveau site
// sur ce parcours (le jeton se retape : il ne quitte pas l'ancien site). Sinon l'accueil de la veille (la page de
// connexion du formateur, https://xspro.fr/<nom>) : sur un serveur XEdu, la page de connexion seule n'a pas de liste.
function adresseApresVeille(veille) {
    const adresse = String(veille.adresse || '').replace(/\/+$/, '');
    const params = new URLSearchParams(window.location.search);
    if (!params.get('parcours')) {
        let slug = null;
        try { slug = sessionStorage.getItem('parcours:current:slug'); } catch (_) { /* stockage refusé */ }
        if (slug) return adresse + '/src/html/login.html?parcours=' + encodeURIComponent(slug);
        if (typeof veille.accueil === 'string' && /^https:\/\//i.test(veille.accueil)) return veille.accueil;
    }
    const base = (window.BASE || '').replace(/\/$/, '');
    let chemin = window.location.pathname;
    if (base && chemin.indexOf(base) === 0) chemin = chemin.slice(base.length);
    if (!chemin || chemin === '/') chemin = '/src/html/login.html';
    return adresse + chemin + window.location.search + window.location.hash;
}

function afficherVeilleBase(veille) {
    const cible = adresseApresVeille(veille);
    const poser = function () {
        const fond = document.createElement('div');
        fond.style.cssText = 'position:fixed;inset:0;z-index:2147483647;background:#f4f6f9;display:flex;'
            + 'align-items:center;justify-content:center;font-family:"Segoe UI",Arial,sans-serif;padding:1rem;';
        const boite = document.createElement('div');
        boite.style.cssText = 'background:#fff;border-radius:10px;box-shadow:0 4px 24px rgba(0,0,0,.12);'
            + 'max-width:480px;width:100%;padding:2rem;text-align:center;color:#333;';
        const titre = document.createElement('h1');
        titre.style.cssText = 'font-size:1.4rem;margin:0 0 1rem;';
        titre.textContent = 'Le site a changé d’adresse';
        const texte = document.createElement('p');
        texte.style.cssText = 'margin:0 0 1.5rem;line-height:1.5;';
        texte.textContent = (typeof veille.message === 'string' && veille.message.trim())
            ? veille.message.trim()
            : 'Ce site n’est plus utilisé. Ton travail continue à la nouvelle adresse, avec le même lien de connexion.';
        const lien = document.createElement('a');
        lien.href = cible;
        lien.id = 'lienVeilleBase';
        lien.textContent = 'Aller au nouveau site';
        lien.style.cssText = 'display:inline-block;background:#0b6bcb;color:#fff;text-decoration:none;'
            + 'padding:.7rem 1.6rem;border-radius:6px;font-size:1rem;';
        const adresse = document.createElement('p');
        adresse.style.cssText = 'margin:1.2rem 0 0;font-size:.85rem;color:#666;word-break:break-all;';
        adresse.textContent = veille.adresse;
        boite.append(titre, texte, lien, adresse);
        fond.id = 'avisVeilleBase';
        fond.appendChild(boite);
        document.body.appendChild(fond);
    };
    if (document.body) poser(); else document.addEventListener('DOMContentLoaded', poser);
}

async function loadProvider() {
    try {
        const config = await loadConfig();

        var providerName;
        if (window.IS_ELECTRON) {
            providerName = config.storage || 'electron';
            console.log('[storage] Environnement: Electron | config.storage:', config.storage || '(absent) → forcé "electron"');
        } else if (window.IS_GITHUB_PAGES) {
            // Sur un hébergement statique, seuls supabase et appwrite ont un sens :
            // sqlite interroge une API locale (apiBaseUrl vaut http://localhost:3000/api
            // dans la configuration de développement — soit, une fois déployé, la
            // machine de l'élève) et electron passe par IPC. Une valeur de
            // développement est donc IGNORÉE ici, elle n'est pas obéie.
            //
            // Ce n'est pas de la prudence gratuite : storage/config.json est
            // versionné ET réécrit à chaque « npm run dev » par le script
            // config:local. Le committer distraitement suffisait à envoyer le site
            // des élèves vers localhost. Une règle dans le code vaut mieux que la
            // discipline sur un fichier qu'un script modifie tout seul.
            const demande = config.storage;
            providerName = (demande === 'supabase' || demande === 'appwrite') ? demande : 'supabase';
            if (demande && demande !== providerName) {
                console.warn('[storage] Environnement: GitHub Pages — config.storage="' + demande +
                             '" ignoré (impossible sur un hébergement statique) → "' + providerName + '"');
            } else {
                console.log('[storage] Environnement: GitHub Pages | config.storage:', demande || '(absent)', '→', providerName);
            }
        } else {
            providerName = config.storage || window.STORAGE_PROVIDER || 'supabase';
            console.log('[storage] Environnement: Standalone | config.storage:', config.storage || '(absent)', '| window.STORAGE_PROVIDER:', window.STORAGE_PROVIDER || '(absent)', '→ provider retenu:', providerName);
        }

        console.log('[storage] ✅ Provider retenu:', providerName);
        console.log('[storage] Config complète:', config);

        let provider;

        if (providerName === 'supabase') {
            if (typeof SupabaseProvider === 'undefined') {
                console.log('[storage] Injection script: provider.supabase.js');
                await injectScript(storagePath('provider.supabase.js'));
            }
            provider = new SupabaseProvider(config.supabase || {});
            console.log('[storage] SupabaseProvider instancié → url:', (config.supabase || {}).url || '(manquante)');

            window._parcoursProvider = new SupabaseProvider(
                Object.assign({}, config.supabase || {}, { table: 'parcours_data' })
            );
            console.log('[storage] _parcoursProvider (Supabase) → table: parcours_data');

        } else if (providerName === 'appwrite') {
            if (typeof AppwriteProvider === 'undefined') {
                console.log('[storage] Injection script: provider.appwrite.js');
                await injectScript(storagePath('provider.appwrite.js'));
            }
            provider = new AppwriteProvider(
                Object.assign({}, config.appwrite || {}, { collectionId: 'app_data' })
            );
            console.log('[storage] AppwriteProvider instancié → endpoint:', (config.appwrite || {}).endpoint || '(manquant)');

            window._parcoursProvider = new AppwriteProvider(
                Object.assign({}, config.appwrite || {}, { collectionId: 'parcours_data' })
            );
            console.log('[storage] _parcoursProvider (Appwrite) → collectionId: parcours_data');

        } else if (providerName === 'xedu') {
            // Le serveur XEdu (mode Web sans Appwrite ni Supabase, 29/11/2026) : même origine que le site, le
            // formateur par le cookie du serveur, l'apprenant par son jeton. Voir storage/provider.xedu.js.
            if (typeof XeduProvider === 'undefined') {
                console.log('[storage] Injection script: provider.xedu.js');
                await injectScript(storagePath('provider.xedu.js'));
            }
            provider = new XeduProvider(Object.assign({}, config.xedu || {}, { magasin: 'app' }));
            window._parcoursProvider = new XeduProvider(Object.assign({}, config.xedu || {}, { magasin: 'parcours' }));
            console.log('[storage] XeduProvider instancié → url:', (config.xedu || {}).url || 'api/ (par défaut)');

        } else if (providerName === 'sqlite') {
            if (typeof SQLiteProvider === 'undefined') {
                console.log('[storage] Injection script: provider.sqlite.js');
                await injectScript(storagePath('provider.sqlite.js'));
            }
            provider = new SQLiteProvider(config.sqlite || {});
            console.log('[storage] SQLiteProvider instancié → apiBaseUrl:', (config.sqlite || {}).apiBaseUrl || '(manquante)');

            window._parcoursProvider = new SQLiteProvider(
                Object.assign({}, config.sqlite || {}, { table: 'parcours_data' })
            );
            console.log('[storage] _parcoursProvider (SQLite) → table: parcours_data');

        } else if (providerName === 'electron') {
            // Toujours par IPC vers le main process, jamais de connexion SQLite native
            // ici. Le main process (ipcCoursInteractifs.js) possède déjà LA connexion
            // unique (_electronProvider / _parcoursElectronProvider) que publishParcours()
            // utilise pour écrire cours.json ; en ouvrir une seconde ici (ex: ElectronProvider
            // natif dans ce contexte) créerait une désynchronisation — sans compter que
            // ElectronProvider exige config.electron.userDataPath, jamais fourni ici.
            //
            // window.top résout TOUJOURS la fenêtre de plus haut niveau, quelle que soit
            // la profondeur d'imbrication (== window si pas d'iframe). Un seul test couvre
            // donc uniformément : cette fenêtre elle-même (popup de simulation ouvert par
            // window.open(), cf. simulation.js + setWindowOpenHandler côté XSpro), une iframe
            // simple (Suivi des réponses), et une iframe imbriquée à deux niveaux (vue
            // formateur d'une soumission élève, cf. teacherSubmissions.js) — la fenêtre XSpro
            // tout en haut a toujours require, peu importe combien d'iframes séparent cette
            // page d'elle. window.parent.require (un seul niveau) ne suffisait pas pour ce
            // dernier cas.
            var ipcNatif = null;
            if (window.top && typeof window.top.require === 'function') {
                try { ipcNatif = window.top.require('electron').ipcRenderer; }
                catch (e) { /* ignoré, délégation au parent ci-dessous */ }
            }
            if (ipcNatif) {
                console.log('[storage] Electron: IPC via window.top.require → main process');
                provider = {
                    get:    async function (key) { return ipcNatif.invoke('storage:get', key); },
                    set:    async function (key, value) { await ipcNatif.invoke('storage:set', key, value); },
                    remove: async function (key) { await ipcNatif.invoke('storage:remove', key); },
                    keys:   async function () { return ipcNatif.invoke('storage:keys'); },
                    // Lecture groupée par préfixe (19/11/2026). Un XPro antérieur n'a pas ce
                    // canal : l'appel échoue et storage.lister() rend null (lecture clé par clé).
                    lister: async function (prefixe, options) { return ipcNatif.invoke('storage:lister', prefixe, options || {}); },
                };
                window._parcoursProvider = {
                    get:    async function (key) { return ipcNatif.invoke('storage:parcoursGet', key); },
                    set:    async function (key, value) { await ipcNatif.invoke('storage:parcoursSet', key, value); },
                    remove: async function (key) { await ipcNatif.invoke('storage:parcoursRemove', key); },
                    keys:   async function () { return ipcNatif.invoke('storage:parcoursKeys'); },
                };
                console.log('[storage] _parcoursProvider (Electron IPC) → handlers parcoursGet/Set/Remove/Keys');
            } else if (window.parent && window.parent !== window && window.parent._storageProvider) {
                // Filet de secours si window.top.require était indisponible pour une raison
                // quelconque : le parent immédiat est lui-même une page coursInteractifs déjà
                // initialisée (son propre provider a été résolu la même façon) — on le réutilise
                // directement plutôt que de repartir de zéro.
                console.log('[storage] Electron: iframe détectée → délégation au provider du parent');
                provider = window.parent._storageProvider;
                window._parcoursProvider = window.parent._parcoursProvider || null;
                window._storageBackend = window.parent._storageBackend || providerName;
                console.log('[storage] _parcoursProvider délégué au parent:', window._parcoursProvider ? '✅' : '⚠️ absent');
            } else {
                throw new Error('[storage] Electron: aucun accès IPC disponible (ni window.top.require, ni provider du parent)');
            }

        } else {
            throw new Error('Provider inconnu: "' + providerName + '". Valeurs supportées: supabase, appwrite, xedu, sqlite, electron.');
        }

        // Une base en veille (11/12/2026) : XPro a posé la clé base_veille (« Mettre en veille… » de la fenêtre de la
        // base), les apprenants travaillent désormais ailleurs. Le site ne lit ni n'écrit plus rien dans cette base —
        // rien n'y est effacé, « Réactiver » la rend telle quelle — et dit où aller, avec le lien. XPro lui-même
        // (Electron) n'est jamais arrêté : le formateur doit pouvoir sauvegarder et réactiver.
        if (!window.IS_ELECTRON) {
            const veille = await lireVeilleBase(provider, providerName);
            if (veille) {
                window._parcoursProvider = null;
                afficherVeilleBase(veille);
                return new Promise(function () {});   // la page s'arrête là : aucune lecture, aucune écriture
            }
        }

        window._storageProvider = provider;
        if (!window._storageBackend) window._storageBackend = providerName;
        // Écritures des élèves par la fonction serveur (case de la fenêtre des paramètres de la
        // base, 19/11/2026) : n'a de sens que pour une base distante. Lu par parcours.js.
        // Appwrite seulement (10/12/2026) : c'est le contournement de SA limite d'écritures (120 par
        // minute pour la salle), et la fonction Supabase ne sait pas servir une base personnelle
        // (elle lit une colonne owner_id que ce schéma n'a pas). Une config Supabase publiée avec la
        // case cochée aurait fait échouer toutes les sauvegardes des apprenants.
        window._ecrituresParPont = providerName === 'appwrite'
            && !!(config && config.ecrituresParPont === true);
        console.log('[storage] window._storageProvider prêt:', providerName,
            window._ecrituresParPont ? '(écritures des élèves par la fonction serveur)' : '');
        return provider;

    } catch (e) {
        console.error('[storage] ❌ Erreur chargement provider:', e.message);
        console.warn('[storage] Fallback localStorage uniquement.');

        const fallback = {
            get:    async (key) => { const r = localStorage.getItem(key); return r ? JSON.parse(r) : null; },
            set:    async (key, value) => { localStorage.setItem(key, JSON.stringify(value)); },
            remove: async (key) => { localStorage.removeItem(key); },
            keys:   async () => Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)).filter(Boolean)
        };
        window._storageProvider = fallback;
        console.warn('[storage] window._storageProvider → fallback localStorage');
        return fallback;
    }
}
// ============================================================================
// COUCHE D'ABSTRACTION — API PUBLIQUE
// ============================================================================

const storage = {
    _provider:    null,
    _initPromise: null,

    async init() {
        if (this._provider) return;
        if (this._initPromise) return this._initPromise;
        this._initPromise = loadProvider()
            .then(p => {
                this._provider = p;
                this._initPromise = null;

                // Restaure la session formateur d'une page précédente, s'il y en
                // a une. loadProvider() n'a que cet appelant : la restauration
                // est donc systématique, quelle que soit la page d'entrée.
                //
                // Le cache n'est PAS vidé ici, contrairement à
                // setOwnerSession() : c'est le même formateur qui poursuit sa
                // navigation, ses données en cache sont les siennes.
                const sessionRestauree = _lireSessionPersistee();
                if (sessionRestauree) {
                    _poserSessionSurProviders(p, sessionRestauree.accessToken, sessionRestauree.ownerId);
                }
                // ── Désactiver le cache localStorage pour les providers locaux ──
                // En mode Electron ou SQLite, le provider est toujours disponible
                // et fiable — le cache localStorage ne fait que créer des données
                // fantômes qui survivent aux reinit.
                const providerName = (p && p.constructor && p.constructor.name) || '';
                this._noCache = (
                    window.IS_ELECTRON === true        ||  // flag global posé par le shell Electron
                    typeof require !== 'undefined'     ||  // nodeIntegration active
                    providerName === 'ElectronProvider'||
                    providerName === 'SQLiteProvider'
                );
                if (this._noCache) {
                    Cache.keys().forEach(k => Cache.remove(k));
                    console.log('[storage] Mode local détecté (' + (providerName || 'inconnu') + ') — cache localStorage désactivé et vidé.');
                }
            })
            .catch(e => { this._initPromise = null; throw e; });
        return this._initPromise;
    },

    /**
     * Attache une session formateur (posée après connexion GitHub, Phase 2 du
     * plan multi-formateur) aux providers Supabase/Appwrite déjà instanciés —
     * `window._storageProvider` et `window._parcoursProvider`. Sans appel à
     * cette méthode, les providers restent en mode personnel (comportement
     * inchangé) : c'est `teacher-login.html` qui l'appelle juste après une
     * connexion GitHub réussie, jamais le mode personnel.
     * @param {string|null} accessToken — JWT Supabase, ou JWT Appwrite (`account.createJWT()`)
     * @param {string|null} ownerId     — auth.users.id (Supabase) ou user.$id (Appwrite)
     */
    async setOwnerSession(accessToken, ownerId) {
        if (!this._provider) await this.init();
        _poserSessionSurProviders(this._provider, accessToken, ownerId);

        // Persistée pour survivre à la redirection qui suit immédiatement la
        // connexion (cf. le commentaire de _persisterSession).
        _persisterSession(accessToken, ownerId);

        // Le cache local mélangerait les données du formateur précédent (mode
        // personnel) avec celles, isolées par owner_id, du formateur qui vient de
        // se connecter — on le vide pour repartir propre.
        Cache.keys().forEach(k => Cache.remove(k));
    },

    /**
     * Serveur XEdu : le cache local appartient au formateur dont la session l'a rempli. Un autre formateur connecté
     * dans ce navigateur (poste partagé) repart d'un cache vide : sans cela, ses vues qui lisent aussi le cache (la
     * recherche des parcours orphelins, une lecture hors ligne) montreraient les données du précédent. Le serveur,
     * lui, ne rend jamais à un formateur que les siennes. `id` : l'identifiant du formateur connecté.
     */
    retenirProprietaireCache(id) {
        if (!id) return;
        const CLE = 'xedu_proprietaire_du_cache';
        let avant = null;
        try { avant = localStorage.getItem(CLE); } catch (_) { return; }
        if (avant === String(id)) return;
        Cache.keys().forEach(k => Cache.remove(k));
        try { localStorage.setItem(CLE, String(id)); } catch (_) { /* lecture seule */ }
    },

    /**
     * Symétrique de setOwnerSession(), à appeler à la déconnexion : sans elle,
     * le jeton persisté resterait lisible et le provider continuerait de
     * filtrer sur l'owner_id d'un formateur déconnecté.
     */
    async clearOwnerSession() {
        _poserSessionSurProviders(this._provider, null, null);
        _persisterSession(null, null);
        Cache.keys().forEach(k => Cache.remove(k));
    },

    /**
     * Récupère une valeur. Le SERVEUR fait foi ; le cache local ne sert que :
     *   - juste après une écriture de cette page (FENETRE_ECRITURE_MS) : la valeur écrite ;
     *   - tant qu'une écriture de la clé attend en file hors ligne : la valeur locale ;
     *   - quand le serveur est injoignable : la dernière valeur connue.
     *
     * Avant le 2026-10-18, le cache était rendu dès qu'il existait, et jamais rafraîchi : un
     * navigateur qui avait lu une clé une fois ne voyait plus ce que le formateur y changeait
     * ailleurs (XPro, un autre poste) — badges, verrous, modes et dates limites figés côté
     * élève. Les élèves s'en plaignaient (« les badges ne sont pas à jour »).
     *
     * Mode local (Electron/SQLite) : pas de cache du tout, le provider est la source unique.
     *
     * `{ strict: true }` : une panne du serveur LÈVE au lieu de rendre le cache ou null. Pour
     * qui créerait une donnée neuve sur « rien lu » : sans cela, un poste sans cache rendait
     * null sur panne, et getOrCreateStudentProgress écrivait une progression vide par-dessus
     * celle du serveur (NERJAT Ayeley, P100, 20/10/2026 : une semaine de travail effacée).
     * Le cache non plus ne suffit pas : copie d'un autre jour, il effacerait ce que l'apprenant
     * a fait ailleurs depuis. Une écriture de cette page encore récente ou en file hors ligne,
     * elle, reste rendue : c'est la valeur la plus récente qui existe.
     *
     * `{ serveur: true }` : le serveur, même juste après une écriture de cette page, pour qui
     * cherche ce qu'un AUTRE a écrit entre-temps (conserverCorrectionsFormateur, progressManager :
     * une correction du formateur arrivée entre deux réponses rapprochées de l'apprenant).
     * Lecture seule : le cache n'est pas réécrit — il doit garder l'écriture récente de cette
     * page, que la valeur du serveur ne rattrape pas forcément. Le cache reste le repli d'une
     * panne, comme sans l'option.
     */
    async get(key, options = {}) {
        const strict = !!(options && options.strict);
        if (!this._provider) await this.init();

        if (options && options.serveur) {
            try {
                return await this._provider.get(key);
            } catch (e) {
                if (strict) {
                    const panne = new Error('lecture de "' + key + '" impossible : ' + ((e && e.message) || 'serveur injoignable'));
                    panne.serviceIndisponible = true;
                    throw panne;
                }
                return this._noCache ? null : Cache.get(key);
            }
        }

        if (!this._noCache) {
            const ecrite = _ecrituresRecentes.get(key);
            const recente = ecrite !== undefined && Date.now() - ecrite < FENETRE_ECRITURE_MS;
            if (recente || SyncManager.hasPendingFor(key)) {
                const local = Cache.get(key);
                if (local !== null) return local;
            }
        }

        // Plusieurs lectures simultanées de la même clé (une page en lance volontiers) : une
        // seule requête part, toutes reçoivent sa réponse. La promesse partagée ne rejette
        // jamais : chaque appelant décide de la panne selon son mode (strict ou non).
        let lecture = _lecturesEnCours.get(key);
        if (!lecture) {
            lecture = (async () => {
                try {
                    const value = await this._provider.get(key);
                    if (!this._noCache) {
                        // Absente du serveur (null) : elle a été supprimée ailleurs, la copie
                        // locale n'a plus lieu d'être.
                        if (value !== null) Cache.set(key, value);
                        else Cache.remove(key);
                    }
                    return { ok: true, value };
                } catch (e) {
                    return { ok: false, erreur: e };
                } finally {
                    _lecturesEnCours.delete(key);
                }
            })();
            _lecturesEnCours.set(key, lecture);
        }

        const lu = await lecture;
        if (lu.ok) return lu.value;

        if (strict) {
            const panne = new Error('lecture de "' + key + '" impossible : '
                + ((lu.erreur && lu.erreur.message) || 'serveur injoignable'));
            panne.serviceIndisponible = true;
            throw panne;
        }
        const local = this._noCache ? null : Cache.get(key);
        console.warn('[storage] get("' + key + '") → serveur injoignable, '
            + (local !== null ? 'dernière valeur connue (cache)' : 'null (pas de cache)'));
        return local;
    },

    /**
     * Enregistre une valeur.
     * En cas d'échec : mise en cache local + enqueue pour sync ultérieure.
     */
    async set(key, value) {
        if (!this._provider) await this.init();

        // Écriture cache immédiate dans tous les cas (optimistic update)
        // Sauf en mode local (Electron/SQLite) où le cache est désactivé.
        if (!this._noCache) Cache.set(key, value);
        _ecrituresRecentes.set(key, Date.now());

        // UNE SEULE ÉCRITURE EN COURS PAR CLÉ (19/11/2026). Chaque réponse d'un élève écrit toute
        // sa progression : quand il répond vite, les écritures se superposaient, saturaient les
        // six connexions que le navigateur ouvre vers un serveur, attendaient leur tour (1,6 s
        // « Bloqué » mesurées) et dépassaient le délai — pour finir en file d'attente. Désormais
        // la suivante attend la fin de celle qui est partie, et seule la DERNIÈRE valeur reçue
        // entre-temps part : chaque valeur contient déjà toute la progression.
        return uneEcritureALaFois(key, value, (v) => this._ecrire(key, v));
    },

    async _ecrire(key, value) {
        const depart = SyncManager._seq;   // ce qui est mis en file après ce point est plus récent
        try {
            await this._provider.set(key, value);

            // Une copie plus ancienne de cette clé attendait en file : elle est dépassée par celle
            // qui vient de passer, et ne doit plus être rejouée par-dessus. Une copie notée APRÈS
            // le départ de cette écriture (sauvegarde groupée) est plus récente : elle reste.
            if (SyncManager.hasPendingFor(key)) {
                SyncManager.retirerAnciennes(key, depart);
            }
            // Succès → le serveur répond : vider la file s'il y reste un ÉCHEC. Une sauvegarde
            // groupée en attente (`differe`) partira à son heure : la rejouer ici défairait le
            // regroupement.
            if (SyncManager.enAttenteVisible() > 0) synchroniserFile();
            else afficherEtatFile();

        } catch (e) {
            console.warn('[storage] set("' + key + '") → hors-ligne, mis en queue:', e.message);
            SyncManager.noterEchec(e);
            SyncManager.enqueue({ type: 'set', key, value });
            SyncManager.planifier();
            afficherEtatFile();
        }
    },

    /**
     * SAUVEGARDE GROUPÉE (19/11/2026) : la valeur est gardée tout de suite dans le navigateur — le
     * cache, et la file d'attente marquée `differe` — mais pas encore envoyée. L'appelant
     * (progressManager.saveProgressDiffere) l'enverra quelques secondes plus tard, une seule fois
     * pour toutes les réponses données entre-temps. Si la page se ferme avant, rien n'est perdu :
     * la file est rejouée au chargement suivant, par la même garde que les autres.
     * Mode local (Electron/SQLite) : pas de file ni de cache, rien à faire ici.
     */
    noterEnAttente(key, value, pont) {
        if (this._noCache) return false;
        Cache.set(key, value);
        _ecrituresRecentes.set(key, Date.now());
        const op = { type: 'set', key, value, differe: true };
        if (pont) op.pont = pont;   // rejouée par la fonction serveur, comme elle serait partie
        SyncManager.enqueue(op);
        return true;
    },

    /**
     * Une écriture PAR LE PONT (fonction serveur) a échoué : elle rejoint la file comme une
     * écriture directe, avec ce qu'il faut pour être rejouée par le pont (`pont` = { slug, token,
     * key }), et la relance étalée (19/11/2026). Avant, l'échec n'était que consigné.
     */
    mettreEnFilePont(key, value, pont, erreur) {
        console.warn('[storage] pont ("' + key + '") → mis en queue:', erreur || 'service injoignable');
        if (!this._noCache) Cache.set(key, value);
        _ecrituresRecentes.set(key, Date.now());
        const statut = /\b(\d{3})\b/.exec(String(erreur || ''));
        SyncManager.noterEchec({ status: statut ? Number(statut[1]) : null });
        SyncManager.enqueue({ type: 'set', key, value, pont });
        SyncManager.planifier();
        afficherEtatFile();
    },

    /**
     * Supprime une entrée.
     * En cas d'échec : suppression locale + enqueue.
     */
    async remove(key) {
        if (!this._provider) await this.init();

        // Suppression cache immédiate (désactivée en mode local)
        if (!this._noCache) Cache.remove(key);
        _ecrituresRecentes.set(key, Date.now());

        try {
            await this._provider.remove(key);
            if (SyncManager.hasPendingFor(key)) SyncManager.dropQueued(cle => cle === key);
        } catch (e) {
            console.warn('[storage] remove("' + key + '") → hors-ligne, mis en queue:', e.message);
            SyncManager.enqueue({ type: 'remove', key });
            SyncManager.planifier();
            afficherEtatFile();
        }
    },

    /**
     * LECTURE GROUPÉE (19/11/2026) : toutes les lignes dont la clé commence par `prefixe`, avec
     * leur valeur, en quelques requêtes (pages de 100) au lieu d'une par clé. Mesuré dans XPro :
     * le tableau de bord formateur lisait 158 progressions une à une, deux fois, en 20 s.
     *
     * Rend une Map clé → valeur, ou `null` quand la base ne sait pas lister (base locale, XPro
     * d'une version antérieure) ou ne répond pas : l'appelant lit alors clé par clé, comme avant.
     * Même règle que get() pour ce que cette page vient d'écrire ou n'a pas encore envoyé : la
     * copie locale l'emporte, et une telle clé figure dans la liste même absente du serveur.
     * `{ suffixe }` restreint aux clés qui finissent ainsi (ex. '_progress').
     */
    async lister(prefixe, { suffixe = null } = {}) {
        if (!this._provider) await this.init();
        if (!this._provider || typeof this._provider.lister !== 'function') return null;
        let lignes;
        try {
            lignes = await this._provider.lister(prefixe, { suffixe });
        } catch (e) {
            console.warn('[storage] lister("' + prefixe + '") → lecture clé par clé :', e && e.message);
            return null;
        }
        if (!Array.isArray(lignes)) return null;

        const resultat = new Map();
        for (const ligne of lignes) {
            if (!ligne || typeof ligne.key !== 'string' || !ligne.key.startsWith(prefixe)) continue;
            if (suffixe && !ligne.key.endsWith(suffixe)) continue;
            resultat.set(ligne.key, ligne.value === undefined ? null : ligne.value);
        }
        if (!this._noCache) {
            const locale = (key) => {
                const ecrite = _ecrituresRecentes.get(key);
                return (ecrite !== undefined && Date.now() - ecrite < FENETRE_ECRITURE_MS) || SyncManager.hasPendingFor(key);
            };
            for (const [key, value] of resultat) {
                if (locale(key)) {
                    const local = Cache.get(key);
                    if (local !== null) resultat.set(key, local);
                } else if (value !== null) {
                    try { Cache.set(key, value); } catch (e) { /* cache plein : sans gravité ici */ }
                }
            }
            for (const key of Cache.keys()) {
                if (key.startsWith(prefixe) && (!suffixe || key.endsWith(suffixe)) && !resultat.has(key) && locale(key)) {
                    const local = Cache.get(key);
                    if (local !== null) resultat.set(key, local);
                }
            }
        }
        return resultat;
    },

    /**
     * Vrai si cette page vient d'écrire `key` ou ne l'a pas encore envoyée : sa copie locale est
     * alors la bonne (même règle que get()). Pour qui garde une lecture groupée un moment
     * (teacherDashboard.getStudentProgress) et doit relire ces clés-là par get().
     */
    aUneCopieLocaleRecente(key) {
        if (this._noCache) return false;
        const ecrite = _ecrituresRecentes.get(key);
        return (ecrite !== undefined && Date.now() - ecrite < FENETRE_ECRITURE_MS) || SyncManager.hasPendingFor(key);
    },

    /**
     * Retourne toutes les clés (backend + cache local fusionnés).
     */
    async keys() {
        if (!this._provider) await this.init();
        const keysSet = new Set();

        try {
            const backendKeys = await this._provider.keys();
            if (Array.isArray(backendKeys)) backendKeys.forEach(k => keysSet.add(k));
        } catch (e) {
            // Hors-ligne : on continue avec le cache seul
        }

        Cache.keys().forEach(k => keysSet.add(k));
        return Array.from(keysSet);
    }
};

// ============================================================================
// SERVICE SYNCHRONE (compatibilité avec l'existant)
// ============================================================================

class StorageService {
    static get(key, defaultValue = null) {
        const value = localStorage.getItem(key);
        return value ? JSON.parse(value) : defaultValue;
    }
    static set(key, value) {
        localStorage.setItem(key, JSON.stringify(value));
    }
    static remove(key) {
        localStorage.removeItem(key);
    }
}

// ============================================================================
// INITIALISATION AU CHARGEMENT
// ============================================================================

(function initStorage() {
    const run = () => {
        StatusBanner.remove();

        storage.init().then(async () => {
            //console.log('[storage] Provider initialisé');

            // ── Test de connectivité au démarrage ──────────────────────────
            // On tente un get() sur une clé fictive légère pour savoir si le
            // backend est joignable, et on affiche la bannière immédiatement
            // si ce n'est pas le cas — sans attendre une action utilisateur.
            const provider = window._storageProvider;
            if (provider) {
                try {
                    await provider.get('__ping__');
                    // Succès → backend joignable, pas de bannière
                    window._storageOnline = true;
                } catch (e) {
                    window._storageOnline = false;
                    const pending = SyncManager.getQueue().length;
                    StatusBanner.show('offline', pending > 0
                        ? '⚠️ Serveur inaccessible — ' + pending + ' opération(s) en attente'
                        : '⚠️ Serveur de données inaccessible — connexion impossible'
                    );
                }
            }

            // File en attente au chargement : on la rejoue si le serveur répond, sinon la relance
            // programmée s'en charge (plus besoin de changer de page pour qu'elle reparte).
            if (SyncManager.hasPending()) {
                if (window._storageOnline !== false && navigator.onLine) synchroniserFile();
                else { SyncManager.planifier(); afficherEtatFile(); }
            }
        }).catch(e => {
            console.warn('[storage] Échec init:', e.message);
        });

        // Retour du réseau, ou de l'élève sur l'onglet : on n'attend pas la relance programmée.
        const relancerSiEnAttente = () => { if (SyncManager.enAttenteVisible() > 0 && !SyncManager._syncing) synchroniserFile(); };
        window.addEventListener('online', relancerSiEnAttente);
        window.addEventListener('focus', relancerSiEnAttente);
        document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'visible') relancerSiEnAttente();
        });

        window.addEventListener('offline', () => {
            const pending = SyncManager.getQueue().length;
            StatusBanner.show('offline', pending > 0
                ? '⚠️ Connexion perdue — ' + pending + ' enregistrement(s) en attente'
                : '⚠️ Connexion perdue — vos réponses seront enregistrées automatiquement'
            );
        });

        console.log('✅ storage.js chargé (multi-backend + cache + queue offline)');
    };

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', run);
    } else {
        run();
    }
})();

// ============================================================================
// STATIC JSON — Ressources JSON en lecture seule (cours.json, etc.)
// ============================================================================
// Stratégie de résolution pour un chemin donné (ex: '/parcours/cours.json'), mode 'auto' :
//
//   1. Cache mémoire de la page    → retour immédiat, aucun I/O
//   2. Provider parcours_data      → _parcoursProvider.get('cours.json') (le fichier publié par XPro)
//   3. Repli fichier statique      → GET (window.BASE || '') + chemin
//
// setSourcePreference('static' | 'provider') inverse l'ordre. La source retenue est connue
// (getWithInfo) : c'est elle qui dit à parcours.js si les lignes se lisent en direct.
// La valeur est mise en cache mémoire dès le premier succès, le temps de la page.
// Aucune écriture dans localStorage : ces données ne changent pas.
//
// API publique :
//   await staticJson.get('/parcours/cours.json')  → objet JS ou null
//   staticJson.prefetch('/parcours/cours.json')   → déclenche en arrière-plan
//   staticJson.invalidate('/parcours/cours.json') → vide le cache mémoire
// ============================================================================

const staticJson = (function () {

    // Cache mémoire : chemin → valeur parsée (ou null si introuvable)
    const _cache = new Map();

    // Promesses en cours : évite les doubles fetch simultanés pour le même chemin
    const _pending = new Map();

    // Source d'origine de chaque chemin (provider | static | null)
    const _source = new Map();

    // Préférence de source par chemin : 'auto' (défaut), 'provider', 'static'
    const _sourcePreference = new Map();

    /**
     * Construit l'URL statique complète pour un chemin relatif.
     */
    function _staticUrl(path) {
        const base = (window.BASE || '').replace(/\/$/, '');
        const p    = path.startsWith('/') ? path : '/' + path;
        return base + p;
    }

    /**
     * Tente de charger le fichier statique via HTTP.
     * Retourne l'objet parsé ou null (sans lever d'exception).
     */
    async function _fetchStatic(path) {
        try {
            const url  = _staticUrl(path);
            const resp = await fetch(url);
            if (!resp.ok) return null;
            return await resp.json();
        } catch (e) {
            console.info('[staticJson] Fichier statique indisponible pour "' + path + '":', e.message);
            return null;
        }
    }

    /**
     * Derive la cle de lookup dans parcours_data a partir du chemin.
     * Ex: '/parcours/cours.json' -> 'cours.json'
     */
    function _parcoursKey(filePath) {
        return filePath.split('/').pop();
    }

    // ── MÉMOIRE DE cours.json DANS LE NAVIGATEUR (20/11/2026) ────────────────────────────────
    // cours.json pèse 6,8 Mo (tous les parcours), et chaque page ouverte par un apprenant le
    // retéléchargeait depuis la base — l'accueil, chaque chapitre : quelques Go par séance, la
    // limite de bande passante d'Appwrite atteinte en deux séances. On le garde maintenant dans
    // le navigateur (IndexedDB, un Mo n'y pose pas de problème, contrairement à localStorage) avec
    // la date que la base a posée en l'écrivant. À chaque page, seule cette date est demandée
    // (provider.lister sans valeurs : quelques centaines d'octets) ; le fichier n'est retéléchargé
    // que s'il a été republié. La date est toujours redemandée : rien n'est jamais en retard sur
    // la base. Pas de date possible (base qui ne sait pas lister, panne de la lecture des dates),
    // ou pas d'IndexedDB (navigation privée…) : lecture directe, comme avant.

    const _memoire = (function () {
        const NOM = 'coursInteractifs-memoire', TABLE = 'fichiers';
        let ouverture = null;
        function ouvrir() {
            if (ouverture) return ouverture;
            ouverture = new Promise((resolve) => {
                try {
                    if (typeof indexedDB === 'undefined' || !indexedDB) return resolve(null);
                    const req = indexedDB.open(NOM, 1);
                    req.onupgradeneeded = () => { try { req.result.createObjectStore(TABLE); } catch (_) {} };
                    req.onsuccess = () => resolve(req.result);
                    req.onerror = () => resolve(null);
                    req.onblocked = () => resolve(null);
                } catch (_) { resolve(null); }
            });
            return ouverture;
        }
        async function operation(mode, fn) {
            const db = await ouvrir();
            if (!db) return null;
            return new Promise((resolve) => {
                try {
                    const tx = db.transaction(TABLE, mode);
                    const req = fn(tx.objectStore(TABLE));
                    tx.oncomplete = () => resolve(req ? req.result : null);
                    tx.onerror = () => resolve(null);
                    tx.onabort = () => resolve(null);
                } catch (_) { resolve(null); }
            });
        }
        return {
            lire: (id) => operation('readonly', s => s.get(id)),
            ecrire: (id, v) => operation('readwrite', s => s.put(v, id)),
        };
    })();

    // L'identité de la base : deux bases (ou deux formateurs en mode Web) ne partagent rien.
    function _identiteProvider(provider) {
        return [provider._endpoint || provider._url || '', provider._project || '', provider._databaseId || '',
                provider._collectionId || provider._table || '', provider._ownerId || ''].join('|');
    }

    /**
     * La valeur de `cle` dans parcours_data, gardée dans le navigateur et relue seulement si sa
     * date a changé. Exposée (staticJson._lireParLaDate) pour le test, avec une mémoire de test.
     * @returns {Promise<{ value: any, telecharge: boolean }>}
     */
    async function _lireParLaDate(provider, cle, memoire = _memoire) {
        let jeton = null;
        if (typeof provider.lister === 'function') {
            try {
                const dates = await provider.lister(cle, { valeurs: false });
                const ligne = (dates || []).find(l => l && l.key === cle);
                if (!ligne) return { value: null, telecharge: false };   // absent de la base
                jeton = ligne.jeton || null;
            } catch (e) {
                jeton = null;   // dates illisibles : lecture directe ci-dessous
            }
        }
        const id = _identiteProvider(provider) + '|' + cle;
        if (jeton) {
            const gardee = await memoire.lire(id);
            if (gardee && gardee.jeton === jeton) return { value: gardee.value, telecharge: false };
        }
        const value = await provider.get(cle);
        if (jeton && value !== null && value !== undefined) await memoire.ecrire(id, { jeton, value });
        return { value, telecharge: true };
    }

    /**
     * Tente de charger le JSON depuis parcours_data via _parcoursProvider.
     * Retourne l'objet parse ou null (sans lever d'exception).
     */
    async function _fetchFromProvider(filePath) {
        let provider = window._parcoursProvider;
        if (!provider) {
            // Attendre que storage.init() soit terminé (loadProvider() a créé _parcoursProvider)
            try {
                await storage.init();
            } catch (_) {
                console.warn('[staticJson] storage.init() a echoue.');
                return null;
            }
            provider = window._parcoursProvider;
            if (!provider) {
                console.warn('[staticJson] _parcoursProvider toujours indisponible apres init.');
                return null;
            }
        }
        try {
            const { value, telecharge } = await _lireParLaDate(provider, _parcoursKey(filePath));
            if (value !== null) {
                console.info('[staticJson] "' + filePath + '" ' + (telecharge
                    ? 'chargé depuis parcours_data.'
                    : 'inchangé depuis la dernière lecture : repris dans le navigateur.'));
            }
            return value;
        } catch (e) {
            console.warn('[staticJson] Echec parcours_data pour "' + filePath + '":', e.message);
            return null;
        }
    }

    /**
     * Résolution complète avec mise en cache et suivi de la source.
     * Respecte la préférence de source si définie.
     */
    async function _resolve(path) {
        // 1. Cache mémoire
        if (_cache.has(path)) return _cache.get(path);

        // 2. Si un fetch est déjà en cours pour ce chemin, on attend le même
        if (_pending.has(path)) return _pending.get(path);

        const promise = (async () => {
            const pref = _sourcePreference.get(path) || 'auto';
            let value = null;
            let source = null;

            if (pref === 'static') {
                // Forcer le fichier statique d'abord
                value = await _fetchStatic(path);
                if (value !== null) {
                    source = 'static';
                } else {
                    // Fallback provider
                    value = await _fetchFromProvider(path);
                    if (value !== null) source = 'provider';
                }
            } else if (pref === 'provider') {
                // Forcer le provider d'abord
                value = await _fetchFromProvider(path);
                if (value !== null) {
                    source = 'provider';
                } else {
                    // Fallback fichier statique
                    value = await _fetchStatic(path);
                    if (value !== null) source = 'static';
                }
            } else {
                // Mode 'auto' : comportement d'origine (provider puis statique)
                value = await _fetchFromProvider(path);
                if (value !== null) {
                    source = 'provider';
                } else {
                    value = await _fetchStatic(path);
                    if (value !== null) source = 'static';
                }
            }

            if (value === null) {
                console.warn('[staticJson] "' + path + '" introuvable (provider + statique).');
            } else {
                _source.set(path, source);
            }

            _cache.set(path, value);
            _pending.delete(path);
            return value;
        })();

        _pending.set(path, promise);
        return promise;
    }

    return {
        _lireParLaDate,
        /**
         * Charge et retourne le JSON pour le chemin donné.
         * Résultat mis en cache mémoire pour toute la session.
         *
         * @param   {string} path  Chemin absolu, ex: '/parcours/cours.json'
         * @returns {Promise<any|null>}
         */
        get(path) {
            return _resolve(path);
        },

        /**
         * Charge le JSON et retourne des métadonnées sur la provenance.
         *
         * @param   {string} path Chemin absolu
         * @returns {Promise<{data: any|null, source: string|null, cached: boolean}>}
         */
        async getWithInfo(path) {
            const inCache = _cache.has(path);
            const data = await _resolve(path);
            const source = _source.get(path) || null;
            return { data, source, cached: inCache };
        },

        /**
         * Définit la préférence de source pour un chemin.
         * Invalide le cache pour forcer un rechargement avec la nouvelle préférence.
         *
         * @param {string} path       Chemin absolu
         * @param {string} preference 'auto' | 'provider' | 'static'
         */
        setSourcePreference(path, preference) {
            const valid = ['auto', 'provider', 'static'];
            if (!valid.includes(preference)) {
                console.warn('[staticJson] Preference invalide:', preference, '→ utilise auto');
                preference = 'auto';
            }
            _sourcePreference.set(path, preference);
            // Invalider le cache pour que le prochain get() applique la nouvelle préférence
            _cache.delete(path);
            _source.delete(path);
        },

        /**
         * Déclenche la résolution en arrière-plan sans attendre.
         * Appeler en début de page pour préchauffer le cache.
         *
         * @param {string|string[]} paths
         */
        prefetch(paths) {
            const list = Array.isArray(paths) ? paths : [paths];
            list.forEach(p => _resolve(p).catch(() => {}));
        },

        /**
         * Vide le cache mémoire pour un chemin (ou tout si omis).
         * Utile en développement ou tests.
         *
         * @param {string} [path]
         */
        invalidate(path) {
            if (path) {
                _cache.delete(path);
                _source.delete(path);
            } else {
                _cache.clear();
                _source.clear();
            }
        },

        /**
         * Retourne la source connue pour un chemin (sans recharger).
         * Utile pour l'affichage après un get() / getWithInfo().
         *
         * @param {string} path
         * @returns {string|null} 'provider' | 'static' | null
         */
        getKnownSource(path) {
            return _source.get(path) || null;
        }
    };

})();

// ============================================================================
// JETON DE RÉCUPÉRATION — comparaison sur empreinte, jamais sur la valeur
// ============================================================================
//
// Ce jeton contourne toute l'authentification formateur : saisi dans le champ
// mot de passe, il ouvre le tableau de bord et crée au besoin un compte
// PROF001. Il vivait auparavant en clair dans trois fichiers du dépôt — donc
// publié sur GitHub Pages, donc lisible par n'importe quel visiteur, et
// identique dans chaque fork.
//
// CE QUE LE HACHAGE N'APPORTE PAS. La vérification reste côté client, dans du
// code que le visiteur contrôle : il peut éditer le JS de sa propre page et
// franchir la porte sans rien connaître. Pour la façade locale, ce n'est donc
// pas une sécurité, et il ne faut pas le croire.
//
// CE QUE LE HACHAGE APPORTE, et qui justifie l'opération : la valeur en clair
// disparaît du dépôt. Or c'est la MÊME valeur qui est posée en secret de
// fonction Supabase (`supabase secrets set RECOVERY_TOKEN=…`) et vérifiée
// côté serveur par la fonction `superadmin`, hors d'atteinte du navigateur.
// Tant qu'elle était publiée, ce contrôle serveur ne contrôlait rien. Il
// redevient réel.
//
// D'où le partage du travail : le client compare une empreinte, mais transmet
// à la fonction serveur la valeur que l'utilisateur a TAPÉE — la seule que le
// serveur puisse rapprocher de son secret. Elle ne circule donc que dans une
// session ouverte par quelqu'un qui la connaissait déjà.
//
// SHA-256 sans sel, à dessein : un sel figé dans le même fichier public
// n'arrête personne, et il empêcherait de vérifier l'empreinte avec un outil
// ordinaire. La résistance vient de la longueur du jeton, pas d'un sel.

const HACHE_JETON_RECUPERATION =
    '18bfa93a2f1e1d98658c5696e20a6091d06e928bdd5901e167ce1b9ee285d8dc';

// Constantes de SHA-256 (racines cubiques des 64 premiers nombres premiers).
const _K256 = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
];

/**
 * SHA-256 en JavaScript pur.
 *
 * Présent comme filet, et non par goût de réécrire une primitive :
 * `crypto.subtle` n'existe que dans un contexte sécurisé, et XSpro charge le
 * site embarqué depuis une URL `file://`. La spécification range bien `file`
 * parmi les origines dignes de confiance, mais faire dépendre la connexion
 * formateur de ce détail de plateforme reviendrait à parier. Ici la question
 * ne se pose plus.
 *
 * @param {Uint8Array} octets
 * @returns {string} empreinte hexadécimale sur 64 caractères
 */
function _sha256Pur(octets) {
    const H = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
               0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];

    const longueurBits = octets.length * 8;

    // Remplissage : un bit à 1, des zéros, puis la longueur sur 64 bits.
    const taille = (((octets.length + 8) >> 6) + 1) << 6;
    const bloc = new Uint8Array(taille);
    bloc.set(octets);
    bloc[octets.length] = 0x80;

    const vue = new DataView(bloc.buffer);
    vue.setUint32(taille - 8, Math.floor(longueurBits / 4294967296));
    vue.setUint32(taille - 4, longueurBits >>> 0);

    const w = new Uint32Array(64);
    const rotr = (x, n) => (x >>> n) | (x << (32 - n));

    for (let debut = 0; debut < taille; debut += 64) {
        for (let i = 0; i < 16; i++) w[i] = vue.getUint32(debut + i * 4);
        for (let i = 16; i < 64; i++) {
            const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
            const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
            w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
        }

        let a = H[0], b = H[1], c = H[2], d = H[3];
        let e = H[4], f = H[5], g = H[6], h = H[7];

        for (let i = 0; i < 64; i++) {
            const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
            const ch = (e & f) ^ ((~e) & g);
            const t1 = (h + S1 + ch + _K256[i] + w[i]) >>> 0;
            const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
            const maj = (a & b) ^ (a & c) ^ (b & c);
            const t2 = (S0 + maj) >>> 0;
            h = g; g = f; f = e; e = (d + t1) >>> 0;
            d = c; c = b; b = a; a = (t1 + t2) >>> 0;
        }

        H[0] = (H[0] + a) >>> 0; H[1] = (H[1] + b) >>> 0;
        H[2] = (H[2] + c) >>> 0; H[3] = (H[3] + d) >>> 0;
        H[4] = (H[4] + e) >>> 0; H[5] = (H[5] + f) >>> 0;
        H[6] = (H[6] + g) >>> 0; H[7] = (H[7] + h) >>> 0;
    }

    let hex = '';
    for (let i = 0; i < 8; i++) hex += H[i].toString(16).padStart(8, '0');
    return hex;
}

/**
 * Empreinte SHA-256 hexadécimale d'une chaîne, par l'implémentation natale du
 * navigateur quand elle est accessible.
 *
 * @param {string} texte
 * @returns {Promise<string>}
 */
async function sha256Hex(texte) {
    const octets = new TextEncoder().encode(texte);

    const sousSysteme = (typeof crypto !== 'undefined') && crypto.subtle;
    if (sousSysteme && typeof sousSysteme.digest === 'function') {
        try {
            const empreinte = await sousSysteme.digest('SHA-256', octets);
            return Array.from(new Uint8Array(empreinte))
                .map((o) => o.toString(16).padStart(2, '0'))
                .join('');
        } catch (_) {
            // Contexte non sécurisé, ou algorithme refusé : on retombe sur le
            // calcul en JavaScript, qui rend la même empreinte.
        }
    }

    return _sha256Pur(octets);
}

/**
 * La saisie est-elle le jeton de récupération ?
 *
 * @param {string} saisie
 * @returns {Promise<boolean>}
 */
async function estJetonRecuperation(saisie) {
    if (!saisie) return false;
    return (await sha256Hex(saisie)) === HACHE_JETON_RECUPERATION;
}

// ============================================================================
// MOT DE PASSE FORMATEUR — empreinte salée, jamais la valeur
// ============================================================================
//
// La clé `teacher_password` vit dans le stockage cloud, lisible par tout
// visiteur du site publié (identifiant de projet public). Un formateur qui y
// mettait un mot de passe réutilisé ailleurs l'exposait, et les navigateurs
// signalaient le site. On n'y range donc plus que l'empreinte :
//
//     pbkdf2-sha256$<itérations>$<sel hex>$<empreinte hex>
//
// Contrairement au jeton de récupération, long et aléatoire, un mot de passe
// choisi par un humain se devine : d'où PBKDF2 et un sel propre à chaque
// enregistrement, et non un SHA-256 nu.
//
// Une valeur sans ce préfixe est un ancien mot de passe en clair : il reste
// accepté, et la connexion qui le reconnaît le remplace par son empreinte.

const PREFIXE_EMPREINTE_MDP = 'pbkdf2-sha256$';
const ITERATIONS_EMPREINTE_MDP = 100000;

function _octetsEnHex(octets) {
    return Array.from(octets).map((o) => o.toString(16).padStart(2, '0')).join('');
}

function _hexEnOctets(hex) {
    const octets = new Uint8Array(hex.length / 2);
    for (let i = 0; i < octets.length; i++) octets[i] = parseInt(hex.substr(i * 2, 2), 16);
    return octets;
}

/**
 * PBKDF2-HMAC-SHA256 en JavaScript pur, sur _sha256Pur — même filet que
 * sha256Hex() pour le cas où `crypto.subtle` manquerait (cf. plus haut).
 * Un seul bloc de sortie : 32 octets suffisent.
 */
function _pbkdf2Pur(motOctets, sel, iterations) {
    let cle = motOctets.length > 64 ? _hexEnOctets(_sha256Pur(motOctets)) : motOctets;
    const ipad = new Uint8Array(64 + 32);
    const opad = new Uint8Array(64 + 32);
    for (let i = 0; i < 64; i++) {
        ipad[i] = (cle[i] || 0) ^ 0x36;
        opad[i] = (cle[i] || 0) ^ 0x5c;
    }
    const hmac = (message) => {
        const interne = new Uint8Array(64 + message.length);
        interne.set(ipad.subarray(0, 64));
        interne.set(message, 64);
        opad.set(_hexEnOctets(_sha256Pur(interne)), 64);
        return _hexEnOctets(_sha256Pur(opad));
    };

    const premier = new Uint8Array(sel.length + 4);
    premier.set(sel);
    premier[sel.length + 3] = 1; // numéro de bloc, sur 32 bits gros-boutiste
    let u = hmac(premier);
    const resultat = u.slice();
    for (let i = 1; i < iterations; i++) {
        u = hmac(u);
        for (let j = 0; j < 32; j++) resultat[j] ^= u[j];
    }
    return resultat;
}

async function _pbkdf2(motDePasse, sel, iterations) {
    const motOctets = new TextEncoder().encode(motDePasse);

    const sousSysteme = (typeof crypto !== 'undefined') && crypto.subtle;
    if (sousSysteme && typeof sousSysteme.deriveBits === 'function') {
        try {
            const cle = await sousSysteme.importKey('raw', motOctets, 'PBKDF2', false, ['deriveBits']);
            const bits = await sousSysteme.deriveBits(
                { name: 'PBKDF2', hash: 'SHA-256', salt: sel, iterations }, cle, 256);
            return new Uint8Array(bits);
        } catch (_) {
            // Contexte non sécurisé : même calcul en JavaScript.
        }
    }
    return _pbkdf2Pur(motOctets, sel, iterations);
}

/**
 * Empreinte à ranger sous `teacher_password`, avec un sel neuf.
 *
 * @param {string} motDePasse
 * @returns {Promise<string>}
 */
async function empreinteMotDePasse(motDePasse) {
    const sel = new Uint8Array(16);
    crypto.getRandomValues(sel);
    const empreinte = await _pbkdf2(motDePasse, sel, ITERATIONS_EMPREINTE_MDP);
    return PREFIXE_EMPREINTE_MDP + ITERATIONS_EMPREINTE_MDP + '$' + _octetsEnHex(sel) + '$' + _octetsEnHex(empreinte);
}

/**
 * La saisie correspond-elle au mot de passe enregistré ?
 *
 * Un ancien mot de passe encore en clair, reconnu, est aussitôt remplacé par
 * son empreinte. Un échec de cette réécriture (hors-ligne, par exemple)
 * n'empêche pas la connexion : la migration se refera à la suivante.
 *
 * @param {string} saisie
 * @param {string|null} enregistre  valeur lue sous `teacher_password`
 * @returns {Promise<boolean>}
 */
async function verifierMotDePasse(saisie, enregistre) {
    if (!saisie || !enregistre || typeof enregistre !== 'string') return false;

    if (!enregistre.startsWith(PREFIXE_EMPREINTE_MDP)) {
        if (saisie !== enregistre) return false;
        try { await storage.set('teacher_password', await empreinteMotDePasse(saisie)); } catch (_) {}
        return true;
    }

    const [, iterations, selHex, empreinteHex] = enregistre.split('$');
    const calcul = await _pbkdf2(saisie, _hexEnOctets(selHex), parseInt(iterations, 10));
    return _octetsEnHex(calcul) === empreinteHex;
}

// ============================================================================
// EXPORTS GLOBAUX
// ============================================================================
window.storage        = storage;
window.loadMode       = loadMode;
window.sha256Hex      = sha256Hex;
window.estJetonRecuperation = estJetonRecuperation;
window.empreinteMotDePasse  = empreinteMotDePasse;
window.verifierMotDePasse   = verifierMotDePasse;
window.STORAGE_KEYS   = STORAGE_KEYS;
window.APP_CONFIG     = APP_CONFIG;
window.StorageService = StorageService;
window.SyncManager    = SyncManager; // exposé pour debug console
window.synchroniserFile    = synchroniserFile;
window.uneEcritureALaFois  = uneEcritureALaFois;   // saveProgress (progressManager.js)
window.staticJson     = staticJson;