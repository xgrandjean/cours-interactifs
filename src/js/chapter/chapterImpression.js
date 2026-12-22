// ============================================================================
// CHAPTER IMPRESSION - Imprimer le chapitre qu'on travaille
// ============================================================================
// Le bouton « 🖨️ Imprimer » de la page du chapitre ouvre une petite boîte à deux coches :
//
//   ☑ Les cours       décochée : les blocs de cours ne sont pas imprimés, seules les
//                     questions sortent ;
//   ☑ Mes réponses    décochée : les questions s'impriment À BLANC, avec la place pour
//                     répondre sur papier (cases vides, lignes d'écriture) et sans aucun
//                     retour ni correction.
//
// RENDU COMPLET. On n'imprime pas une version « texte » refaite à part : on recopie le
// chapitre TEL QU'IL EST AFFICHÉ (le HTML publié par XPro : titres, tableaux, code, images
// en data:, réponses en aperçu formaté…), dans un document qui charge les MÊMES feuilles de
// style que la page, plus quelques règles d'impression. Ce qui est masqué à l'écran
// (indication non ouverte, retour non affiché) reste masqué sur le papier.
//
// LES CHAMPS DEVIENNENT DU PAPIER. Une copie de nœud ne porte pas ce que l'apprenant a
// saisi (la valeur d'un champ est une propriété, pas un attribut), et un champ de
// formulaire s'imprime mal (zone de texte coupée, liste déroulante fermée). Chaque champ
// est donc remplacé, d'après le champ VIVANT de la page :
//   - bouton radio, case à cocher → une case dessinée, cochée ou non ;
//   - liste déroulante (question « sélection ») → la liste de ses propositions en cases,
//     le choix de l'apprenant coché : sur papier, une liste fermée ne dit rien ;
//   - réponse courte, texte long → le texte saisi, en entier ; à blanc, des lignes ;
//   - texte long en « Aperçu formaté » (core/reponseFormatee.js) → le RENDU (titres,
//     tableaux, listes, code), refait depuis la saisie par ReponseFormatee.rendre ; jamais le
//     Markdown source, qui sortait avant le rendu et en doublon (mémoire de terminale, 30/11/2026).
//
// TYPOGRAPHIE PAPIER. Le HTML des cours et des énoncés est du Markdown rendu par XPro, sans
// style : la remise à zéro du site (* { margin:0; padding:0 }) laisse les listes sans retrait,
// le code sans fond, les titres collés au texte. Le document imprimé leur donne une mise en
// page de document (TYPO_DOCUMENT), la même pour les cours, les énoncés et les réponses
// formatées, en corps resserré pour l'A4.
//
// CE QUI N'EST PAS IMPRIMÉ : boutons (Vérifier, J'ai lu, Rendre…), indications (une
// indication peut coûter : l'imprimer reviendrait à l'ouvrir sans le dire), badges de
// correction, QRCodes, barre de pagination, saisie des codes de l'Atelier.
//
// DANS QUELS MODES. Côté apprenant, seulement en Découverte, Atelier AR et Consigne. En
// Examen, Blind, Millionnaire et Entraînement, le formateur a pu masquer les énoncés
// (🤖 Anti-IA, qui remasque tout avant une impression), paginer, tirer l'ordre au sort,
// compter les sorties de page : un PDF du chapitre défairait tout cela, le bouton n'y est
// pas. En vue formateur (copie d'un apprenant ouverte depuis le tableau de bord), le
// bouton est offert dans tous les modes : rien n'y est masqué, et la copie imprimée est
// celle de l'apprenant.
//
// Rien n'est écrit : imprimer ne touche ni la progression ni le suivi.
//
// IMPRESSION PAR IFRAME, comme la feuille de consignes (teacherConsignePrint.js) : pas de
// bloqueur de popup, même chemin dans le navigateur et sous XPro, et « Enregistrer au
// format PDF » de la fenêtre d'impression pour qui veut garder le chapitre.
// ============================================================================

