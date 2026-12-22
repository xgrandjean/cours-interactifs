// versionsChapitres.js — une copie commencée vit avec SA version du chapitre (lot 3, 04/12/2026)
//
// « Ce qui est fait est fait » (décision de l'utilisateur du 04/12/2026, étude docs/etude-images-questions.md § 5
// de XPro) : à la publication, XPro écrit le CONTENU de chaque chapitre (questions, blocs de cours, items affichés,
// compteurs, points) sous `chapitre:<empreinte>`, une fois, jamais modifié ; cours.json nomme la version publiée de
// chaque chapitre (`version`). Une copie note cette empreinte à son premier enregistrement (`versionChapitre`,
// progressManager.js) et lit ensuite toujours SA version : en cours, rendue, en reprise, corrigée. Seule une
// réinitialisation, ou le geste admin de XPro « Relire la version publiée », la fait repartir de la version publiée.
//
// Le contenu est figé ; les réglages (chapter_config : dates, mode, période, Non suivi, sortie de page…) et le titre
// restent ceux du chapitre publié : ils ne sont pas dans la version.
//
// Une empreinte désigne un contenu qui ne change jamais : une version est gardée dans le navigateur (IndexedDB
// `coursInteractifs-versions`) et lue une seule fois dans la base. La plupart des copies ont la version publiée :
// rien à charger.
//
// Lecture SYNCHRONE (questionsDuChapitre, partout) : `configDeLaCopie` ne trouve une version que si elle a été
// chargée avant — chaque page qui montre une copie appelle d'abord `precharger` ou `pourLaCopie`. Une version
// introuvable (base injoignable) n'est jamais remplacée en silence par la version publiée quand on écrit : la page du
// chapitre bloque alors les écritures (chapitre.js).
//
// COPIE côté XPro : src/vuesOnglets/vuesOngletsParcours/versionsChapitres.js (CHAMPS_CONTENU, substituer).

