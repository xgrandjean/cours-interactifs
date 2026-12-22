// nettoyageBaseCours.js — le nettoyage des images et des versions de chapitre de la base des cours (lot 4, 04/12/2026)
//
// Étude docs/etude-images-questions.md § 6 de XPro. Une image publiée (`image:<empreinte>`) et une version de chapitre
// (`chapitre:<empreinte>`) vivent dans le magasin des parcours tant que quelqu'un les suit :
//   - cours.json, parcours archivés compris : la version publiée de chaque chapitre et les images qu'elle nomme ;
//   - une copie, rendue ou non (app_data, clés `…_progress`) : la version qu'elle a notée (`versionChapitre`), et
//     par elle les images que nomme cette version.
// Rien d'autre : tickets d'atelier et copies papier nomment des questions, pas des versions.
//
// UN INVENTAIRE, PAS DES COMPTEURS : ce sont les navigateurs des élèves qui écrivent les copies, une écriture perdue
// d'un compteur suffirait à supprimer une image encore suivie. On relit donc tout : ce que nomment cours.json et les
// copies, moins l'index `images.json` (sections `images` et `chapitres`), reste ce que plus personne ne suit.
//
// LE DÉLAI DE GARDE (30 jours, décision de l'utilisateur du 04/12/2026) : ce qui n'est plus suivi part seulement si
// sa sortie de la publication (`horsPublicationDepuis` de l'index) date d'au moins 30 jours — l'élève qui a ouvert un
// chapitre avant une republication et le reprend des semaines après. Une entrée non suivie sans date reçoit la date
// du jour : son délai commence. Les images des élèves supprimés en fin d'année ont quitté la publication depuis
// longtemps : elles partent aussitôt.
//
// PRUDENCE : une copie illisible arrête tout (jamais « aucune copie » par défaut) ; une version suivie dont le contenu
// ne se lit pas empêche de supprimer la moindre image (on ne sait plus lesquelles elle nomme) ; cours.json absent
// alors que l'index connaît des contenus : rien n'est fait. Une clé `image:` ou `chapitre:` que l'index ne connaît
// pas (publication interrompue) y entre, datée du jour.
//
// Utilisable dans le navigateur (window.NettoyageBaseCours : le tableau de bord, après la suppression d'apprenants)
// et sous Node (module.exports : XPro, « Gestion de la base de données », par sa copie de coursInteractifs). Les
// magasins sont les fournisseurs de stockage eux-mêmes : get, set, remove, keys, et lister s'ils l'ont.

