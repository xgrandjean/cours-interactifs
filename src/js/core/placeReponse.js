// ============================================================================
// PLACE POUR RÉPONDRE — la hauteur des zones de réponse sur papier (1/12/2026)
// ============================================================================
// Une seule règle pour les deux impressions qui laissent écrire à la main :
//   - la feuille de consignes du formateur (teacherConsignePrint.js, mode Consigne) ;
//   - le chapitre imprimé par l'apprenant ou le formateur (chapter/chapterImpression.js),
//     à blanc ou pour les questions restées sans réponse.
// Avant, chacune avait la sienne, fixe : 8 lignes pour une question ouverte d'un côté, 5 de
// l'autre. La place se choisit maintenant au moment d'imprimer — réduite, normale, large —
// pour toute la feuille ; XPro ne publie aucune longueur attendue par question.
//
// Le choix est gardé dans le navigateur (commodité seulement : sans stockage, « normale »).
// ============================================================================
(function () {
    'use strict';

    // Lignes d'écriture par type de question. « choix » : QCM, vrai/faux, sélection — on coche
    // au-dessus, une ligne suffit pour une remarque.
    const NIVEAUX = {
        reduite: { libelle: 'Réduite', ouverte: 4, courte: 1, choix: 0 },
        normale: { libelle: 'Normale', ouverte: 8, courte: 2, choix: 1 },
        large:   { libelle: 'Large',   ouverte: 14, courte: 3, choix: 1 },
    };
    const DEFAUT = 'normale';
    const CLE = 'impression_place_reponse';

    /** Le niveau retenu la dernière fois, ou « normale ». */
    function niveauMemorise() {
        try {
            const v = localStorage.getItem(CLE);
            return NIVEAUX[v] ? v : DEFAUT;
        } catch (e) {
            return DEFAUT;
        }
    }

    function memoriser(niveau) {
        if (!NIVEAUX[niveau]) return;
        try { localStorage.setItem(CLE, niveau); } catch (e) { /* stockage refusé : sans gravité */ }
    }

    /**
     * Nombre de lignes d'écriture.
     * @param {string} niveau  'reduite' | 'normale' | 'large'
     * @param {string} type    type de question (ouverte, courte…) ; tout autre type compte pour « choix »
     */
    function lignes(niveau, type) {
        const n = NIVEAUX[niveau] || NIVEAUX[DEFAUT];
        if (type === 'ouverte') return n.ouverte;
        if (type === 'courte') return n.courte;
        return n.choix;
    }

    /** Le sélecteur à poser dans une boîte d'impression. */
    function selecteurHtml(id) {
        const actuel = niveauMemorise();
        const options = Object.entries(NIVEAUX).map(([cle, n]) =>
            `<option value="${cle}"${cle === actuel ? ' selected' : ''}>${n.libelle} — ${n.ouverte} lignes pour une réponse rédigée</option>`
        ).join('');
        return `<select id="${id}" style="width:100%; padding:0.4rem;">${options}</select>`;
    }

    /** Lit le sélecteur, mémorise le choix et le renvoie. */
    function lire(id) {
        const v = document.getElementById(id)?.value;
        const niveau = NIVEAUX[v] ? v : DEFAUT;
        memoriser(niveau);
        return niveau;
    }

    window.PlaceReponse = { NIVEAUX, DEFAUT, lignes, niveauMemorise, selecteurHtml, lire };
})();
