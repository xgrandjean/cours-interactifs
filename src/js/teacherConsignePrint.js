/**
 * teacherConsignePrint.js — La feuille de consignes imprimable du mode Consigne
 * ============================================================================
 *
 * INTENTION
 * ---------
 * En mode Consigne, l'apprenant répond sur papier. Il lui faut donc une feuille : les
 * énoncés, la place pour écrire, et surtout un QRCode par question — celui que le
 * formateur scanne depuis « ✍️ Correction en salle » pour noter la question sans avoir à
 * retrouver la classe, l'apprenant et le chapitre dans son tableau de bord.
 *
 * La feuille est donc NOMINATIVE : le QRCode porte l'empreinte de l'apprenant, il ne peut
 * pas servir pour un autre. Un jeu de pages par apprenant, une page de garde par jeu.
 *
 * Ce fichier tient la boîte de choix, l'amorçage des copies et l'impression par iframe. La
 * feuille elle-même — garde, questions, QRCodes, nom en vertical, calage des images, pages
 * numérotées par apprenant — est construite par core/feuillesConsigne.js, que XEdu partage
 * (07/12/2026).
 *
 * LES QUESTIONS DE CHAQUE APPRENANT
 * ---------------------------------
 * Chaque jeu porte les questions de LA COPIE de l'apprenant : sa version du chapitre (une
 * copie commencée vit avec elle, décision du 04/12/2026), réduite à son tirage s'il en a un
 * (une copie commencée dans un mode qui tire). Avant le 07/12/2026, la feuille imprimait les
 * questions publiées : un chapitre republié après le début des copies donnait sur papier des
 * questions que la copie n'attendait pas. Une version introuvable (base injoignable) arrête
 * l'impression plutôt que d'imprimer la version publiée en silence.
 *
 * CE QUI EST ÉCRIT EN BASE, ET POURQUOI
 * -------------------------------------
 * Le QRCode lui-même n'écrit rien : sa charge est autoporteuse (voir qrCharge.js).
 * Imprimer, en revanche, CRÉE la ligne de suivi de l'apprenant si elle n'existe pas.
 *
 * C'est délibéré et c'est le seul moyen d'y arriver. Un apprenant qui travaille sur papier
 * n'ouvre jamais le chapitre dans l'application : il n'a donc aucune entrée
 * `progress.chapters[chapitre]`. Or la liste des rendus saute les couples sans entrée
 * (teacherSubmissions.js), le modal de correction refuse de s'ouvrir sans elle, et la vue
 * XSpro n'affiche même pas d'onglet. Sans cet amorçage, la copie papier resterait
 * incorrigeable même avec la posture de correction du mode consigne.
 *
 * Imprimer la feuille EST le geste de distribuer le travail : c'est le bon moment pour
 * ouvrir le suivi, et c'est un geste explicite du formateur, pas un effet de bord.
 * L'entrée est créée par `ProgressManager.initChapter()`, la même fonction qu'au premier
 * démarrage d'un apprenant — donc avec `frozenAt` ET `frozenChapterMode` posés ensemble
 * (les séparer éteindrait tous les drapeaux de mode, cf. getExamContext.js), le tirage
 * (`questionsTirees`) et la version (`versionChapitre`) : la feuille suit cette copie.
 *
 * LES QRCODES SONT OPTIONNELS
 * ---------------------------
 * La case « Imprimer les QRCodes » est cochée par défaut, et peut être décochée : tout le
 * mode Consigne garde son intérêt pour qui veut seulement des feuilles d'énoncés
 * nominatives et corriger ensuite par les voies habituelles (le modal de correction, ou
 * XSpro). Décochée, le bloc du QRCode disparaît — et le nom qui lui est accolé avec lui,
 * puisqu'il n'a de sens qu'à côté de lui. La page de garde reste nominative dans les deux
 * cas, et l'amorçage du suivi a lieu dans les deux cas aussi : sans lui, la copie ne
 * s'afficherait nulle part, avec ou sans QRCode.
 *
 * L'EMPREINTE DES QRCODES, MÊME SANS HTTPS
 * ----------------------------------------
 * L'empreinte du QRCode est un SHA-256 (AtelierCodes.condensat → sha256Hex de storage.js).
 * Il passait autrefois par `crypto.subtle` seul, que le navigateur ne fournit qu'en HTTPS
 * ou sur localhost : sur une adresse de salle en http://192.168…, la case était verrouillée.
 * Le SHA-256 en JavaScript pur de storage.js prend désormais le relais, avec la même
 * empreinte : les QRCodes s'impriment depuis n'importe quelle adresse. La case ne se
 * verrouille plus que si ce calcul n'est pas chargé du tout — un défaut de page, pas de
 * contexte.
 *
 * IMPRESSION PAR IFRAME
 * ---------------------
 * On écrit un document complet dans une iframe cachée, puis on appelle son `print()`.
 * Plutôt qu'une fenêtre séparée : pas de bloqueur de popup à contourner, et le même
 * chemin fonctionne dans le navigateur comme dans la copie embarquée sous Electron.
 * L'aperçu du navigateur sert de relecture, et son « Enregistrer au format PDF » suffit à
 * qui veut garder la feuille.
 */

