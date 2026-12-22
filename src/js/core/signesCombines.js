/**
 * LES VECTEURS ET AUTRES SIGNES COMBINÉS, À L'ÉCRAN (08/12/2026).
 *
 * Un vecteur s'écrit F⃗ : la lettre puis une flèche COMBINANTE (U+20D7, ou toute marque de U+0300-036F et U+20D0-20FF).
 * Segoe UI, la police du site et de XPro sous Windows, n'a pas cette flèche : Chromium montre un carré à sa place
 * (énoncé de physique, 08/12/2026). Seule Segoe UI Symbol la pose sur la lettre — Cambria Math la met à côté (comparé
 * sous Windows, même constat que la fiche papier, core/feuillesConsigne.js). On entoure donc chaque signe combiné — la
 * lettre, ses marques, l'indice qui suit (F⃗ₑ) — d'un `span.signe-combine` dans cette police. Le texte est d'abord
 * recomposé (NFC) : un « é » décomposé redevient celui de la police du texte.
 *
 * `surveiller(document)` le fait sur la page, puis sur tout ce qui s'y affiche ensuite (questions, corrections, grilles) ;
 * `envelopper(racine)` le fait une fois. Jamais dans un champ de saisie, une liste de choix, un script ni un SVG : leur
 * texte n'est pas du HTML affiché. Chargé par les pages du site et, dans XPro, par menuCommunListes.js.
 */
(function (racineGlobale) {
    'use strict';

    const MARQUES = /[̀-ͯ⃐-⃿]/;
    // Un caractère, ses marques combinantes, puis les indices (₀-ₜ) qui le suivent : F⃗ₑ reste un seul morceau.
    const SIGNE = /(\S[̀-ͯ⃐-⃿]+[₀-ₜ]*)/;
    const CLASSE = 'signe-combine';
    const EXCLUS = 'script, style, textarea, select, option, title, svg, code, pre, [contenteditable], .' + CLASSE;
    // Segoe UI Symbol sous Windows ; DejaVu Sans sous Linux (Linux Mint des postes élèves, 08/12/2026 : sans
    // empattements comme le texte du site) ; STIX sur Mac ; puis les autres.
    const POLICES = "'Segoe UI Symbol', 'DejaVu Sans', 'STIX Two Math', 'DejaVu Serif', 'Cambria Math', serif";

    /** Découpe un texte en morceaux : les pairs sont du texte, les impairs des signes combinés. null : rien à faire. */
    function decouper(texte) {
        if (!MARQUES.test(texte)) return null;
        const morceaux = String(texte).normalize('NFC').split(SIGNE);
        return morceaux;
    }

    function exclu(noeud) {
        const parent = noeud.parentElement;
        return !parent || !!parent.closest(EXCLUS);
    }

    function remplacer(doc, noeud) {
        const morceaux = decouper(noeud.nodeValue);
        if (!morceaux) return;
        if (morceaux.length < 2) {
            if (morceaux[0] !== noeud.nodeValue) noeud.nodeValue = morceaux[0];
            return;
        }
        const fragment = doc.createDocumentFragment();
        morceaux.forEach((texte, i) => {
            if (!texte) return;
            if (i % 2) {
                const span = doc.createElement('span');
                span.className = CLASSE;
                span.textContent = texte;
                fragment.appendChild(span);
            } else fragment.appendChild(doc.createTextNode(texte));
        });
        noeud.replaceWith(fragment);
    }

    /** Entoure les signes combinés des textes sous `racine` (un élément, ou un nœud texte). */
    function envelopper(racine) {
        if (!racine) return;
        const doc = racine.ownerDocument || racine;
        if (racine.nodeType === 3) {
            if (MARQUES.test(racine.nodeValue) && !exclu(racine)) remplacer(doc, racine);
            return;
        }
        if (racine.nodeType !== 1 && racine.nodeType !== 9 && racine.nodeType !== 11) return;
        // Rien à chercher : le cas courant, sans parcourir l'arbre.
        if (!MARQUES.test(racine.textContent || '')) return;
        const fenetre = doc.defaultView;
        const Filtre = (fenetre && fenetre.NodeFilter) || (typeof NodeFilter !== 'undefined' ? NodeFilter : { SHOW_TEXT: 4 });
        const parcours = doc.createTreeWalker(racine, Filtre.SHOW_TEXT);
        const noeuds = [];
        for (let n = parcours.nextNode(); n; n = parcours.nextNode()) {
            if (MARQUES.test(n.nodeValue) && !exclu(n)) noeuds.push(n);
        }
        noeuds.forEach((n) => remplacer(doc, n));
    }

    function poserStyle(doc) {
        if (doc.getElementById('style-signes-combines')) return;
        const style = doc.createElement('style');
        style.id = 'style-signes-combines';
        style.textContent = '.' + CLASSE + ' { font-family: ' + POLICES + '; }';
        (doc.head || doc.documentElement).appendChild(style);
    }

    /** Sur la page et sur tout ce qui s'y ajoute ensuite. Une seule fois par document. */
    function surveiller(doc) {
        doc = doc || (typeof document !== 'undefined' ? document : null);
        if (!doc || doc.__signesCombinesSurveilles) return;
        doc.__signesCombinesSurveilles = true;
        const demarrer = () => {
            poserStyle(doc);
            envelopper(doc.body);
            const fenetre = doc.defaultView;
            const Observateur = fenetre && fenetre.MutationObserver;
            if (!Observateur || !doc.body) return;
            new Observateur((mutations) => {
                for (const m of mutations) {
                    if (m.type === 'characterData') { envelopper(m.target); continue; }
                    m.addedNodes.forEach((n) => { if (n.isConnected) envelopper(n); });
                }
            }).observe(doc.body, { childList: true, subtree: true, characterData: true });
        };
        if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', demarrer, { once: true });
        else demarrer();
    }

    const api = { envelopper, surveiller, decouper, CLASSE, POLICES };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    if (racineGlobale) {
        racineGlobale.SignesCombines = api;
        // Une page qui charge le module est couverte d'office (site, ou fenêtre de XPro par require).
        if (racineGlobale.document) surveiller(racineGlobale.document);
    }
})(typeof window !== 'undefined' ? window : null);