const ChapterImpression = (() => {

    /** Modes où l'apprenant peut imprimer (cf. en-tête). */
    const MODES_IMPRIMABLES = ['normal', 'atelier', 'consigne'];

    const ID_BOUTON = 'btn-imprimer-chapitre';
    const ID_BOITE = 'chapitre-impression-modale';
    const ID_CADRE = 'chapitre-impression-cadre';

    // ------------------------------------------------------------------------
    // DÉCISION
    // ------------------------------------------------------------------------

    function estVueFormateur() {
        return !!(window.Parcours && Parcours.estVueFormateur && Parcours.estVueFormateur());
    }

    /** Le mode effectif, lu dans le contexte figé (getExamContext), jamais dans la config. */
    function mode() {
        const c = window.currentExamContext;
        if (!c) return 'normal';
        if (c.isEntrainementMode) return 'entrainement';
        if (c.isExamMode) return 'exam';
        if (c.isBlindMode) return 'blind';
        if (c.isMillionnaireMode) return 'millionnaire';
        if (c.isAtelierMode) return 'atelier';
        if (c.isConsigneMode) return 'consigne';
        return 'normal';
    }

    function estDisponible() {
        if (estVueFormateur()) return true;
        if (window.ChapterSession?.entrainement) return false;
        return MODES_IMPRIMABLES.includes(mode());
    }

    // ------------------------------------------------------------------------
    // BOUTON
    // ------------------------------------------------------------------------

    /**
     * Pose le bouton, une seule fois. À appeler en fin d'initChapterPage, quand le contexte
     * du chapitre (mode figé) est connu.
     */
    function init() {
        if (document.getElementById(ID_BOUTON)) return;
        if (!estDisponible()) return;
        if (!document.querySelector('.chapter-content')) return;

        const bouton = document.createElement('button');
        bouton.id = ID_BOUTON;
        bouton.type = 'button';
        bouton.className = 'btn btn-secondary';
        bouton.textContent = '🖨️ Imprimer';
        bouton.title = estVueFormateur()
            ? 'Imprimer la copie de l\'apprenant, avec ou sans les cours'
            : 'Imprimer le chapitre, avec ou sans les cours, avec ou sans tes réponses';
        bouton.addEventListener('click', ouvrir);

        // La barre de navigation est masquée en simulation (simulation.js) : le bouton va
        // alors au bout de la ligne de l'apprenant, pour rester accessible au formateur.
        const nav = document.querySelector('.chapter-nav');
        if (nav && nav.style.display !== 'none') {
            nav.prepend(bouton);
        } else {
            const ligne = document.querySelector('.student-details');
            if (!ligne) return;
            ligne.appendChild(bouton);
        }
    }

    // ------------------------------------------------------------------------
    // BOÎTE DE CHOIX
    // ------------------------------------------------------------------------

    function ouvrir() {
        fermer();
        const page = document.querySelector('.chapter-content');
        if (!page) return;

        const aDesCours = !!page.querySelector('.course-content');
        const aDesQuestions = !!page.querySelector('.question-section');
        const formateur = estVueFormateur();
        const libelleReponses = formateur ? 'Les réponses de l\'apprenant' : 'Mes réponses';

        const boite = document.createElement('div');
        boite.className = 'modal-overlay';
        boite.id = ID_BOITE;
        boite.innerHTML = `
            <div class="modal-content" style="max-width:480px;" role="dialog" aria-labelledby="imp-titre">
                <div class="modal-header">
                    <h3 id="imp-titre">🖨️ Imprimer le chapitre</h3>
                </div>
                <div class="modal-body">
                    <label class="imp-choix">
                        <input type="checkbox" id="imp-cours" ${aDesCours ? 'checked' : 'disabled'}>
                        <span><strong>Les cours</strong><br>
                            <small>${aDesCours
                                ? 'Décochée : seules les questions sont imprimées.'
                                : 'Ce chapitre n\'a pas de cours.'}</small></span>
                    </label>
                    <label class="imp-choix">
                        <input type="checkbox" id="imp-reponses" ${aDesQuestions ? 'checked' : 'disabled'}>
                        <span><strong>${libelleReponses}</strong><br>
                            <small>${aDesQuestions
                                ? 'Décochée : les questions s\'impriment à blanc, avec la place pour répondre sur papier.'
                                : 'Ce chapitre n\'a pas de question.'}</small></span>
                    </label>
                    ${window.PlaceReponse && aDesQuestions ? `
                    <label class="imp-place">
                        <span><strong>Place pour répondre</strong><br>
                            <small>Questions à blanc ou restées sans réponse.</small></span>
                        ${PlaceReponse.selecteurHtml('imp-place')}
                    </label>` : ''}
                    <p class="imp-note">Dans la fenêtre d'impression, « Enregistrer au format PDF » garde le chapitre dans un fichier.</p>
                    <div class="imp-boutons">
                        <button type="button" class="btn btn-secondary" id="imp-annuler">Annuler</button>
                        <button type="button" class="btn btn-primary" id="imp-go">🖨️ Imprimer</button>
                    </div>
                </div>
            </div>`;
        document.body.appendChild(boite);
        poserStyleBoite();

        boite.addEventListener('click', (e) => { if (e.target === boite) fermer(); });
        boite.querySelector('#imp-annuler').addEventListener('click', fermer);
        boite.querySelector('#imp-go').addEventListener('click', () => {
            const avecCours = boite.querySelector('#imp-cours').checked;
            const avecReponses = boite.querySelector('#imp-reponses').checked;
            const place = window.PlaceReponse && boite.querySelector('#imp-place') ? PlaceReponse.lire('imp-place') : null;
            fermer();
            imprimer({ avecCours, avecReponses, place });
        });
        document.addEventListener('keydown', echap, true);
        boite.querySelector('#imp-go').focus();
    }

    function echap(e) {
        if (e.key === 'Escape') fermer();
    }

    function fermer() {
        document.getElementById(ID_BOITE)?.remove();
        document.removeEventListener('keydown', echap, true);
    }

    /** Le style de la boîte, posé une fois : les feuilles du site n'ont rien pour elle. */
    function poserStyleBoite() {
        if (document.getElementById('chapitre-impression-style')) return;
        const style = document.createElement('style');
        style.id = 'chapitre-impression-style';
        style.textContent = `
            #${ID_BOITE} .imp-choix { display:flex; gap:.6rem; align-items:flex-start; margin:0 0 .9rem; cursor:pointer; text-align:left; }
            #${ID_BOITE} .imp-choix input { margin-top:.3rem; width:1.05rem; height:1.05rem; flex:0 0 auto; }
            #${ID_BOITE} .imp-choix small { color:#666; }
            #${ID_BOITE} .imp-place { display:block; margin:0 0 .9rem; text-align:left; }
            #${ID_BOITE} .imp-place select { margin-top:.35rem; }
            #${ID_BOITE} .imp-place small { color:#666; }
            #${ID_BOITE} .imp-note { font-size:.85rem; color:#666; margin:.2rem 0 1rem; text-align:left; }
            #${ID_BOITE} .imp-boutons { display:flex; gap:.75rem; justify-content:flex-end; }
            #${ID_BOITE} .imp-boutons .btn { width:auto; padding:.5rem 1.1rem; }
            @media print { #${ID_BOITE} { display:none !important; } }`;
        document.head.appendChild(style);
    }

    // ------------------------------------------------------------------------
    // CONSTRUCTION DU DOCUMENT
    // ------------------------------------------------------------------------

    /**
     * Recopie la page du chapitre, champs remplacés par leur version papier.
     * @returns {HTMLElement|null} la copie, ou null s'il ne reste rien à imprimer
     */
    function construireContenu({ avecCours, avecReponses, place }) {
        const source = document.querySelector('.chapter-content');
        if (!source) return null;
        const copie = source.cloneNode(true);
        copie.classList.remove('questions-en-attente', 'mode-pagine');
        copie.removeAttribute('id');

        // 1. Les champs, D'ABORD : la copie et la page ont alors exactement la même
        //    structure, et le n-ième champ de l'une est le n-ième de l'autre.
        const vivants = source.querySelectorAll('input, textarea, select');
        const copies = copie.querySelectorAll('input, textarea, select');
        copies.forEach((champ, i) => remplacerChamp(champ, vivants[i], avecReponses, place));

        // 2. Ce qui n'a rien à faire sur le papier.
        retirer(copie, [
            'script', 'button', 'iframe',
            '.question-actions', '.global-validation', '.pagination-barre', '.stats-container',
            '.hint-container', '[data-hint-btn]', '.correction-badge',
            // L'aperçu d'écran part : la réponse formatée est refaite depuis la saisie (remplacerChamp).
            '.reponse-formatee-barre', '.reponse-formatee-apercu', '.qr-badge', '.qr-modale', '.qr-nom',
            '.atelier-saisie', '.modal-overlay', '#submission-confirmation-msg',
            '.bandeau-nouvelle-tentative', '.saisie-nombre-aide', '.anti-ia-fenetre', '.cours-repli'
        ].join(','));

        if (!avecCours) retirer(copie, '.course-content');
        // Un cours réduit à l'écran s'imprime en entier (chapterCoursReduits.js).
        copie.querySelectorAll('.cours-reduit').forEach(s => s.classList.remove('cours-reduit'));
        if (!avecReponses) {
            // À blanc : ni retour, ni correction, ni échange de l'Atelier.
            retirer(copie, '.feedback, .question-feedback, .atelier-bloc');
            copie.querySelectorAll('.question-section.completed').forEach(s => s.classList.remove('completed'));
        }

        // 3. Rien d'actif ni de révélateur dans le document imprimé : gestionnaires en ligne,
        //    bonnes réponses portées par les sections.
        copie.querySelectorAll('*').forEach(el => {
            [...el.attributes].forEach(attr => {
                if (/^on/i.test(attr.name) || attr.name === 'data-correct-answers') el.removeAttribute(attr.name);
            });
        });

        const reste = copie.querySelector('.course-content, .question-section');
        return reste ? copie : null;
    }

    function retirer(racine, selecteur) {
        racine.querySelectorAll(selecteur).forEach(el => el.remove());
    }

    /**
     * Remplace un champ de la copie par sa version papier, d'après le champ vivant.
     * @param {HTMLElement} champ   le champ dans la copie
     * @param {HTMLElement} vivant  le même champ dans la page (porte la saisie)
     */
    function remplacerChamp(champ, vivant, avecReponses, place) {
        const tag = champ.tagName.toLowerCase();
        const type = (champ.getAttribute('type') || 'text').toLowerCase();

        if (tag === 'input' && (type === 'radio' || type === 'checkbox')) {
            const coche = avecReponses && !!vivant?.checked;
            champ.replaceWith(caseDessinee(type === 'radio', coche));
            return;
        }

        if (tag === 'select') {
            champ.replaceWith(listePropositions(vivant || champ, avecReponses));
            return;
        }

        if (tag === 'textarea' || (tag === 'input' && !['hidden', 'button', 'submit', 'reset', 'file', 'image'].includes(type))) {
            const valeur = avecReponses ? String(vivant?.value ?? '') : '';
            const long = tag === 'textarea';
            if (long && valeur.trim() && estAfficheeFormatee(vivant)) {
                champ.replaceWith(reponseFormatee(valeur));
                return;
            }
            if (valeur.trim()) {
                const div = document.createElement('div');
                div.className = 'imp-reponse' + (long ? ' imp-texte-long' : '');
                div.textContent = valeur;
                champ.replaceWith(div);
            } else {
                // À la main, on écrit plus gros qu'au clavier : la place vient du choix fait à
                // l'impression (core/placeReponse.js, la même règle que la feuille de consignes).
                const type = long ? 'ouverte' : 'courte';
                const rangs = window.PlaceReponse
                    ? Math.max(1, PlaceReponse.lignes(place || PlaceReponse.DEFAUT, type))
                    : (long ? 8 : 2);
                champ.replaceWith(lignesVides(rangs));
            }
            return;
        }

        champ.remove();
    }

    /**
     * La réponse est-elle affichée en « Aperçu formaté » (core/reponseFormatee.js) ? La coche
     * marque la section ; le champ, masqué, garde la source brute.
     */
    function estAfficheeFormatee(vivant) {
        return !!vivant?.closest?.('.question-section')?.classList.contains('reponse-formatee-active');
    }

    /**
     * Une réponse formatée, sur papier : le RENDU (titres, tableaux, listes, code), refait à
     * partir de la saisie par le même chemin que l'aperçu — Markdown, puis liste blanche — et
     * jamais le Markdown source, illisible imprimé (« ## 6.1 », « | :---: | »).
     */
    function reponseFormatee(source) {
        const div = document.createElement('div');
        div.className = 'imp-reponse imp-formatee';
        try {
            div.innerHTML = window.ReponseFormatee.rendre(source);
        } catch (e) {
            div.classList.add('imp-texte-long');
            div.textContent = source;
        }
        return div;
    }

    function caseDessinee(ronde, cochee) {
        const span = document.createElement('span');
        span.className = 'imp-case' + (ronde ? ' imp-ronde' : '') + (cochee ? ' imp-cochee' : '');
        span.setAttribute('aria-hidden', 'true');
        return span;
    }

    /** Une liste déroulante, sur papier : ses propositions en cases, le choix coché. */
    function listePropositions(select, avecReponses) {
        const liste = document.createElement('div');
        liste.className = 'imp-propositions';
        [...select.options].forEach(option => {
            if (option.value === '') return;   // « -- Choisissez une réponse -- »
            const ligne = document.createElement('div');
            ligne.className = 'imp-proposition';
            ligne.appendChild(caseDessinee(!select.multiple, avecReponses && option.selected));
            ligne.appendChild(document.createTextNode(option.textContent));
            liste.appendChild(ligne);
        });
        return liste;
    }

    function lignesVides(nombre) {
        const zone = document.createElement('div');
        zone.className = 'imp-lignes';
        for (let i = 0; i < nombre; i++) {
            const ligne = document.createElement('span');
            ligne.className = 'imp-ligne';
            zone.appendChild(ligne);
        }
        return zone;
    }

    /** L'en-tête : chapitre, parcours, apprenant, date, ce qui est imprimé. */
    async function entete({ avecCours, avecReponses }) {
        const titre = document.getElementById('chapter-title')?.textContent?.trim() || document.title || 'Chapitre';
        let parcours = '';
        try {
            const slug = window.currentParcoursSlug || (window.Parcours ? Parcours.slug : null);
            if (slug && typeof window.getParcours === 'function') parcours = (await window.getParcours(slug))?.label || '';
        } catch (e) { /* l'en-tête se passe du nom du parcours */ }

        const nom = document.querySelector('.student-name')?.textContent?.trim() || '';
        const classe = document.querySelector('.student-class')?.textContent?.trim() || '';
        const date = new Date().toLocaleDateString('fr-FR');

        const contexte = window.currentExamContext || {};
        const etat = contexte.isCorrected ? 'Correction publiée'
            : (contexte.isSubmitted ? 'Copie rendue' : '');

        const contenu = [
            avecCours ? 'cours' : null,
            'questions',
            avecReponses ? (estVueFormateur() ? 'avec les réponses de l\'apprenant' : 'avec mes réponses') : 'à compléter'
        ].filter(Boolean).join(' · ').replace('cours · questions', 'cours et questions');

        const identite = [
            nom ? `<span><strong>Nom :</strong> ${echapper(nom)}</span>` : `<span><strong>Nom :</strong> <span class="imp-a-remplir"></span></span>`,
            classe ? `<span><strong>Classe :</strong> ${echapper(classe)}</span>` : '',
            `<span><strong>Imprimé le</strong> ${echapper(date)}</span>`,
            etat && avecReponses ? `<span>${echapper(etat)}</span>` : ''
        ].filter(Boolean).join('');

        return `
            <div class="imp-entete">
                ${parcours ? `<div class="imp-parcours">${echapper(parcours)}</div>` : ''}
                <h1>${echapper(titre)}</h1>
                <div class="imp-identite">${identite}</div>
                <div class="imp-contenu">${echapper(contenu.charAt(0).toUpperCase() + contenu.slice(1))}</div>
            </div>`;
    }

    /** Les feuilles de style de la page, en adresses absolues : le document imprimé les recharge. */
    function feuillesDeStyle() {
        return [...document.querySelectorAll('link[rel="stylesheet"]')]
            .map(lien => lien.href)
            .filter(Boolean)
            .map(href => `<link rel="stylesheet" href="${echapper(href)}">`)
            .join('\n');
    }

    /**
     * Ce que le Markdown rendu devient sur papier : cours (.content-box), énoncés
     * (.question-text) et réponses formatées (.imp-formatee). Spécificité d'une classe et
     * d'une balise, sans !important : un style en ligne venu de XPro l'emporte toujours.
     */
    const BLOCS = ['.content-box', '.question-text', '.imp-formatee'];
    const dans = (sel) => BLOCS.map(b => sel.split(',').map(s => `${b} ${s.trim()}`).join(', ')).join(', ');
    const TYPO_DOCUMENT = `
        ${dans('h1, h2, h3, h4, h5, h6')} { color: #2c3e50; line-height: 1.3; margin: 1.1em 0 .45em;
                                            break-after: avoid; page-break-after: avoid; }
        ${dans('h1')} { font-size: 1.45rem; }
        ${dans('h2')} { font-size: 1.25rem; border-bottom: 1px solid #d5dde5; padding-bottom: .15em; }
        ${dans('h3')} { font-size: 1.1rem; }
        ${dans('h4, h5, h6')} { font-size: 1rem; }
        ${dans('p')} { margin: 0 0 .6em; line-height: 1.5; }
        ${dans('ul, ol')} { margin: .3em 0 .7em; padding-left: 1.6em; }
        ${dans('ul')} { list-style: disc outside; }
        ${dans('ol')} { list-style: decimal outside; }
        ${dans('ul ul, ol ul')} { list-style-type: circle; margin: .15em 0; }
        ${dans('li')} { margin: .15em 0; line-height: 1.45; }
        ${dans('li > p')} { margin: 0; }
        ${dans('pre')} { background: #f4f6f8; border: 1px solid #dfe5eb; border-radius: 4px;
                          padding: 2mm 3mm; margin: .4em 0 .8em; font-size: .85rem; line-height: 1.4;
                          white-space: pre-wrap; overflow-wrap: anywhere; overflow: visible;
                          break-inside: avoid; page-break-inside: avoid; }
        ${dans('code')} { font-family: Consolas, "Courier New", monospace; font-size: .9em; }
        ${dans(':not(pre) > code')} { background: #f0f3f6; border-radius: 3px; padding: 0 .25em; }
        ${dans('pre code')} { background: none; padding: 0; font-size: 1em; }
        ${dans('table')} { border-collapse: collapse; margin: .5em 0 .9em; font-size: .9rem; width: auto; max-width: 100%; }
        ${dans('th, td')} { border: 1px solid #c9d2db; padding: 1mm 2.2mm; vertical-align: top; }
        ${dans('th')} { background: #eef2f6; font-weight: 700; }
        ${dans('blockquote')} { margin: .5em 0; padding: .2em 0 .2em .9em; border-left: 3px solid #c9d2db; color: #555; }
        ${dans('hr')} { border: none; border-top: 1px solid #d5dde5; margin: 1em 0; }
        ${dans('img')} { display: block; margin: .5em auto; height: auto; }
        ${dans('> :first-child')} { margin-top: 0; }
        ${dans('> :last-child')} { margin-bottom: 0; }
        ${dans('strong, b')} { font-weight: 700; }`;

    const STYLE_IMPRESSION = `
        /* Corps resserré : 16 px à l'interligne 1,8 de l'écran, c'est deux fois plus de pages. */
        html { font-size: 14px; }
        html, body { background: #fff !important; }
        body { margin: 0; padding: 0; color: #222; line-height: 1.5; }
        * { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
        .imp-page { max-width: 190mm; margin: 0 auto; padding: 6mm 4mm; }

        .imp-entete { border-bottom: 2px solid #2c3e50; padding-bottom: 3mm; margin-bottom: 6mm; }
        .imp-entete h1 { font-size: 1.6rem; color: #2c3e50; margin: 0 0 2mm; line-height: 1.25; }
        .imp-parcours { font-size: .9rem; color: #666; text-transform: uppercase; letter-spacing: .04em; margin-bottom: 1mm; }
        .imp-identite { display: flex; flex-wrap: wrap; gap: 2mm 8mm; font-size: .95rem; }
        .imp-contenu { font-size: .85rem; color: #666; margin-top: 1.5mm; font-style: italic; }
        .imp-a-remplir { display: inline-block; min-width: 60mm; border-bottom: 1px solid #999; }

        .chapter-content { max-width: none !important; margin: 0 !important; padding: 0 !important;
                           box-shadow: none !important; background: none !important; }
        .course-content, .question-section, .question-box { box-shadow: none !important; }
        .course-content { border: 1px solid #e3e8ed; padding: 5mm 6mm !important; margin-bottom: 6mm !important; }
        .content-box { overflow: visible !important; }
        .question-section { margin-bottom: 5mm !important; }
        /* Une page A4 fait ~720 px : la page tomberait dans la mise en page mobile du site
           (style.css, max-width 768px), en-tête de question centré et empilé. On garde le
           dessin de l'écran, resserré pour le papier. */
        .question-header { flex-direction: row !important; justify-content: space-between !important;
                           align-items: center !important; text-align: left !important;
                           padding: 2mm 4mm !important; gap: 2mm !important; }
        .question-title h3 { font-size: 1.05rem !important; margin: 0 !important; }
        .question-meta { gap: 2mm !important; }
        .points-badge { padding: .5mm 3mm !important; font-size: .8rem !important; }
        .question-text { padding: 3mm 4mm !important; }
        .choices, .answer-area { padding: 2mm 4mm 3mm !important; }
        .choice-option { padding: 1.2mm 3mm !important; margin: 1.2mm 0 !important; }
        .question-box { break-inside: avoid-page; page-break-inside: avoid; }
        .question-header { break-after: avoid; page-break-after: avoid; }
        .content-box h1, .content-box h2, .content-box h3 { break-after: avoid; page-break-after: avoid; }
        img { max-width: 100% !important; break-inside: avoid; }
        pre { white-space: pre-wrap !important; overflow: visible !important; }
        table { break-inside: auto; }
        tr { break-inside: avoid; }

        .imp-case { display: inline-block; width: 3.6mm; height: 3.6mm; border: 1.2px solid #333;
                    border-radius: 1px; margin-right: 2.5mm; vertical-align: -0.5mm; position: relative; flex: 0 0 auto; }
        .imp-case.imp-ronde { border-radius: 50%; }
        .imp-case.imp-cochee::after { content: ''; position: absolute; inset: 0.6mm; background: #222; border-radius: inherit; }
        .imp-propositions { margin: 1mm 0; }
        .imp-proposition { display: flex; align-items: center; margin: 0 0 1.4mm; }
        .choice-option { display: flex; align-items: center; }
        .choice-option label { cursor: default; }

        .imp-reponse { border: 1px solid #ccd3da; border-radius: 4px; padding: 2mm 3mm; background: #fbfcfd;
                       white-space: pre-wrap; overflow-wrap: anywhere; }
        .imp-reponse.imp-formatee { white-space: normal; background: #fff; padding: 3mm 4mm; }
        .imp-lignes { margin-top: 1mm; }
        .imp-ligne { display: block; height: 8mm; border-bottom: 1px solid #b9c1c9; }
        /* Une question à longue réponse tient sur plusieurs pages : elle se coupe, plutôt que
           de laisser une page blanche avant elle. */
        .question-box:has(.imp-formatee, .imp-texte-long) { break-inside: auto; page-break-inside: auto; }
        ${TYPO_DOCUMENT}

        @page { size: A4; margin: 12mm; }
        @media print { .imp-page { max-width: none; padding: 0; } }`;

    // ------------------------------------------------------------------------
    // IMPRESSION
    // ------------------------------------------------------------------------

    /** Le document complet à imprimer, ou null s'il ne reste rien avec ces choix. */
    async function documentComplet(options) {
        // Les images des questions reçoivent leur source après coup (core/imagesQuestions.js) : la copie de
        // la page ne doit partir qu'une fois qu'elles l'ont.
        if (window.ImagesQuestions) await window.ImagesQuestions.toutesChargees(document.querySelector('.chapter-content'));
        const contenu = construireContenu(options);
        if (!contenu) return null;
        const titre = document.getElementById('chapter-title')?.textContent?.trim() || 'Chapitre';
        return `<!DOCTYPE html>
<html lang="fr"><head><meta charset="utf-8">
<title>${echapper(titre)}</title>
${feuillesDeStyle()}
<style>${STYLE_IMPRESSION}</style>
</head><body class="chapter-page impression-chapitre">
<div class="imp-page">${await entete(options)}${contenu.outerHTML}</div>
</body></html>`;
    }

    async function imprimer(options) {
        const html = await documentComplet(options);
        if (!html) {
            alert('Rien à imprimer avec ces choix.');
            return;
        }
        lancer(html);
    }

    /**
     * Iframe cachée, retirée après l'impression — pas avant : la retirer pendant que la
     * fenêtre d'impression est ouverte l'annulerait dans certains navigateurs.
     */
    function lancer(html) {
        document.getElementById(ID_CADRE)?.remove();

        const cadre = document.createElement('iframe');
        cadre.id = ID_CADRE;
        cadre.setAttribute('aria-hidden', 'true');
        cadre.style.cssText = 'position:fixed; right:0; bottom:0; width:0; height:0; border:0;';
        document.body.appendChild(cadre);

        cadre.onload = () => {
            const fenetre = cadre.contentWindow;
            fenetre.addEventListener('afterprint', () => setTimeout(() => cadre.remove(), 500));
            try {
                fenetre.focus();
                fenetre.print();
            } catch (e) {
                console.warn('[ChapterImpression] print() a échoué :', e);
                alert('La fenêtre d\'impression n\'a pas pu s\'ouvrir. Réessayez.');
            }
        };

        const doc = cadre.contentWindow.document;
        doc.open();
        doc.write(html);
        doc.close();
    }

    function echapper(texte) {
        const div = document.createElement('div');
        div.textContent = String(texte ?? '');
        return div.innerHTML;
    }

    return {
        MODES_IMPRIMABLES,
        estDisponible,
        init,
        ouvrir,
        /** Pour les bancs d'essai : le document qui serait imprimé, sans l'imprimer. */
        documentComplet
    };
})();

window.ChapterImpression = ChapterImpression;
