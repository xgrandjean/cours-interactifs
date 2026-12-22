// imagesQuestions.js — les images des questions, résolues par leur empreinte (lot 2, 04/12/2026)
//
// Depuis le lot 2 des images des questions (étude docs/etude-images-questions.md de XPro), cours.json ne porte
// plus d'image en base64 : une question ou un bloc de cours publie <img data-image="<empreinte>" data-rang="N">,
// sans src, et chaque image est UNE clé du magasin des parcours, `image:<empreinte>` → { type, donnees, … },
// écrite par XPro avant cours.json.
//
// Ce module est le SEUL résolveur : toute <img data-image> qui entre dans une page reçoit sa source.
//  - Une empreinte désigne un contenu qui ne change jamais : l'image est gardée dans le navigateur (IndexedDB
//    `coursInteractifs-images`) et n'est jamais revérifiée. Chaque navigateur la télécharge une fois ; une
//    republication ne la fait pas retélécharger.
//  - Sinon elle est lue dans la base des cours (window._parcoursProvider), une seule fois même si dix balises
//    la demandent ensemble.
//  - Une image introuvable (base injoignable, image absente) laisse un cadre vide avec sa légende : jamais une
//    page cassée. Elle sera redemandée à la page suivante.
//
// L'image à montrer est celle de data-image ; le lot 3 (copie rendue : l'image figée à son rang) passera par
// ImagesQuestions.choisir, qu'une page peut remplacer.
//
// API : ImagesQuestions.resoudre(racine), ImagesQuestions.toutesChargees(racine) (avant une impression),
// ImagesQuestions.charger(empreinte) → data URI ou null, ImagesQuestions.dataUri(valeur).

(function () {
    'use strict';

    const PREFIXE = 'image:';
    const EMPREINTE = /^[0-9a-f]{32}$/;
    const TYPE = /^image\/(png|jpe?g|webp|gif)$/;
    const BASE64 = /^[A-Za-z0-9+/=]+$/;

    // La mémoire du navigateur : une table par empreinte (le contenu ne dépend d'aucune base).
    const memoire = (function () {
        const NOM = 'coursInteractifs-images', TABLE = 'images';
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

    /** Le data URI d'une valeur `image:<empreinte>` de la base (objet ou JSON), ou null si elle n'en est pas une. */
    function dataUri(valeur) {
        let v = valeur;
        if (typeof v === 'string') { try { v = JSON.parse(v); } catch (_) { return null; } }
        if (!v || typeof v !== 'object' || typeof v.type !== 'string' || typeof v.donnees !== 'string') return null;
        if (!TYPE.test(v.type) || !BASE64.test(v.donnees)) return null;
        return 'data:' + v.type + ';base64,' + v.donnees;
    }

    async function fournisseur() {
        if (!window._parcoursProvider && window.storage && typeof window.storage.init === 'function') {
            try { await window.storage.init(); } catch (_) { /* base injoignable : cadre vide */ }
        }
        return window._parcoursProvider || null;
    }

    const enCours = new Map();   // empreinte → Promise<data URI | null>, une lecture pour toutes les balises

    /** Le data URI de l'image de cette empreinte : la mémoire du navigateur, sinon la base (une fois). */
    function charger(e) {
        if (!EMPREINTE.test(String(e || ''))) return Promise.resolve(null);
        if (enCours.has(e)) return enCours.get(e);
        const promesse = (async () => {
            const garde = await memoire.lire(e);
            if (typeof garde === 'string' && garde.startsWith('data:image/')) return garde;
            const base = await fournisseur();
            if (!base) return null;
            let valeur = null;
            try { valeur = await base.get(PREFIXE + e); } catch (err) {
                console.warn('[ImagesQuestions] image ' + e + ' illisible :', err && err.message);
            }
            const uri = dataUri(valeur);
            if (uri) memoire.ecrire(e, uri);
            return uri;
        })();
        enCours.set(e, promesse);
        // Introuvable : redemandée la prochaine fois (la base pouvait être injoignable).
        promesse.then(uri => { if (!uri) enCours.delete(e); }, () => enCours.delete(e));
        return promesse;
    }

    /** L'empreinte à montrer pour une balise (le lot 3 la remplacera pour une copie rendue). */
    function choisir(img) {
        return img.getAttribute('data-image');
    }

    function poserStyle() {
        if (document.getElementById('images-questions-style')) return;
        const style = document.createElement('style');
        style.id = 'images-questions-style';
        style.textContent = 'img[data-image].image-absente { display:block; min-width:8rem; min-height:4rem;'
            + ' border:1px dashed #cbd5e1; border-radius:8px; color:#64748b; font-size:.9em; padding:.5rem; }';
        (document.head || document.documentElement).appendChild(style);
    }

    const attentes = new WeakMap();   // balise → Promise de sa résolution

    function resoudreImage(img) {
        if (attentes.has(img)) return attentes.get(img);
        const promesse = (async () => {
            const e = ImagesQuestions.choisir(img);
            const uri = await charger(e);
            if (uri) {
                img.classList.remove('image-absente');
                if (img.getAttribute('src') !== uri) img.src = uri;
                if (!img.complete && typeof img.decode === 'function') { try { await img.decode(); } catch (_) { /* image abîmée */ } }
            } else {
                poserStyle();
                img.classList.add('image-absente');
                attentes.delete(img);   // retentée si la balise est réinsérée
            }
        })();
        attentes.set(img, promesse);
        return promesse;
    }

    function balisesDe(racine) {
        if (!racine) return [];
        const liste = [];
        if (racine.nodeType === 1 && racine.matches && racine.matches('img[data-image]')) liste.push(racine);
        if (racine.querySelectorAll) liste.push(...racine.querySelectorAll('img[data-image]'));
        return liste;
    }

    /** Donne leur source aux images de cette racine (document par défaut). */
    function resoudre(racine) {
        return Promise.all(balisesDe(racine || document).map(resoudreImage));
    }

    /** Attend que les images de cette racine soient résolues et décodées (une impression recopie la page). */
    function toutesChargees(racine) {
        return resoudre(racine || document);
    }

    const ImagesQuestions = { charger, resoudre, toutesChargees, choisir, dataUri, PREFIXE };
    window.ImagesQuestions = ImagesQuestions;

    // Toute balise qui entre dans la page est résolue : le chapitre, la pagination, les fenêtres de correction…
    function surveiller() {
        resoudre(document);
        if (typeof MutationObserver !== 'function') return;
        new MutationObserver((mutations) => {
            for (const m of mutations) {
                for (const n of m.addedNodes) if (n.nodeType === 1) balisesDe(n).forEach(resoudreImage);
                if (m.type === 'attributes' && m.target && m.target.matches && m.target.matches('img[data-image]')) {
                    attentes.delete(m.target);
                    resoudreImage(m.target);
                }
            }
        }).observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-image'] });
    }
    if (typeof document !== 'undefined') {
        if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', surveiller, { once: true });
        else surveiller();
    }
})();