(function () {
    'use strict';

    const PREFIXE = 'chapitre:';
    const EMPREINTE = /^[0-9a-f]{32}$/;
    const CHAMPS_CONTENU = ['questions', 'courses', 'items', 'questionCount', 'courseCount', 'courseValidationCount', 'maxPoints'];

    const estEmpreinte = (e) => typeof e === 'string' && EMPREINTE.test(e);

    // La mémoire du navigateur : une table par empreinte.
    const memoireNavigateur = (function () {
        const NOM = 'coursInteractifs-versions', TABLE = 'versions';
        let ouverture = null;
        function ouvrir() {
            if (ouverture) return ouverture;
            ouverture = new Promise((resolve) => {
                try {
                    if (typeof indexedDB === 'undefined' || !indexedDB) return resolve(null);
                    const req = indexedDB.open(NOM, 1);
                    req.onupgradeneeded = () => { try { req.result.createObjectStore(TABLE); } catch (_) { /* déjà là */ } };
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
            lire: (e) => operation('readonly', s => s.get(e)),
            ecrire: (e, v) => operation('readwrite', s => s.put(v, e)),
        };
    })();

    /** Une valeur lue (objet ou JSON) est-elle un contenu de version ? Rend le contenu, sinon null. */
    function contenuValide(valeur) {
        let v = valeur;
        if (typeof v === 'string') { try { v = JSON.parse(v); } catch (_) { return null; } }
        if (!v || typeof v !== 'object' || !Array.isArray(v.questions)) return null;
        return v;
    }

    async function fournisseur() {
        if (!window._parcoursProvider && window.storage && typeof window.storage.init === 'function') {
            try { await window.storage.init(); } catch (_) { /* base injoignable */ }
        }
        return window._parcoursProvider || null;
    }

    const memoire = new Map();    // empreinte → contenu, pour la lecture synchrone
    const enCours = new Map();    // empreinte → Promise, une lecture pour tous les demandeurs

    /** Le contenu de cette version s'il a déjà été chargé, sinon null (lecture synchrone). */
    function enMemoire(e) {
        return memoire.get(e) || null;
    }

    /** Le contenu de cette version : la mémoire, celle du navigateur, sinon la base (une fois). null si introuvable. */
    function charger(e) {
        if (!estEmpreinte(e)) return Promise.resolve(null);
        if (memoire.has(e)) return Promise.resolve(memoire.get(e));
        if (enCours.has(e)) return enCours.get(e);
        const promesse = (async () => {
            let contenu = contenuValide(await memoireNavigateur.lire(e));
            if (!contenu) {
                const base = await fournisseur();
                if (!base) return null;
                try { contenu = contenuValide(await base.get(PREFIXE + e)); } catch (err) {
                    console.warn('[VersionsChapitres] version ' + e + ' illisible :', err && err.message);
                    return null;
                }
                if (contenu) memoireNavigateur.ecrire(e, contenu);
            }
            if (contenu) memoire.set(e, contenu);
            return contenu;
        })();
        enCours.set(e, promesse);
        promesse.then(() => enCours.delete(e), () => enCours.delete(e));   // introuvable : redemandée la prochaine fois
        return promesse;
    }

    /** Le chapitre tel que la copie le voit : réglages et titre du chapitre publié, contenu de SA version. Pur. */
    function substituer(chapitrePublie, contenu) {
        if (!chapitrePublie || !contenu || typeof contenu !== 'object') return chapitrePublie;
        const resultat = { ...chapitrePublie };
        for (const champ of CHAMPS_CONTENU) {
            if (contenu[champ] !== undefined) resultat[champ] = contenu[champ];
            else delete resultat[champ];
        }
        return resultat;
    }

    /** L'empreinte de la version à lire pour cette copie, si elle n'est pas la version publiée ; sinon null. */
    function versionAMontrer(chapitrePublie, entree) {
        const e = entree && entree.versionChapitre;
        if (!estEmpreinte(e)) return null;
        if (chapitrePublie && chapitrePublie.version === e) return null;
        return e;
    }

    const signalees = new Set();

    /**
     * SYNCHRONE : le chapitre de cette copie. Sa version si elle a été chargée ; le chapitre publié si la copie
     * a la version publiée (ou n'en a pas noté) ; le chapitre publié aussi, avec un avertissement, si sa version
     * n'a pas été chargée — la page qui écrit l'a vérifié avant (pourLaCopie).
     */
    function configDeLaCopie(chapitrePublie, entree) {
        const e = versionAMontrer(chapitrePublie, entree);
        if (!e) return chapitrePublie;
        const contenu = enMemoire(e);
        if (contenu) return substituer(chapitrePublie, contenu);
        if (!signalees.has(e)) {
            signalees.add(e);
            console.warn('[VersionsChapitres] version ' + e + ' de la copie non chargée : la version publiée est montrée.');
        }
        return chapitrePublie;
    }

    /** Charge la version de cette copie, puis rend { config, introuvable } (introuvable : base injoignable…). */
    async function pourLaCopie(chapitrePublie, entree) {
        const e = versionAMontrer(chapitrePublie, entree);
        if (!e) return { config: chapitrePublie, introuvable: false };
        const contenu = await charger(e);
        return contenu ? { config: substituer(chapitrePublie, contenu), introuvable: false }
                       : { config: chapitrePublie, introuvable: true };
    }

    /**
     * Charge, avant une lecture synchrone, les versions d'un ensemble de copies. `paires` : [chapitrePublie, entree]…
     * (une entrée = le chapitre de la copie, progress.chapters[id]). Rend les empreintes introuvables.
     */
    async function precharger(paires) {
        const aCharger = new Set();
        for (const [chapitrePublie, entree] of paires || []) {
            const e = versionAMontrer(chapitrePublie, entree);
            if (e && !memoire.has(e)) aCharger.add(e);
        }
        const introuvables = [];
        await Promise.all([...aCharger].map(async e => { if (!await charger(e)) introuvables.push(e); }));
        return introuvables;
    }

    /** Les versions de toutes les copies d'une progression, pour les chapitres d'un parcours publié. */
    function pairesDeLaProgression(chapitresPublies, progression) {
        const parId = new Map((chapitresPublies || []).map(c => [String(c.id), c]));
        const paires = [];
        for (const [id, entree] of Object.entries((progression && progression.chapters) || {})) {
            const chap = parId.get(String(id));
            if (chap) paires.push([chap, entree]);
        }
        return paires;
    }

    const VersionsChapitres = {
        PREFIXE, CHAMPS_CONTENU, estEmpreinte, enMemoire, charger, substituer, versionAMontrer,
        configDeLaCopie, pourLaCopie, precharger, pairesDeLaProgression,
    };
    window.VersionsChapitres = VersionsChapitres;
})();