(function () {
    'use strict';

    const F = () => window.FeuillesConsigne;
    const echapper = (t) => F().echapper(t);

    const TeacherConsignePrint = {

        dashboard: null,
        chapterId: null,

        // ====================================================================
        // ENTRÉE
        // ====================================================================

        /** Ouvre la boîte de choix. Appelé depuis la carte de chapitre (teacherChapters.js). */
        async ouvrir(chapterId, dashboard) {
            this.dashboard = dashboard;
            this.chapterId = chapterId;

            if (!window.FeuillesConsigne) {
                alert("Le module de la feuille (core/feuillesConsigne.js) n'est pas chargé : rechargez la page.");
                return;
            }
            const chapitre = this._chapitre();
            if (!chapitre) {
                alert('Chapitre introuvable.');
                return;
            }

            const apprenants = await dashboard.getStudents();
            this._afficherModale(chapitre, apprenants);
        },

        /**
         * La configuration du chapitre vient de `dashboard.chapters`, qui fusionne déjà
         * cours.json et les réglages de chapter_config : c'est là que vit le mode choisi.
         */
        _chapitre() {
            return (this.dashboard?.chapters || []).find(ch => ch.id == this.chapterId) || null;
        },

        /**
         * L'empreinte est-elle calculable ? sha256Hex (storage.js) marche partout, HTTPS ou
         * non ; crypto.subtle seul ne marche qu'en contexte sûr. On teste la capacité, pas
         * le protocole.
         */
        _empreintePossible() {
            return typeof window.sha256Hex === 'function'
                || Boolean(window.isSecureContext && window.crypto?.subtle);
        },

        // ====================================================================
        // BOÎTE DE CHOIX
        // ====================================================================

        _afficherModale(chapitre, apprenants) {
            this.fermer();

            const classes = [...new Set(apprenants.map(a => a.class).filter(Boolean))].sort();
            const corps = this._corpsChoix(apprenants, classes);

            const html = `
                <div class="modal-overlay" id="consigne-print-modal">
                    <div class="modal-content" style="max-width: 560px;">
                        <div class="modal-header">
                            <h3>🖨️ Imprimer fiches apprenants — ${echapper(chapitre.title)}</h3>
                            <button class="close-btn" id="consigne-print-close">&times;</button>
                        </div>
                        <div class="modal-body">${corps}</div>
                    </div>
                </div>`;
            document.body.insertAdjacentHTML('beforeend', html);

            document.getElementById('consigne-print-close').addEventListener('click', () => this.fermer());

            const selClasse = document.getElementById('consigne-print-classe');
            if (!selClasse) return;   // parcours sans apprenant : rien à régler
            const selApprenant = document.getElementById('consigne-print-apprenant');
            const majApprenants = () => {
                const classe = selClasse.value;
                const retenus = classe === 'all' ? apprenants : apprenants.filter(a => a.class === classe);
                selApprenant.innerHTML = `<option value="all">— Tous les apprenants (${retenus.length}) —</option>`
                    + retenus.map(a => `<option value="${echapper(a.id)}">${echapper(a.name)}</option>`).join('');
            };
            majApprenants();
            selClasse.addEventListener('change', majApprenants);

            document.getElementById('consigne-print-go').addEventListener('click', async () => {
                const classe = selClasse.value;
                const choix = selApprenant.value;
                const retenus = (classe === 'all' ? apprenants : apprenants.filter(a => a.class === classe))
                    .filter(a => choix === 'all' || a.id === choix);
                if (!retenus.length) { alert('Aucun apprenant sélectionné.'); return; }
                const caseQR = document.getElementById('consigne-print-qr');
                this.place = window.PlaceReponse ? PlaceReponse.lire('consigne-print-place') : null;
                await this._imprimer(chapitre, retenus, Boolean(caseQR?.checked));
            });
        },

        _corpsChoix(apprenants, classes) {
            if (!apprenants.length) {
                return `<p>Aucun apprenant dans ce parcours. Ajoutez-en dans « 👥 Utilisateurs »
                        avant d'imprimer : la feuille est nominative, chaque QRCode ne vaut que
                        pour un apprenant.</p>`;
            }
            // Le calcul d'empreinte ne conditionne QUE les QRCodes. S'il manque, on décoche
            // et on verrouille la case au lieu de refuser toute la feuille : les énoncés, eux,
            // s'impriment sans aucun calcul.
            const qrPossible = this._empreintePossible();
            return `
                <div class="form-group">
                    <label for="consigne-print-classe">Classe</label>
                    <select id="consigne-print-classe" style="width:100%; padding:0.4rem;">
                        <option value="all">Toutes</option>
                        ${classes.map(c => `<option value="${echapper(c)}">${echapper(c)}</option>`).join('')}
                    </select>
                </div>
                <div class="form-group" style="margin-top:0.75rem;">
                    <label for="consigne-print-apprenant">Apprenant</label>
                    <select id="consigne-print-apprenant" style="width:100%; padding:0.4rem;"></select>
                </div>
                <div class="form-group" style="margin-top:1rem;">
                    <label style="display:flex; align-items:flex-start; gap:0.5rem; cursor:${qrPossible ? 'pointer' : 'not-allowed'};">
                        <input type="checkbox" id="consigne-print-qr" style="margin-top:0.25rem;"
                               ${qrPossible ? 'checked' : 'disabled'}>
                        <span>
                            <strong>Imprimer les QRCodes</strong><br>
                            <span style="font-size:0.9em; color:#555;">
                                Un QRCode par question, à scanner depuis « ✍️ Correction en salle » pour
                                noter directement la question. Décochez pour une feuille d'énoncés
                                nue — le nom accolé aux QRCodes disparaît avec eux, et la correction
                                se fait alors par les voies habituelles.
                            </span>
                        </span>
                    </label>
                </div>
                ${qrPossible ? '' : this._noteContexte()}
                ${window.PlaceReponse ? `
                <div class="form-group" style="margin-top:1rem;">
                    <label for="consigne-print-place"><strong>Place pour répondre</strong></label>
                    ${PlaceReponse.selecteurHtml('consigne-print-place')}
                </div>` : ''}
                <p style="margin-top:1rem; font-size:0.9em; color:#555;">
                    Un jeu de pages par apprenant : en-tête nominatif, énoncés, barème et place
                    pour écrire. Chaque apprenant reçoit les questions de SA copie : la version du
                    chapitre qu'elle suit, s'il a été republié depuis.
                </p>
                <p style="margin-top:0.5rem; font-size:0.9em; background:#f6f1e7; border-left:4px solid #d9c9a3; color:#7a5c1e; padding:0.5rem 0.75rem;">
                    ℹ️ Imprimer ouvre aussi le <strong>suivi de correction</strong> des apprenants
                    concernés qui n'ont pas encore ouvert le chapitre. Sans cela leur copie papier
                    n'apparaîtrait nulle part : ni dans « 📬 Rendus à corriger », ni dans l'application de bureau.
                </p>
                <div style="margin-top:1rem; display:flex; gap:0.75rem; justify-content:flex-end;">
                    <button class="btn btn-primary" id="consigne-print-go">🖨️ Préparer l'impression</button>
                </div>`;
        },

        /**
         * Pourquoi la case QRCode est verrouillée ici — cas d'une page où le calcul
         * d'empreinte n'est pas chargé. La feuille d'énoncés sort quand même.
         */
        _noteContexte() {
            return `
                <p style="margin-top:0.5rem; font-size:0.9em; background:#fff3e0; border-left:4px solid #ffb74d; color:#8a4b00; padding:0.5rem 0.75rem;">
                    ⚠️ <strong>QRCodes indisponibles sur cette page</strong> — la feuille
                    d'énoncés, elle, s'imprime normalement.<br>
                    Le calcul de l'empreinte portée par les QRCodes n'est pas chargé : imprimer
                    quand même produirait des QRCodes que le scan ne rattacherait à personne.
                    Rechargez la page ; si le défaut persiste, signalez-le.
                </p>`;
        },

        fermer() {
            document.getElementById('consigne-print-modal')?.remove();
        },

        // ====================================================================
        // AMORÇAGE DU SUIVI
        // ====================================================================

        /**
         * La copie de l'apprenant sur ce chapitre ; créée si elle manque, avec la même fonction
         * qu'au premier démarrage d'un apprenant (tirage et version compris) : on ne fabrique
         * pas une structure à la main, elle dériverait de celle que produit l'application.
         *
         * @returns {{entree: object, amorcee: boolean}}
         */
        async _amorcerSuivi(apprenant, chapitre) {
            const progress = await this.dashboard.getStudentProgress(apprenant.id);
            if (!progress.chapters) progress.chapters = {};
            const existante = progress.chapters[this.chapterId];
            if (existante) return { entree: existante, amorcee: false };

            const entree = ProgressManager.initChapter(chapitre, apprenant.id);
            progress.chapters[this.chapterId] = entree;
            await storage.set(F().cleProgression(window.currentParcoursSlug, apprenant.id), progress);
            console.log(`[TeacherConsignePrint] suivi amorcé pour ${apprenant.id} sur le chapitre ${this.chapterId}`);
            return { entree, amorcee: true };
        },

        /**
         * Le chapitre tel que la copie le voit (SA version) et ses questions (son tirage).
         * null si sa version est introuvable : on n'imprime pas la version publiée à sa place.
         */
        async _chapitreDeLaCopie(chapitre, entree) {
            let config = chapitre;
            if (window.VersionsChapitres) {
                const lu = await VersionsChapitres.pourLaCopie(chapitre, entree);
                if (lu.introuvable) return null;
                config = lu.config;
            }
            return { config, questions: F().ordonner(ProgressManager.questionsDuChapitre(chapitre, entree)) };
        },

        // ====================================================================
        // CONSTRUCTION ET IMPRESSION
        // ====================================================================

        /**
         * @param {boolean} avecQR  case « Imprimer les QRCodes ». Décochée, on n'appelle ni le
         *   générateur ni le calcul d'empreinte : la feuille d'énoncés ne dépend de rien, et le
         *   formateur qui corrige par les voies habituelles n'a que faire des QRCodes.
         */
        async _imprimer(chapitre, apprenants, avecQR = true) {
            const bouton = document.getElementById('consigne-print-go');
            if (bouton) { bouton.disabled = true; bouton.textContent = '⏳ Préparation…'; }

            try {
                const slug = window.currentParcoursSlug || (window.Parcours ? Parcours.slug : null);
                if (!slug) { alert('Aucun parcours sélectionné.'); return; }
                if (avecQR && (typeof window.qrcode !== 'function' || !window.QRCharge)) {
                    alert("Le générateur de QRCode n'est pas chargé : impression annulée plutôt qu'une feuille aux QRCodes vides.\n\n"
                        + "Décochez « Imprimer les QRCodes » pour sortir la feuille d'énoncés malgré tout.");
                    return;
                }
                if (!(chapitre.questions || []).length) {
                    alert('Ce chapitre ne contient aucune question : rien à imprimer.');
                    return;
                }

                // Une question d'une même version n'est préparée qu'une fois pour tous les jeux.
                const images = new Map();
                const charger = (e) => (window.ImagesQuestions ? ImagesQuestions.charger(e) : Promise.resolve(null));

                // Une empreinte par apprenant, donc une boucle d'await : le calcul est
                // asynchrone, et rien ici ne peut être calculé d'avance. Sans QRCode, on
                // n'entre même pas dans ce calcul.
                let amorces = 0;
                const jeux = [];
                for (const apprenant of apprenants) {
                    let empreinte = null;
                    if (avecQR) {
                        empreinte = await QRCharge.empreinte(slug, apprenant.id);
                        if (!empreinte) {
                            alert(`Empreinte incalculable pour ${apprenant.name} : impression annulée.\n\n`
                                + "Cause probable : le module AtelierCodes ou storage.js n'est pas chargé.\n"
                                + "Décochez « Imprimer les QRCodes » pour sortir la feuille d'énoncés malgré tout.");
                            return;
                        }
                    }
                    // L'amorçage du suivi a lieu dans les DEUX cas : sans QRCode, le formateur
                    // corrigera depuis le modal ou depuis XSpro, qui ont tout autant besoin de
                    // l'entrée de progression pour montrer la copie.
                    const { entree, amorcee } = await this._amorcerSuivi(apprenant, chapitre);
                    if (amorcee) amorces++;

                    const copie = await this._chapitreDeLaCopie(chapitre, entree);
                    if (!copie) {
                        alert(`La version du chapitre que suit la copie de ${apprenant.name} est introuvable (base injoignable ?) : impression annulée.\n\n`
                            + "Imprimer la version publiée à sa place donnerait des questions que sa copie n'attend pas. Réessayez plus tard.");
                        return;
                    }
                    await F().preparerImages(copie.config, copie.questions, charger, images);
                    jeux.push(F().construireJeu({
                        chapitre, questions: copie.questions, apprenant, slug, empreinte, place: this.place, images,
                    }));
                }

                this._lancerImpression(F().construireDocument(chapitre.title, jeux.join('')));
                this.fermer();

                // Les vues qui listent les copies doivent voir les entrées qu'on vient de créer.
                if (amorces > 0 && this.dashboard?.modules?.submissions?.refresh) {
                    await this.dashboard.modules.submissions.refresh();
                }
            } catch (e) {
                console.error('[TeacherConsignePrint] impression abandonnée :', e);
                alert("Impression abandonnée : " + (e?.message || e));
            } finally {
                if (bouton) { bouton.disabled = false; bouton.textContent = "🖨️ Préparer l'impression"; }
            }
        },

        /**
         * Iframe cachée plutôt qu'une fenêtre : aucun bloqueur de popup à contourner, et le
         * même chemin fonctionne sous Electron. L'iframe est retirée après l'impression —
         * mais pas tout de suite : la fermer pendant que le dialogue est ouvert annulerait
         * l'impression dans certains navigateurs.
         *
         * Elle est hors de l'écran mais garde une vraie taille : la mise en page y mesure les
         * questions avant l'impression (une iframe de 0 × 0 ne laissait rien mesurer).
         */
        _lancerImpression(html) {
            document.getElementById('consigne-print-frame')?.remove();
            const PAGE = F().PAGE;

            const cadre = document.createElement('iframe');
            cadre.id = 'consigne-print-frame';
            cadre.setAttribute('aria-hidden', 'true');
            cadre.setAttribute('tabindex', '-1');
            cadre.style.cssText = `position:fixed; left:-${PAGE.largeurMm + 40}mm; top:0; width:${PAGE.largeurMm + 10}mm;`
                + ` height:${PAGE.hauteurMm}mm; border:0; pointer-events:none;`;
            document.body.appendChild(cadre);

            cadre.onload = async () => {
                try {
                    const bilan = await F().mettreEnPage(cadre.contentDocument);
                    console.log('[TeacherConsignePrint] calage :', JSON.stringify(bilan));
                } catch (e) {
                    console.warn('[TeacherConsignePrint] calage des questions impossible, feuille imprimée telle quelle :', e);
                }
                this._imprimerCadre(cadre);
            };

            const doc = cadre.contentWindow.document;
            doc.open();
            doc.write(html);
            doc.close();
        },

        /** Le dialogue d'impression, à part : un banc d'essai lit la feuille calée sans imprimer. */
        _imprimerCadre(cadre) {
            try {
                cadre.contentWindow.focus();
                cadre.contentWindow.print();
            } catch (e) {
                console.warn('[TeacherConsignePrint] print() a échoué :', e);
                alert("Le dialogue d'impression n'a pas pu s'ouvrir. Réessayez, ou utilisez l'impression du navigateur.");
            }
        }
    };

    window.TeacherConsignePrint = TeacherConsignePrint;
})();
