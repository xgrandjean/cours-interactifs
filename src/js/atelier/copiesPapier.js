// ============================================================================
// COPIES PAPIER — XEdu au téléphone, mode Web sur un serveur XEdu (lot 4, 29/11/2026)
// ============================================================================
// On photographie les copies papier ; chaque photo part au serveur XEdu RANGÉE PAR PARCOURS — le slug lu sur le
// QRCode imprimé de la copie (format XSQ1, qrCharge.js), sinon le parcours choisi — et le fichier XEdu qui a ce
// parcours la relève dans « Copies à corriger », où le bureau relit le QRCode pour viser l'apprenant et la question.
// La connexion est celle du formateur (GitHub, cookie du serveur), la même que pour « Correction en salle ».
//
// Hors ligne : les photos attendent dans une file IndexedDB et repartent d'elles-mêmes (15 s, 30 s, 1 min, 2 min,
// puis 5 min), par morceaux de 4 Mio contrôlés par SHA-256 (le socle du serveur, serveur/socle/pieces.php dans XSpro).
// Une photo est réduite à 2400 px de côté. Un PDF part tel quel, au parcours choisi (son QRCode est relu au bureau).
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

    /* ── Prendre les copies ──────────────────────────────────────────────── */

    async function ajouterFichiers(liste) {
        const choisi = $('cp-parcours').value;
        let ajoutees = 0, viaQR = 0;
        for (const f of liste) {
            const pdf = f.type === 'application/pdf' || /\.pdf$/i.test(f.name);
            let blob = f, slug = choisi, qr = false, nom = f.name || 'copie';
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
            if (!slug) { message(`${f.name} : pas de QRCode lisible — choisissez d'abord le parcours.`, true); continue; }
            await ecrireElement({ id: uuid(), slug, nom, blob, qr, ajouteLe: new Date().toISOString(), etat: 'file', message: null });
            ajoutees++;
        }
        if (ajoutees) message(`${ajoutees} copie(s) en file${viaQR ? `, dont ${viaQR} rangée(s) par leur QRCode` : ''}.`);
        await afficher();
        envoyer();
    }

    /* ── Envoyer ─────────────────────────────────────────────────────────── */

    async function appelJson(methode, route, corps) {
        return provider._fetch(methode, route, { corps, formateur: true });
    }

    async function envoyerMorceau(idPiece, n, blob) {
        const r = await fetch(provider._base() + `copies/pieces/${encodeURIComponent(idPiece)}/morceaux/${n}`, {
            method: 'POST', credentials: 'same-origin', cache: 'no-store',
            headers: { 'X-Xedu': '1', 'Content-Type': 'application/octet-stream' }, body: blob,
        });
        const j = await r.json().catch(() => null);
        if (!r.ok || !j || !j.ok) throw Object.assign(new Error((j && j.message) || 'HTTP ' + r.status), { status: r.status, code: j && j.code });
        return j;
    }

    async function envoyerUn(e) {
        const empreinte = e.sha256 || await sha256(e.blob);
        if (!e.sha256) { e.sha256 = empreinte; await ecrireElement(e); }
        const d = await appelJson('POST', 'copies/deposer', { slug: e.slug, piece: { idPiece: e.id, nom: e.nom, taille: e.blob.size, sha256: empreinte } });
        const recus = new Set(d.piece.recus || []);
        for (let n = 0; n < d.piece.morceaux && !d.piece.complet; n++) {
            if (recus.has(n)) continue;
            await envoyerMorceau(e.id, n, e.blob.slice(n * TAILLE_MORCEAU, (n + 1) * TAILLE_MORCEAU));
        }
        // Envoyée : la photo quitte le téléphone, la ligne reste pour suivre son état.
        await ecrireElement({ id: e.id, slug: e.slug, nom: e.nom, qr: e.qr, ajouteLe: e.ajouteLe, etat: 'envoyee', message: null });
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
        const elements = (await lireFile()).sort((a, b) => (b.ajouteLe || '').localeCompare(a.ajouteLe || ''));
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
            gauche.textContent = `${e.nom} — ${libelleParcours(e.slug)}${e.qr ? ' (QRCode)' : ''}${e.message ? ' : ' + e.message : ''}`;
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
        const ici = window.location.pathname + window.location.search;
        window.location.replace((window.BASE || '') + '/src/html/teacher-login.html?retour=' + encodeURIComponent(ici));
    }

    async function init() {
        try { await storage.init(); } catch (_) { /* repli ci-dessous */ }
        provider = window._storageProvider;
        if (window._storageBackend !== 'xedu' || !provider || typeof provider._fetch !== 'function') {
            return indisponible('Les copies papier au téléphone n\'existent qu\'en mode Web, sur un serveur XEdu.');
        }
        let moi = null;
        try { moi = await provider.authMoi(); } catch (_) { moi = null; }
        if (!moi || !moi.connecte) return aConnecter();
        if (moi.statut !== 'approuve') return indisponible('Compte en attente : un administrateur du serveur XEdu doit l\'approuver.');
        $('cp-formateur').textContent = '👤 ' + moi.login;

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
        champ.addEventListener('change', () => { const f = [...champ.files]; champ.value = ''; if (f.length) ajouterFichiers(f); });
        window.addEventListener('online', () => { essais = 0; envoyer(); });

        $('cp-prendre').hidden = false;
        await afficher();
        envoyer();
        rafraichirReleves();
        setInterval(rafraichirReleves, 30000);
    }

    return { init, _sha256: sha256 };
})();

window.CopiesPapier = CopiesPapier;