(function (racine, fabrique) {
    'use strict';
    const module_ = fabrique();
    if (typeof module === 'object' && module.exports) module.exports = module_;
    if (racine) racine.NettoyageBaseCours = module_;
}(typeof window !== 'undefined' ? window : null, function () {
    'use strict';

    const DELAI_GARDE_JOURS = 30;
    const CLE_INDEX = 'images.json';
    const CLE_COURS = 'cours.json';
    const SUFFIXE_COPIE = '_progress';
    const SECTIONS = { images: 'image:', chapitres: 'chapitre:' };
    const EMPREINTE = /^[0-9a-f]{32}$/;
    const JOUR_MS = 24 * 3600 * 1000;

    function estEmpreinte(e) {
        return typeof e === 'string' && EMPREINTE.test(e);
    }

    /** Une valeur du magasin, chaîne JSON (même encodée deux fois) ou objet. */
    function lireJson(valeur) {
        let v = valeur;
        for (let i = 0; i < 3 && typeof v === 'string'; i++) {
            try { v = JSON.parse(v); } catch (_) { return null; }
        }
        return v && typeof v === 'object' ? v : null;
    }

    /* -------------------------------------------------------------------------------------------------------------- */
    // Ce qui est suivi

    function _ajouterImages(liste, acc) {
        for (const e of Array.isArray(liste) ? liste : []) if (estEmpreinte(e)) acc.add(e);
    }

    /** Les images nommées par un chapitre publié ou par le contenu d'une version (questions et blocs de cours). */
    function imagesDeContenu(contenu, acc = new Set()) {
        if (!contenu || typeof contenu !== 'object') return acc;
        for (const q of Array.isArray(contenu.questions) ? contenu.questions : []) _ajouterImages(q && q.images, acc);
        for (const c of Array.isArray(contenu.courses) ? contenu.courses : []) _ajouterImages(c && c.images, acc);
        return acc;
    }

    function _chapitres(cours) {
        const liste = [];
        for (const p of (cours && Array.isArray(cours.parcours)) ? cours.parcours : []) {
            for (const ch of (p && Array.isArray(p.chapitres)) ? p.chapitres : []) if (ch) liste.push(ch);
        }
        return liste;
    }

    /** Les versions publiées par cours.json, parcours archivés compris. */
    function versionsDeCoursJson(cours) {
        const acc = new Set();
        for (const ch of _chapitres(cours)) if (estEmpreinte(ch.version)) acc.add(ch.version);
        return acc;
    }

    /** Les images nommées par cours.json. */
    function imagesDeCoursJson(cours) {
        const acc = new Set();
        for (const ch of _chapitres(cours)) imagesDeContenu(ch, acc);
        return acc;
    }

    /** Les versions notées par des copies (progressions d'apprenants), tous chapitres. */
    function versionsDesCopies(copies) {
        const acc = new Set();
        for (const brut of Array.isArray(copies) ? copies : []) {
            const copie = lireJson(brut);
            const chapitres = copie && copie.chapters && typeof copie.chapters === 'object' ? copie.chapters : {};
            for (const ch of Object.values(chapitres)) if (ch && estEmpreinte(ch.versionChapitre)) acc.add(ch.versionChapitre);
        }
        return acc;
    }

    /**
     * Ce qui est suivi : { versions, images, versionsIllisibles }. `contenus` : { [version]: contenu } des versions
     * notées par des copies et absentes de cours.json (null = illisible). `versionsGardees` : les versions que plus
     * personne ne suit mais encore dans leur délai de garde — leurs images restent avec elles (l'élève qui a ouvert le
     * chapitre avant une republication les demandera avec le texte). Une version illisible rend la liste des images
     * incomplète : `versionsIllisibles` le dit, et le nettoyage ne supprime alors aucune image.
     */
    function imagesSuivies(cours, copies, contenus = {}, versionsGardees = []) {
        const publiees = versionsDeCoursJson(cours);
        const versions = new Set([...publiees, ...versionsDesCopies(copies)]);
        const images = imagesDeCoursJson(cours);
        const versionsIllisibles = [];
        for (const v of new Set([...versions, ...versionsGardees])) {
            if (publiees.has(v)) continue;
            const contenu = lireJson(contenus[v]);
            if (contenu) imagesDeContenu(contenu, images);
            else versionsIllisibles.push(v);
        }
        return { versions, images, versionsIllisibles };
    }

    /** Les versions à lire pour connaître leurs images : notées par des copies ou gardées, absentes de cours.json. */
    function versionsALire(cours, copies, versionsGardees = []) {
        const publiees = versionsDeCoursJson(cours);
        return [...new Set([...versionsDesCopies(copies), ...versionsGardees])].filter(v => !publiees.has(v));
    }

    /* -------------------------------------------------------------------------------------------------------------- */
    // L'index et l'inventaire

    function _section(source) {
        const section = {};
        for (const [e, entree] of Object.entries(source && typeof source === 'object' ? source : {})) {
            if (!estEmpreinte(e) || !entree || typeof entree !== 'object') continue;
            const propre = {};
            if (Number.isFinite(entree.octets)) propre.octets = entree.octets;
            if (typeof entree.publieeLe === 'string') propre.publieeLe = entree.publieeLe;
            if (typeof entree.horsPublicationDepuis === 'string') propre.horsPublicationDepuis = entree.horsPublicationDepuis;
            section[e] = propre;
        }
        return section;
    }

    /** L'index tolérant, même forme que imagesPubliees.lireIndex de XPro : absent ou mal formé → vide. */
    function lireIndex(valeur) {
        const objet = lireJson(valeur) || {};
        return { version: 1, images: _section(objet.images), chapitres: _section(objet.chapitres) };
    }

    /** La section et l'empreinte d'une clé `image:<e>` ou `chapitre:<e>`, sinon null. */
    function sectionDeCle(cle) {
        if (typeof cle !== 'string') return null;
        for (const [section, prefixe] of Object.entries(SECTIONS)) {
            if (cle.startsWith(prefixe) && estEmpreinte(cle.slice(prefixe.length))) return { section, empreinte: cle.slice(prefixe.length) };
        }
        return null;
    }

    /** Ce que l'index dit de la place prise : { images: { nombre, octets }, chapitres: { nombre, octets } }. */
    function capacite(index) {
        const idx = lireIndex(index);
        const r = {};
        for (const section of Object.keys(SECTIONS)) {
            const entrees = Object.values(idx[section]);
            r[section] = { nombre: entrees.length, octets: entrees.reduce((s, x) => s + (Number.isFinite(x.octets) ? x.octets : 0), 0) };
        }
        return r;
    }

    /**
     * L'inventaire, pur : pour chaque section de l'index, ce qui est suivi, ce qui est gardé dans le délai, ce qui est à
     * supprimer, et les entrées non suivies sans date (à dater du jour).
     * @param {object} p - { cours, index, copies, contenus, orphelines: [clés], maintenant: ISO, delaiJours }
     */
    function inventaire({ cours, index, copies, contenus = {}, orphelines = [], maintenant = new Date().toISOString(), delaiJours = DELAI_GARDE_JOURS } = {}) {
        const idx = lireIndex(index);
        const ajoutees = { images: [], chapitres: [] };
        for (const cle of Array.isArray(orphelines) ? orphelines : []) {
            const s = sectionDeCle(cle);
            if (s && !idx[s.section][s.empreinte]) { idx[s.section][s.empreinte] = {}; ajoutees[s.section].push(s.empreinte); }
        }
        const limite = Date.parse(maintenant) - delaiJours * JOUR_MS;
        const r = { maintenant, delaiJours, copies: Array.isArray(copies) ? copies.length : 0 };

        // Une section de l'index : suivi, gardé dans le délai, à supprimer ; une entrée non datée est datée du jour.
        const classer = (section, suivies, bloquee) => {
            const bilan = { total: 0, octets: 0, suivies: 0, dansLeDelai: [], aSupprimer: [], octetsASupprimer: 0, aDater: [], ajoutees: ajoutees[section], bloquee };
            for (const [e, entree] of Object.entries(idx[section])) {
                const octets = Number.isFinite(entree.octets) ? entree.octets : 0;
                bilan.total++;
                bilan.octets += octets;
                if (suivies.has(e)) { bilan.suivies++; continue; }
                const sortie = Date.parse(entree.horsPublicationDepuis || '');
                if (!Number.isFinite(sortie)) { bilan.aDater.push(e); bilan.dansLeDelai.push(e); continue; }
                if (bloquee || sortie > limite) { bilan.dansLeDelai.push(e); continue; }
                bilan.aSupprimer.push(e);
                bilan.octetsASupprimer += octets;
            }
            return bilan;
        };

        // Les versions d'abord : celles qu'on garde (suivies ou dans leur délai) disent quelles images restent.
        const versionsSuiviesSeules = new Set([...versionsDeCoursJson(cours), ...versionsDesCopies(copies)]);
        r.chapitres = classer('chapitres', versionsSuiviesSeules, false);
        const suivi = imagesSuivies(cours, copies, contenus, r.chapitres.dansLeDelai);
        r.versionsIllisibles = suivi.versionsIllisibles;
        r.images = classer('images', suivi.images, suivi.versionsIllisibles.length > 0);
        return r;
    }

    /** L'index après le nettoyage : les entrées supprimées retirées, les clés inconnues ajoutées, les non datées datées. */
    function indexApresNettoyage(index, inv, supprimees = { images: [], chapitres: [] }) {
        const idx = lireIndex(index);
        for (const section of Object.keys(SECTIONS)) {
            for (const e of (inv[section] && inv[section].ajoutees) || []) if (!idx[section][e]) idx[section][e] = {};
            for (const e of (inv[section] && inv[section].aDater) || []) {
                if (idx[section][e] && !idx[section][e].horsPublicationDepuis) idx[section][e].horsPublicationDepuis = inv.maintenant;
            }
            for (const e of supprimees[section] || []) delete idx[section][e];
        }
        return idx;
    }

    /* -------------------------------------------------------------------------------------------------------------- */
    // L'exécution sur les magasins

    function _lignes(resultat) {
        if (!resultat) return null;
        if (resultat instanceof Map) return [...resultat.entries()].map(([key, value]) => ({ key, value }));
        return Array.isArray(resultat) ? resultat : null;
    }

    /**
     * Toutes les copies du magasin app_data. Les CLÉS font foi (keys) : une base qui répondrait à tort « aucune ligne »
     * à `lister` ne ferait pas croire à un magasin sans copie. `lister` ne sert qu'à lire les valeurs par pages, parcours
     * par parcours ; ce qu'il n'a pas rendu est lu clé par clé. Lève une exception si les clés ne se lisent pas : jamais
     * « aucune copie » par défaut.
     */
    async function lireCopies(app) {
        const cles = await app.keys();
        if (!Array.isArray(cles)) throw new Error('les clés des copies ne se lisent pas');
        const voulues = cles.filter(c => typeof c === 'string' && c.endsWith(SUFFIXE_COPIE));
        const valeurs = new Map();
        if (typeof app.lister === 'function') {
            const prefixes = new Set(voulues.map(c => c.slice(0, c.indexOf(':') + 1)).filter(p => p.length > 1));
            for (const prefixe of prefixes) {
                let lignes = null;
                try { lignes = _lignes(await app.lister(prefixe, { suffixe: SUFFIXE_COPIE, valeurs: true })); } catch (_) { lignes = null; }
                for (const l of lignes || []) if (l && typeof l.key === 'string' && l.key.endsWith(SUFFIXE_COPIE)) valeurs.set(l.key, l.value);
            }
        }
        for (const cle of voulues) if (!valeurs.has(cle)) valeurs.set(cle, await app.get(cle));
        return voulues.map(c => valeurs.get(c));
    }

    /**
     * L'aperçu (appliquer: false) ou le nettoyage (appliquer: true) d'une base des cours.
     * @param {{ app, parcours }} magasins - les fournisseurs de app_data et de parcours_data
     * @param {object} [options] - { appliquer, maintenant, delaiJours }
     * @returns l'inventaire, plus { applique, supprimees, echecs, capacite } après un nettoyage
     */
    async function nettoyer(magasins, options = {}) {
        const { app, parcours } = magasins || {};
        if (!app || !parcours) throw new Error('base des cours indisponible');
        const maintenant = options.maintenant || new Date().toISOString();
        const delaiJours = Number.isFinite(options.delaiJours) ? options.delaiJours : DELAI_GARDE_JOURS;

        const indexBrut = await parcours.get(CLE_INDEX);
        const cours = lireJson(await parcours.get(CLE_COURS));
        let orphelines = [];
        if (typeof parcours.keys === 'function') {
            try { orphelines = ((await parcours.keys()) || []).filter(c => sectionDeCle(c)); } catch (_) { orphelines = []; }
        }
        const connues = capacite(indexBrut);
        if (!cours && (connues.images.nombre || connues.chapitres.nombre || orphelines.length)) {
            throw new Error('cours.json ne se lit pas : rien n\'est nettoyé');
        }

        const copies = await lireCopies(app);
        // Les versions gardées (dans leur délai) ne demandent pas leur contenu pour être classées : un premier
        // inventaire les donne, puis on lit le contenu de toutes celles qui restent hors de cours.json.
        const premier = inventaire({ cours, index: indexBrut, copies, orphelines, maintenant, delaiJours });
        const contenus = {};
        for (const v of versionsALire(cours, copies, premier.chapitres.dansLeDelai)) {
            try { contenus[v] = await parcours.get(SECTIONS.chapitres + v); } catch (_) { contenus[v] = null; }
        }
        const inv = inventaire({ cours, index: indexBrut, copies, contenus, orphelines, maintenant, delaiJours });
        if (!options.appliquer) return Object.assign(inv, { applique: false, capacite: connues });

        const supprimees = { images: [], chapitres: [] };
        const echecs = [];
        for (const section of ['chapitres', 'images']) {
            for (const e of inv[section].aSupprimer) {
                try {
                    await parcours.remove(SECTIONS[section] + e);
                    supprimees[section].push(e);
                } catch (err) {
                    echecs.push(SECTIONS[section] + e + ' : ' + ((err && err.message) || err));
                }
            }
        }
        const apres = indexApresNettoyage(indexBrut, inv, supprimees);
        if (JSON.stringify(apres) !== JSON.stringify(lireIndex(indexBrut))) await parcours.set(CLE_INDEX, apres);
        return Object.assign(inv, { applique: true, supprimees, echecs, capacite: capacite(apres) });
    }

    /** Une taille lisible : « 1,2 Mo ». */
    function taille(octets) {
        const o = Number(octets) || 0;
        if (o < 1024) return o + ' o';
        if (o < 1024 * 1024) return (o / 1024).toFixed(0) + ' Ko';
        return (o / 1024 / 1024).toFixed(1).replace('.', ',') + ' Mo';
    }

    return {
        DELAI_GARDE_JOURS, CLE_INDEX, SECTIONS,
        estEmpreinte, lireJson, lireIndex, sectionDeCle, capacite,
        imagesDeContenu, versionsDeCoursJson, imagesDeCoursJson, versionsDesCopies, versionsALire, imagesSuivies,
        inventaire, indexApresNettoyage, lireCopies, nettoyer, taille,
    };
}));
