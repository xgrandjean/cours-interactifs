// ============================================================================
// COPIES PAPIER — XEdu au téléphone, mode Web sur un serveur XEdu (lot 4, 29/11/2026)
// ============================================================================
// On photographie les copies papier ; chaque copie part au serveur XEdu RANGÉE PAR PARCOURS — le slug lu sur un
// QRCode imprimé de la copie (format XSQ1, qrCharge.js), sinon le parcours choisi — et le fichier XEdu qui a ce
// parcours la relève dans « Copies à corriger », où le bureau relit le QRCode pour viser l'apprenant et la question.
// La connexion est celle du formateur (GitHub, cookie du serveur), la même que pour « Correction en salle ».
//
// « Une copie = un envoi » (09/12/2026, décision de l'utilisateur) : les pages d'une copie forment un bloc (p1, p2…,
// remises en ordre par ← →) qui part en UN envoi — au bureau, une demande et une fiche. Une copie scannée en partie
// part telle quelle : le bureau corrige ce qu'elle montre, le reste attend un autre envoi, traité de la même façon.
// Le bloc en cours est gardé dans la file (état « brouillon ») : une page photographiée survit au rechargement.
//
// Hors ligne : les copies attendent dans une file IndexedDB et repartent d'elles-mêmes (15 s, 30 s, 1 min, 2 min,
// puis 5 min), par morceaux de 4 Mio contrôlés par SHA-256 (le socle du serveur, serveur/socle/pieces.php dans XSpro).
// Une photo est réduite à 2400 px de côté. Un PDF part tel quel (son QRCode est relu au bureau).
//
// ⚠️ Comme suiviAtelier.js : cette page parle au stockage et au serveur, JAMAIS au tableau de bord.
// ============================================================================

const CopiesPapier = (() => {
    const TAILLE_MORCEAU = 4194304;
    const COTE_MAX = 2400;
    const DELAIS = [15, 30, 60, 120, 300].map((s) => s * 1000);
    const BASE_IDB = 'xedu-copies-papier';
    const CLE_PARCOURS = 'xedu_copies_parcours';

    let provider = null;
    let parcours = [];
    let envoiEnCours = false;
    let minuterie = null;
    let essais = 0;
    let releves = new Map();   // idDepot → releveLe (copies/mes-depots)
    let brouillon = null;      // la copie en cours : { id, etat: 'brouillon', pages: [{ idPiece, nom, blob, slug, qr }] }
    let urlsVignettes = [];
    // 📱 Le téléphone d'une salle XEdu (?salle=…&serveur=…, sessionAgent.js, 08/12/2026) : chaque copie de la file
    // garde SA salle ({ api, idSalle }) et part avec elle, même si la page a changé de salle depuis.
    let agent = null;

    const $ = (id) => document.getElementById(id);

    /* ── La file (IndexedDB) ─────────────────────────────────────────────── */

    function ouvrirBase() {
        return new Promise((resolve, reject) => {
            const r = indexedDB.open(BASE_IDB, 1);
            r.onupgradeneeded = () => r.result.createObjectStore('file', { keyPath: 'id' });
            r.onsuccess = () => resolve(r.result);
            r.onerror = () => reject(r.error);
        });
    }
    async function operation(mode, fn) {
        const db = await ouvrirBase();
        return new Promise((resolve, reject) => {
            const tx = db.transaction('file', mode);
            const req = fn(tx.objectStore('file'));
            tx.oncomplete = () => resolve(req ? req.result : undefined);
            tx.onerror = () => reject(tx.error);
        });
    }
    const lireFile = () => operation('readonly', (s) => s.getAll());
    const ecrireElement = (e) => operation('readwrite', (s) => s.put(e));
    const retirerElement = (id) => operation('readwrite', (s) => s.delete(id));

    /* ── Outils ──────────────────────────────────────────────────────────── */

    function uuid() {
        if (window.crypto && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
        const o = new Uint8Array(16);
        crypto.getRandomValues(o);
        o[6] = (o[6] & 0x0f) | 0x40; o[8] = (o[8] & 0x3f) | 0x80;
        const h = [...o].map((x) => x.toString(16).padStart(2, '0')).join('');
        return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
    }

    async function sha256(blob) {
        const octets = new Uint8Array(await blob.arrayBuffer());
        if (window.crypto && crypto.subtle) {
            try {
                const e = await crypto.subtle.digest('SHA-256', octets);
                return [...new Uint8Array(e)].map((x) => x.toString(16).padStart(2, '0')).join('');
            } catch (_) { /* contexte non sécurisé : calcul en JavaScript */ }
        }
        return _sha256Pur(octets);   // storage.js
    }

    const chargerScript = (src) => new Promise((resolve) => {
        if (typeof window.jsQR === 'function') return resolve(true);
        const s = document.createElement('script');
        s.src = src;
        s.onload = () => resolve(typeof window.jsQR === 'function');
        s.onerror = () => resolve(false);
        document.head.appendChild(s);
    });

    function imageDe(fichier) {
        return new Promise((resolve, reject) => {
            const url = URL.createObjectURL(fichier);
            const img = new Image();
            img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
            img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('image illisible')); };
            img.src = url;
        });
    }

    // Le QRCode d'une copie (XSQ1|slug|…), cherché sur l'image réduite puis, s'il échappe, sur la pleine taille.
    async function lireQR(img) {
        if (!(await chargerScript((window.BASE || '') + '/src/js/vendor/jsqr.js'))) return null;
        for (const cote of [1200, Math.max(img.naturalWidth, img.naturalHeight)]) {
            const k = Math.min(1, cote / Math.max(img.naturalWidth, img.naturalHeight));
            const c = document.createElement('canvas');
            c.width = Math.round(img.naturalWidth * k);
            c.height = Math.round(img.naturalHeight * k);
            const ctx = c.getContext('2d', { willReadFrequently: true });
            ctx.drawImage(img, 0, 0, c.width, c.height);
            const lu = jsQR(ctx.getImageData(0, 0, c.width, c.height).data, c.width, c.height);
            const charge = lu && lu.data && window.QRCharge ? QRCharge.lire(lu.data) : null;
            if (charge) return charge;
        }
        return null;
    }

    function reduire(img) {
        const k = Math.min(1, COTE_MAX / Math.max(img.naturalWidth, img.naturalHeight));
        const c = document.createElement('canvas');
        c.width = Math.round(img.naturalWidth * k);
        c.height = Math.round(img.naturalHeight * k);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        return new Promise((resolve) => c.toBlob((b) => resolve(b), 'image/jpeg', 0.85));
    }

    function message(texte, erreur = false) {
        const m = $('cp-message');
        m.textContent = texte || '';
        m.className = 'cp-message' + (erreur ? ' erreur' : '');
        m.hidden = !texte;
    }

    const libelleParcours = (slug) => { const p = parcours.find((x) => x.slug === slug); return p ? (p.label || p.slug) : slug; };

    /* ── La copie en cours : ses pages, dans l'ordre ─────────────────────── */

    const sansPage = () => !brouillon || !brouillon.pages.length;

    async function garderBrouillon() {
        if (!brouillon) return;
        if (brouillon.pages.length) await ecrireElement(brouillon);
        else { await retirerElement(brouillon.id); brouillon = null; }
    }

    async function ajouterPages(liste) {
        if (!brouillon) brouillon = { id: uuid(), etat: 'brouillon', pages: [], ajouteLe: new Date().toISOString() };
        let ajoutees = 0, viaQR = 0;
        for (const f of liste) {
            const pdf = f.type === 'application/pdf' || /\.pdf$/i.test(f.name);
            let blob = f, slug = null, qr = false, nom = f.name || 'page';
            try {
                if (!pdf) {
                    const img = await imageDe(f);
                    const charge = await lireQR(img);
                    if (charge && charge.slug) { slug = charge.slug; qr = true; viaQR++; }
                    blob = await reduire(img);
                    nom = nom.replace(/\.[^.]+$/, '') + '.jpg';
                }
            } catch (e) {
                message(`${f.name} : ${e.message}`, true);
                continue;
            }
            brouillon.pages.push({ idPiece: uuid(), nom, blob, slug, qr });
            ajoutees++;
        }
        await garderBrouillon();
        afficherCopie();
        if (ajoutees === 1) message(viaQR ? 'Page ajoutée, QRCode lu.' : 'Page ajoutée.');
        else if (ajoutees > 1) message(`${ajoutees} pages ajoutées${viaQR ? `, dont ${viaQR} avec un QRCode lu` : ''}.`);
    }

    async function deplacerPage(i, sens) {
        const j = i + sens;
        if (sansPage() || j < 0 || j >= brouillon.pages.length) return;
        [brouillon.pages[i], brouillon.pages[j]] = [brouillon.pages[j], brouillon.pages[i]];
        await garderBrouillon();
        afficherCopie();
    }

    async function retirerPage(i) {
        if (sansPage()) return;
        brouillon.pages.splice(i, 1);
        await garderBrouillon();
        afficherCopie();
    }

    // La copie en file : rangée par le premier QRCode lu sur ses pages, sinon par le parcours choisi.
    async function envoyerCopie() {
        if (sansPage()) return;
        const lue = brouillon.pages.find((p) => p.qr && p.slug);
        const slug = lue ? lue.slug : $('cp-parcours').value;
        if (!slug) return message('Aucune page n\'a de QRCode lisible : choisissez le parcours, puis envoyez.', true);
        const salle = salleDeLaCopie(slug);
        if (salle === false) return message('Le parcours de cette copie n\'est suivi par aucune salle de ce téléphone.', true);
        const n = brouillon.pages.length;
        await ecrireElement(Object.assign(brouillon, { slug, qr: !!lue, salle, nom: brouillon.pages[0].nom, ajouteLe: new Date().toISOString(), etat: 'file', message: null }));
        brouillon = null;
        afficherCopie();
        message(`Copie en file (${n} page${n > 1 ? 's' : ''}). La suivante : photographiez sa première page.`);
        await afficher();
        envoyer();
    }

    function afficherCopie() {
        urlsVignettes.forEach((u) => URL.revokeObjectURL(u));
        urlsVignettes = [];
        const pages = brouillon ? brouillon.pages : [];
        const zone = $('cp-pages');
        zone.innerHTML = '';
        pages.forEach((p, i) => {
            const v = document.createElement('div');
            v.className = 'cp-vignette';
            if (/\.pdf$/i.test(p.nom)) {
                const b = document.createElement('span');
                b.className = 'cp-pdf';
                b.textContent = 'PDF';
                v.appendChild(b);
            } else {
                const img = document.createElement('img');
                const u = URL.createObjectURL(p.blob);
                urlsVignettes.push(u);
                img.src = u;
                img.alt = 'page ' + (i + 1);
                v.appendChild(img);
            }
            const numero = document.createElement('span');
            numero.className = 'cp-numero';
            numero.textContent = 'p' + (i + 1) + (p.qr ? ' · QR' : '');
            numero.title = p.qr ? 'QRCode lu sur cette page' : 'Pas de QRCode lu sur cette page';
            v.appendChild(numero);
            const bouton = (classe, texte, titre, fn, inactif) => {
                const b = document.createElement('button');
                b.type = 'button';
                b.className = classe;
                b.textContent = texte;
                b.title = titre;
                b.disabled = !!inactif;
                b.addEventListener('click', fn);
                v.appendChild(b);
            };
            bouton('cp-avant', '←', 'Avancer cette page', () => deplacerPage(i, -1), i === 0);
            bouton('cp-apres', '→', 'Reculer cette page', () => deplacerPage(i, 1), i === pages.length - 1);
            bouton('cp-retirer', '×', 'Retirer cette page', () => retirerPage(i));
            zone.appendChild(v);
        });
        $('cp-copie').hidden = !pages.length;
        $('cp-envoyer').textContent = `📤 Envoyer cette copie (${pages.length} page${pages.length > 1 ? 's' : ''})`;
        $('cp-photographier').textContent = pages.length ? '📷 Photographier la page suivante' : '📷 Photographier la première page';
    }

    /* ── Envoyer ─────────────────────────────────────────────────────────── */

    /** La salle d'une copie : null (formateur connecté), { api, idSalle }, ou false (aucune salle ne suit ce parcours). */
    function salleDeLaCopie(slug) {
        if (!agent) return null;
        if ((agent.slugs || []).includes(slug)) return { api: agent.api, idSalle: agent.salle };
        const autre = SessionAgent.sallePourSlug(agent.api, slug);
        return autre ? { api: agent.api, idSalle: autre.idSalle } : false;
    }

    /** Pose l'agent de la salle d'une copie le temps de son envoi ; rend de quoi revenir à celui de la page. */
    function avecSalle(e) {
        if (!agent || !e.salle) return () => {};
        const avant = window.XEDU_AGENT;
        if (!SessionAgent.activer(e.salle.api, e.salle.idSalle)) {
            window.XEDU_AGENT = avant;
            throw Object.assign(new Error('ce téléphone ne suit plus la salle de cette copie'), { status: 403 });
        }
        return () => { window.XEDU_AGENT = avant; };
    }

    async function appelJson(methode, route, corps) {
        return provider._fetch(methode, route, { corps, formateur: true });
    }

    async function envoyerMorceau(idPiece, n, blob) {
        const headers = Object.assign(provider._entetes(null), { 'Content-Type': 'application/octet-stream' });
        const r = await fetch(provider._adresse(`copies/pieces/${encodeURIComponent(idPiece)}/morceaux/${n}`), {
            method: 'POST', credentials: agent ? 'omit' : 'same-origin', cache: 'no-store', headers, body: blob,
        });
        const j = await r.json().catch(() => null);
        if (!r.ok || !j || !j.ok) throw Object.assign(new Error((j && j.message) || 'HTTP ' + r.status), { status: r.status, code: j && j.code });
        return j;
    }

    async function envoyerUn(e) {
        const revenir = avecSalle(e);
        try { await envoyerDansSaSalle(e); } finally { revenir(); }
    }

    // Une copie en file d'avant le 09/12/2026 (une photo seule) : sa seule page, de même identifiant que l'envoi.
    const pagesDe = (e) => e.pages || [{ idPiece: e.id, nom: e.nom, blob: e.blob, sha256: e.sha256 }];

    async function envoyerDansSaSalle(e) {
        const pages = pagesDe(e);
        if (pages.some((p) => !p.sha256)) {
            for (const p of pages) if (!p.sha256) p.sha256 = await sha256(p.blob);
            delete e.blob;
            delete e.sha256;
            await ecrireElement(Object.assign(e, { pages }));
        }
        // Toutes les pages annoncées ensemble, dans l'ordre : un dépôt, que le bureau traite d'un seul tenant.
        const d = await appelJson('POST', 'copies/deposer', { slug: e.slug, idDepot: e.id,
            pieces: pages.map((p) => ({ idPiece: p.idPiece, nom: p.nom, taille: p.blob.size, sha256: p.sha256 })) });
        const etats = new Map((d.pieces || [d.piece]).map((x) => [x.idPiece, x]));
        for (const p of pages) {
            const et = etats.get(p.idPiece);
            if (!et || et.complet) continue;
            const recus = new Set(et.recus || []);
            for (let n = 0; n < et.morceaux; n++) {
                if (recus.has(n)) continue;
                await envoyerMorceau(p.idPiece, n, p.blob.slice(n * TAILLE_MORCEAU, (n + 1) * TAILLE_MORCEAU));
            }
        }
        // Envoyée : les photos quittent le téléphone, la ligne reste pour suivre son état.
        await ecrireElement({ id: e.id, slug: e.slug, nom: e.nom, pages: pages.map((p) => ({ idPiece: p.idPiece, nom: p.nom })), qr: e.qr,
            salle: e.salle || null, ajouteLe: e.ajouteLe, etat: 'envoyee', message: null });
    }

    async function envoyer() {
        if (envoiEnCours) return;
        envoiEnCours = true;
        clearTimeout(minuterie);
        let reessayer = false;
        try {
            for (const e of (await lireFile()).filter((x) => x.etat === 'file')) {
                try {
                    await envoyerUn(e);
                    essais = 0;
                } catch (err) {
                    // Un refus du serveur (parcours d'un autre formateur, pièce refusée) ne se répare pas en réessayant.
                    if (err.status && err.status >= 400 && err.status < 500 && err.status !== 401 && err.status !== 408 && err.status !== 429) {
                        await ecrireElement(Object.assign(e, { etat: 'erreur', message: err.message }));
                    } else {
                        reessayer = true;
                        if (err.status === 401) { aConnecter(); return; }
                        break;
                    }
                } finally {
                    await afficher();
                }
            }
        } finally {
            envoiEnCours = false;
            if (reessayer) {
                const delai = DELAIS[Math.min(essais++, DELAIS.length - 1)];
                $('cp-reseau').textContent = `⏳ réseau : nouvel essai dans ${Math.round(delai / 1000)} s`;
                minuterie = setTimeout(envoyer, delai);
            } else {
                $('cp-reseau').textContent = '';
            }
        }
    }

    /* ── Suivre ──────────────────────────────────────────────────────────── */

    async function rafraichirReleves() {
        try {
            const r = await appelJson('GET', 'copies/mes-depots');
            releves = new Map((r.depots || []).map((d) => [d.idDepot, d.releveLe]));
            await afficher();
        } catch (_) { /* hors ligne : on garde l'état connu */ }
    }

    async function afficher() {
        const elements = (await lireFile()).filter((x) => x.etat !== 'brouillon').sort((a, b) => (b.ajouteLe || '').localeCompare(a.ajouteLe || ''));
        // Les envois relevés depuis plus d'un jour quittent la liste.
        const hier = Date.now() - 86400000;
        for (const e of elements) {
            const rel = releves.get(e.id);
            if (e.etat === 'envoyee' && rel && Date.parse(rel) < hier) await retirerElement(e.id);
        }
        const liste = $('cp-liste');
        liste.innerHTML = '';
        elements.forEach((e) => {
            const rel = releves.get(e.id);
            const [classe, texte] = e.etat === 'file' ? ['file', '⏳ en file']
                : e.etat === 'erreur' ? ['erreur', '⚠️ refusée']
                : rel ? ['relevee', '✅ relevée au bureau'] : ['envoyee', '📤 envoyée'];
            const li = document.createElement('li');
            const gauche = document.createElement('span');
            const n = pagesDe(e).length;
            gauche.textContent = `📄 ${n} page${n > 1 ? 's' : ''} — ${libelleParcours(e.slug)}${e.qr ? ' (QRCode)' : ''}${e.message ? ' : ' + e.message : ''}`;
            const droite = document.createElement('span');
            droite.className = 'cp-etat ' + classe;
            droite.textContent = texte;
            li.append(gauche, droite);
            if (e.etat === 'erreur') {
                li.style.cursor = 'pointer';
                li.title = 'Toucher pour retirer';
                li.addEventListener('click', async () => { await retirerElement(e.id); afficher(); });
            }
            liste.appendChild(li);
        });
        $('cp-suivi').hidden = elements.length === 0;
    }

    /* ── Amorçage ────────────────────────────────────────────────────────── */

    function indisponible(texte) {
        $('cp-indisponible-texte').textContent = texte;
        $('cp-indisponible').hidden = false;
        $('cp-prendre').hidden = true;
    }

    function aConnecter() {
        if (agent) { window.location.replace('appli.html'); return; }
        const ici = window.location.pathname + window.location.search;
        window.location.replace((window.BASE || '') + '/src/html/teacher-login.html?retour=' + encodeURIComponent(ici));
    }

    // Les explications de la page : sous un « i », ouvertes et refermées d'un toucher (09/12/2026, demande de
    // l'utilisateur : l'information reste, sans encombrer la page).
    function brancherIndications() {
        document.querySelectorAll('.cp-info').forEach((b) => {
            const texte = document.getElementById(b.getAttribute('aria-controls'));
            if (!texte) return;
            b.addEventListener('click', () => {
                const ouvrir = texte.hidden;
                texte.hidden = !ouvrir;
                b.setAttribute('aria-expanded', String(ouvrir));
            });
        });
    }

    async function init() {
        brancherIndications();
        try { await storage.init(); } catch (_) { /* repli ci-dessous */ }
        provider = window._storageProvider;
        if (window._storageBackend !== 'xedu' || !provider || typeof provider._fetch !== 'function') {
            return indisponible('Les copies papier au téléphone n\'existent qu\'en mode Web, sur un serveur XEdu.');
        }
        // Le téléphone d'une salle (ou l'appli installée) n'entre jamais par GitHub : sans salle, retour à l'accueil.
        if (window.SessionAgent && !new URLSearchParams(window.location.search).get('salle') && SessionAgent.telephoneDeSalle()) {
            return window.location.replace('appli.html');
        }
        if (window.SessionAgent && new URLSearchParams(window.location.search).get('salle')) {
            agent = SessionAgent.activerDepuisAdresse();
            if (!agent) return window.location.replace('appli.html');
            if (!SessionAgent.aLeGeste(agent, 'copies')) return indisponible('Ce téléphone n\'a pas le geste « Copies papier » dans cette salle.');
            $('cp-formateur').textContent = `📱 ${agent.nom} · ${agent.nomSalle || ''}`;
            // Les liens de la page gardent la salle : « Correction en salle » si l'agent en a le geste, et toujours
            // « ↩ Salles », le retour direct à l'accueil des salles (sans repasser par la correction en salle).
            const lien = document.querySelector('.cp-titre a');
            if (lien) {
                const atelier = SessionAgent.aLeGeste(agent, 'atelier') || SessionAgent.aLeGeste(agent, 'question');
                const liens = document.createElement('span');
                liens.style.display = 'flex';
                liens.style.gap = '0.8rem';
                lien.replaceWith(liens);
                if (atelier) {
                    lien.href = SessionAgent.adressePage('suiviAtelier.html', agent.api, agent.salle);
                    liens.appendChild(lien);
                }
                const salles = document.createElement('a');
                salles.href = 'appli.html';
                salles.textContent = '↩ Salles';
                liens.appendChild(salles);
            }
        } else {
            let moi = null;
            try { moi = await provider.authMoi(); } catch (_) { moi = null; }
            if (!moi || !moi.connecte) return aConnecter();
            if (moi.statut !== 'approuve') return indisponible('Compte en attente : un administrateur du serveur XEdu doit l\'approuver.');
            $('cp-formateur').textContent = '👤 ' + moi.login;
        }

        const donnees = await staticJson.get('/parcours/cours.json');
        parcours = window.Parcours ? Parcours.trierParcours(Parcours.parcoursEnLigne((donnees && donnees.parcours) || [])) : ((donnees && donnees.parcours) || []);
        const select = $('cp-parcours');
        select.innerHTML = '<option value="">— choisir un parcours —</option>' + parcours.map((p) => `<option></option>`).join('');
        parcours.forEach((p, i) => { const o = select.options[i + 1]; o.value = p.slug; o.textContent = p.label || p.slug; });
        try { const dernier = localStorage.getItem(CLE_PARCOURS); if (dernier && parcours.some((p) => p.slug === dernier)) select.value = dernier; } catch (_) { /* stockage refusé */ }
        select.addEventListener('change', () => { try { localStorage.setItem(CLE_PARCOURS, select.value); } catch (_) { /* idem */ } });

        const champ = $('cp-fichiers');
        $('cp-photographier').addEventListener('click', () => { champ.setAttribute('capture', 'environment'); champ.click(); });
        $('cp-choisir').addEventListener('click', () => { champ.removeAttribute('capture'); champ.click(); });
        champ.addEventListener('change', () => { const f = [...champ.files]; champ.value = ''; if (f.length) ajouterPages(f); });
        $('cp-envoyer').addEventListener('click', envoyerCopie);
        window.addEventListener('online', () => { essais = 0; envoyer(); });

        // La copie en cours, reprise telle qu'elle a été laissée (une page photographiée n'est jamais perdue).
        brouillon = (await lireFile()).find((x) => x.etat === 'brouillon') || null;
        afficherCopie();
        $('cp-prendre').hidden = false;
        await afficher();
        envoyer();
        rafraichirReleves();
        setInterval(rafraichirReleves, 30000);
    }

    return { init, _sha256: sha256 };
})();

window.CopiesPapier = CopiesPapier;
