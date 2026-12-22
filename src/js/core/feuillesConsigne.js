// feuillesConsigne.js — la feuille papier d'un chapitre « consigne », un jeu de pages par apprenant (07/12/2026)
//
// La MISE EN PAGE seule, sans boîte de choix ni stockage : le site (teacherConsignePrint.js, bouton 🖨️ de la carte
// d'un chapitre) et XEdu (étude docs/etude-fiches-consigne-xedu.md de XPro) la partagent. Chacun choisit les
// apprenants, amorce leurs copies et imprime à sa façon ; ici, on construit le document et on le met en page.
//
// LES QUESTIONS D'UN JEU SONT CELLES DE LA COPIE DE L'APPRENANT : sa version du chapitre (une copie commencée vit
// avec elle, décision du 04/12/2026), réduite à son tirage s'il en a un (ProgressManager.questionsDuChapitre). Avant
// le 07/12/2026, la feuille imprimait les questions publiées : un chapitre republié après le début des copies donnait
// des questions que la copie n'attendait pas, et leurs QRCodes ne retrouvaient rien. Le mode consigne ne tire pas de
// questions, mais une copie commencée dans un autre mode garde son tirage. Chaque jeu porte donc SES questions.
//
// LE NOM À CÔTÉ DE CHAQUE QRCODE
// ------------------------------
// Le nom est rappelé en vertical à gauche de CHAQUE QRCode, et pas seulement sur la page de garde. La hauteur du
// QRCode offre la place, et ce rappel sert trois fois : au récolement (on voit à qui est une feuille sans remonter à
// la première page), à la dissuasion (deux apprenants n'échangent pas leurs feuilles), au message (la feuille se lit
// comme personnelle). Écrit en vertical descendant, la convention des dos de livres en français.
//
// LA NUMÉROTATION DES PAGES, PAR APPRENANT
// ---------------------------------------
// Chaque page commence par une ligne « Nom · page 2 / 16 », comptée pour CET apprenant : une feuille détachée de la
// liasse reste identifiable, et il se voit qu'une feuille manque. Les compteurs du navigateur ne le permettent pas
// (boîtes de marge de @page absentes de Firefox ; counter(page) compte les pages du DOCUMENT, « page 7 sur 36 »).
// La pagination est donc FAITE ICI (paginer), d'après la hauteur de chaque bloc mesurée à la largeur du papier : on
// décide où tombe chaque saut de page et on le FORCE. Seule exception, une question plus haute qu'une page même
// images réduites : le navigateur la coupe, et sa ligne dit « pages 3-4 / 16 », le compte étant estimé.
//
// Navigateur et Node : construireJeu et construireDocument ne demandent qu'un générateur de QRCode (window.qrcode)
// et QRCharge quand la feuille porte des QRCodes ; preparerImages demande DOMParser ; mettreEnPage, un document rendu.

(function (racine, fabrique) {
    'use strict';
    const module_ = fabrique();
    if (typeof module === 'object' && module.exports) module.exports = module_;
    if (racine) racine.FeuillesConsigne = module_;
}(typeof window !== 'undefined' ? window : null, function () {
    'use strict';

    /** Les outils du site (PlaceReponse, QRCharge, qrcode) : ceux de la page, ou de globalThis sous Node. */
    const g = () => (typeof window !== 'undefined' ? window : globalThis);

    /**
     * La page imprimée : A4 et les marges de @page (construireDocument). Le calage des questions mesure d'après les
     * mêmes valeurs :
     *   - sureteMm : ce qu'on garde en réserve sous la hauteur utile (arrondis, rendu d'impression) ;
     *   - imageMinMm : en dessous, réduire une image la rendrait inutilisable (un document réponse où l'on trace) : on
     *     laisse plutôt la question sur deux pages ;
     *   - enteteMm : la ligne « Nom · page 2 / 16 » en tête de chaque page, marge comprise, hauteur fixée par le CSS.
     */
    const PAGE = { largeurMm: 210, hauteurMm: 297, margeMm: 14, sureteMm: 6, imageMinMm: 70, enteteMm: 9 };

    // Sert dans le texte ET dans les attributs (value, title, alt) : les guillemets doivent l'être aussi — une légende
    // « "blanc" » coupait l'attribut alt de son image (04/12/2026).
    function echapper(texte) {
        return String(texte ?? '')
            .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    }

    /** Les questions dans l'ordre publié (_order), sans toucher au tableau reçu. */
    function ordonner(questions) {
        return (Array.isArray(questions) ? questions : []).slice().sort((a, b) => (a._order ?? 0) - (b._order ?? 0));
    }

    /** La clé de la progression d'un apprenant dans la base des élèves. */
    function cleProgression(slug, id) {
        return slug ? `${slug}:${id}:student_${id}_progress` : `student_${id}_progress`;
    }

    // ====================================================================
    // LES IMAGES DES QUESTIONS
    // ====================================================================

    /**
     * Les images de chaque question, prêtes à imprimer : Map question → { enonce, suite }.
     *
     * cours.json ne porte que leurs empreintes (`<img data-image>` sans source, lot 2 des images, 04/12/2026) : on leur
     * donne ici leur source par `charger(empreinte)` (ImagesQuestions.charger sur le site). Depuis le repère [image N],
     * l'énoncé PLACE lui-même ses images : on les résout SUR PLACE. Seules celles que l'énoncé ne montre pas
     * (publication d'avant le repère) sont reprises de la question publiée (items[]._html) et ajoutées sous l'énoncé —
     * jamais deux fois la même. Une image introuvable n'est pas imprimée (sa figure part avec elle).
     *
     * `chapitre` est le chapitre TEL QUE LA COPIE LE VOIT (sa version) : ses items sont ceux de ses questions.
     * `cache` (facultatif) : une Map partagée entre les jeux — une question d'une même version n'est préparée qu'une fois.
     */
    async function preparerImages(chapitre, questions, charger, cache) {
        const resultat = cache || new Map();
        if (typeof DOMParser !== 'function') return resultat;
        const lire = typeof charger === 'function' ? charger : () => Promise.resolve(null);
        const items = new Map(((chapitre && chapitre.items) || []).filter(it => it && it.id).map(it => [it.id, it]));
        for (const q of questions || []) {
            if (resultat.has(q)) continue;
            const html = q.questionTextHtml || '';
            const item = items.get(q.id);
            const htmlPublie = (item && item._html) || '';
            if (!html.includes('data-image') && !htmlPublie.includes('data-image')) continue;

            const racine = new DOMParser().parseFromString(`<div>${html}</div>`, 'text/html').body.firstElementChild;
            const placees = new Set();
            for (const img of racine.querySelectorAll('img[data-image]')) {
                const e = img.getAttribute('data-image');
                placees.add(e);
                const uri = await lire(e);
                if (uri) img.setAttribute('src', uri);
                else {
                    console.warn(`[FeuillesConsigne] image ${e} introuvable : non imprimée (${q.id})`);
                    (img.closest('figure') || img).remove();
                }
            }

            const suite = [];
            const publie = new DOMParser().parseFromString(htmlPublie, 'text/html');
            for (const img of publie.querySelectorAll('img[data-image]')) {
                const e = img.getAttribute('data-image');
                if (placees.has(e)) continue;
                placees.add(e);
                const uri = await lire(e);
                if (!uri) continue;
                const legende = img.getAttribute('alt') || '';
                suite.push(`<figure class="question-figure"><img src="${echapper(uri)}" alt="${echapper(legende)}">`
                    + (legende ? `<figcaption>${echapper(legende)}</figcaption>` : '') + '</figure>');
            }
            // Sans questionTextHtml, l'énoncé reste le texte brut : on ne garde alors que la suite.
            const enonce = html ? racine.innerHTML : (q.questionText ? `<p>${echapper(q.questionText)}</p>` : '');
            resultat.set(q, { enonce, suite: suite.join('') });
        }
        return resultat;
    }

    // ====================================================================
    // UN JEU DE PAGES
    // ====================================================================

    /**
     * Un jeu de pages pour un apprenant : garde nominative puis SES questions.
     *
     * @param {object}      o.chapitre   le chapitre (titre, id)
     * @param {object[]}    o.questions  les questions de la copie, dans l'ordre (ordonner)
     * @param {object}      o.apprenant  { id, name, class }
     * @param {string}      o.slug       le parcours (charge des QRCodes)
     * @param {string|null} o.empreinte  celle de l'apprenant ; null = sans QRCode (le nom accolé part avec lui)
     * @param {string|null} o.place      niveau de PlaceReponse (réduite, normale, large)
     * @param {Map}         o.images     preparerImages
     * @param {string}      o.date       la date de la garde (par défaut, aujourd'hui)
     */
    function construireJeu(o) {
        const { chapitre, apprenant, slug, empreinte = null, place = null, images = null } = o;
        const questions = o.questions || [];
        const total = questions.reduce((somme, q) => somme + (Number(q.points) || 0), 0);
        const date = o.date || new Date().toLocaleDateString('fr-FR');

        const garde = `
                <header class="garde">
                    <div class="garde-titre">
                        <h1>${echapper(chapitre.title)}</h1>
                        <p class="garde-mode">📋 Copie papier — à compléter sur cette feuille</p>
                    </div>
                    <table class="garde-identite">
                        <tr><th>Nom</th><td>${echapper(apprenant.name)}</td></tr>
                        <tr><th>Classe</th><td>${echapper(apprenant.class || '—')}</td></tr>
                        <tr><th>Date</th><td>${echapper(date)}</td></tr>
                        <tr><th>Barème</th><td>${questions.length} question(s) — ${total} point(s)</td></tr>
                    </table>
                    <p class="garde-note">${empreinte
                        ? `Cette feuille vous est personnelle : les QRCodes portent votre identité et
                           ne valent pour personne d'autre. Ne les recouvrez pas en écrivant.`
                        : `Cette feuille vous est personnelle. Répondez dans les espaces prévus, et
                           n'oubliez pas de vérifier votre nom en tête de page.`}
                    </p>
                </header>`;

        const corps = questions
            .map((q, i) => blocQuestion(q, i + 1, { slug, chapitreId: chapitre.id, empreinte, apprenant, place, images }))
            .join('');

        // Le nom sert à la ligne de tête de chaque page (paginer).
        return `<section class="jeu" data-nom="${echapper(apprenant.name)}">${garde}${corps}</section>`;
    }

    function blocQuestion(q, numero, { slug, chapitreId, empreinte, apprenant, place, images }) {
        const points = Number(q.points) || 0;
        const img = images && images.get(q);
        const enonce = img ? img.enonce
            : (q.questionTextHtml || (q.questionText ? `<p>${echapper(q.questionText)}</p>` : ''));

        // Les propositions avec une case à cocher : sur papier, c'est ce qui rend un QCM répondable. Elles ne sont PAS
        // mélangées — l'ordre aléatoire est réservé aux modes Examen/Blind/Millionnaire.
        const propositions = Array.isArray(q.options) && q.options.length
            ? `<ol class="propositions">${q.options.map(o => `<li><span class="case"></span>${echapper(o)}</li>`).join('')}</ol>`
            : '';

        // Les images que l'énoncé ne place pas lui-même (publication d'avant le repère [image N]).
        const suite = (img && img.suite) || '';

        // Hauteur de la zone de réponse selon le type et la « Place pour répondre » (core/placeReponse.js, règle
        // partagée avec chapterImpression.js).
        const PR = g().PlaceReponse;
        const lignes = PR ? PR.lignes(place, q.type) : (q.type === 'ouverte' ? 8 : (q.type === 'courte' ? 2 : 1));
        const zone = lignes
            ? `<div class="reponse lignes-${lignes}">${'<span class="ligne"></span>'.repeat(lignes)}</div>`
            : '';

        // Le nom accolé n'a de sens qu'à côté du QRCode : sans QRCode, il disparaît avec lui.
        const blocQR = empreinte ? (() => {
            const charge = g().QRCharge.construire(slug, empreinte, chapitreId, q.id);
            return `<div class="qr-bloc">
                            ${nomVertical(apprenant && apprenant.name)}
                            <div class="qr" title="${echapper(charge)}">${svg(charge)}</div>
                        </div>`;
        })() : '';

        // Plus de « 2 sur 21 » : il se lisait comme une pagination, fausse dès qu'une page porte deux questions.
        return `
                <article class="question">
                    <div class="question-tete">
                        <h2>${echapper(q.title || `Question ${numero}`)}
                            <span class="bareme">${points} pt${points > 1 ? 's' : ''}</span></h2>
                        ${blocQR}
                    </div>
                    <div class="enonce">${enonce}${suite}</div>
                    ${propositions}
                    ${zone}
                </article>`;
    }

    /**
     * Le nom en colonnes verticales, UNE PAR MOT : laissé au navigateur, le découpage donnait « VANDERMEERSC | H »,
     * pile sur ce qui sert au récolement. Un mot seul trop long est tronqué par le CSS.
     */
    function nomVertical(nom) {
        const mots = String(nom || '').trim().split(/\s+/).filter(Boolean);
        if (!mots.length) return '';
        return `<div class="qr-nom" aria-hidden="true">${mots.map(m => `<span>${echapper(m)}</span>`).join('')}</div>`;
    }

    /** SVG du QRCode, mêmes réglages que qrQuestion.js (version automatique, correction M) ; taille laissée au CSS. */
    function svg(charge) {
        const qr = g().qrcode(0, 'M');
        qr.addData(charge);
        qr.make();
        return qr.createSvgTag({ cellSize: 3, margin: 1, scalable: true });
    }

    // ====================================================================
    // LE DOCUMENT
    // ====================================================================

    /** Le document complet et autonome : `contenu` = les jeux (construireJeu) mis bout à bout. */
    function construireDocument(titre, contenu) {
        return `<!DOCTYPE html>
<html lang="fr"><head><meta charset="utf-8">
<title>Fiches apprenants — ${echapper(titre)}</title>
<style>
    /* Feuille de travail : lisible à l'écran pour la relecture, calibrée pour l'A4 à l'impression. */
    * { box-sizing: border-box; }
    /* Après Georgia, des polices qui ont les signes des énoncés scientifiques (indices, symboles) : Cambria Math et
       Segoe UI Symbol sous Windows, STIX et DejaVu ailleurs. La flèche des vecteurs (F⃗) : voir .signe-combine. */
    body { font: 12pt/1.45 Georgia, 'Cambria Math', 'Segoe UI Symbol', 'STIX Two Math', 'DejaVu Serif', 'Times New Roman', serif;
           margin: 0; color: #111; background: #fff; }
    .signe-combine { font-family: 'Segoe UI Symbol', 'STIX Two Math', 'DejaVu Serif', 'Cambria Math', serif; }
    .jeu { padding: ${PAGE.margeMm}mm ${PAGE.margeMm}mm 10mm; }
    /* À l'écran, le jeu a la largeur d'une page : on mesure les questions à la largeur du papier. */
    @media screen { .jeu { width: ${PAGE.largeurMm}mm; } }
    .jeu + .jeu { border-top: 2px dashed #bbb; }

    .garde { border: 1.5pt solid #111; padding: 6mm; margin-bottom: 8mm; }
    .garde-titre h1 { font-size: 17pt; margin: 0 0 1mm; }
    .garde-mode { margin: 0 0 4mm; font-size: 10.5pt; color: #6b5117; font-weight: bold; }
    .garde-identite { width: 100%; border-collapse: collapse; font-size: 11pt; }
    .garde-identite th { text-align: left; width: 26mm; padding: 1.4mm 0; font-weight: bold; }
    .garde-identite td { border-bottom: 0.6pt solid #999; padding: 1.4mm 0; }
    .garde-note { margin: 4mm 0 0; font-size: 9pt; color: #444; font-style: italic; }

    /* Une question ne se coupe pas ; trop haute pour une page même images réduites, elle est « scindée ». */
    .question { margin: 0 0 7mm; page-break-inside: avoid; break-inside: avoid; }
    .question.question-scindee { page-break-inside: auto; break-inside: auto; }
    .question-tete { display: flex; align-items: flex-start; gap: 4mm; page-break-after: avoid; break-after: avoid; }
    .question-tete h2 { flex: 1; font-size: 12.5pt; margin: 0 0 2mm; }
    .bareme { font-weight: normal; font-size: 10pt; color: #555; white-space: nowrap; }

    /* La ligne de tête de chaque page (paginer) : hauteur FIXE, comptée sans mesure ; le saut de page est sur elle. */
    .entete-page {
        display: flex; justify-content: space-between; align-items: center; gap: 4mm;
        height: ${PAGE.enteteMm - 3}mm; margin: 0 0 3mm; overflow: hidden; white-space: nowrap;
        border-bottom: 0.5pt solid #bbb;
        font: 8.5pt Arial, Helvetica, sans-serif; color: #555;
    }
    .entete-page .entete-nom { font-weight: bold; text-transform: uppercase; overflow: hidden; text-overflow: ellipsis; }
    .entete-page .entete-numero { flex: 0 0 auto; }
    .entete-page.saut-avant { page-break-before: always; break-before: page; }
    .qr-bloc { display: flex; align-items: flex-start; gap: 1.2mm; flex: 0 0 auto; }
    .qr { width: 22mm; height: 22mm; flex: 0 0 22mm; }
    .qr svg { width: 100%; height: 100%; display: block; }

    /* Nom en vertical descendant, calé sur la hauteur du QRCode, un mot par colonne (nomVertical). */
    .qr-nom {
        display: flex; flex-direction: row; align-items: flex-start; gap: 0.3mm; height: 22mm;
        font-family: Arial, Helvetica, sans-serif; font-size: 6pt; font-weight: bold;
        letter-spacing: 0.1pt; line-height: 1.25; text-transform: uppercase; color: #333;
    }
    .qr-nom span { writing-mode: vertical-lr; height: 22mm; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }

    .enonce { font-size: 11.5pt; }
    .enonce p { margin: 0 0 2mm; }
    .enonce figure { margin: 2mm 0 2mm !important; page-break-inside: avoid; break-inside: avoid; }
    .enonce img { display: block; max-width: 100%; width: auto; height: auto; margin: 0 auto; }
    .enonce figcaption { text-align: center; font-size: 9.5pt; color: #444; margin: 1mm 0 0; }

    .propositions { margin: 2mm 0 3mm; padding-left: 0; list-style: none; }
    .propositions li { margin: 0 0 1.6mm; font-size: 11pt; page-break-inside: avoid; break-inside: avoid; }
    .case { display: inline-block; width: 3.6mm; height: 3.6mm; border: 0.8pt solid #111; margin-right: 2.5mm; vertical-align: -0.4mm; }

    .reponse { margin-top: 2mm; }
    .ligne { display: block; border-bottom: 0.6pt solid #aaa; height: 7.5mm; }

    @media print {
        /* Un jeu de pages par apprenant : la feuille du suivant commence toujours en haut d'une page neuve. */
        .jeu { page-break-after: always; break-after: page; padding: 0; }
        .jeu + .jeu { border-top: none; }
        .jeu:last-child { page-break-after: auto; break-after: auto; }
        @page { size: A4; margin: ${PAGE.margeMm}mm; }
    }
</style></head><body>${contenu}</body></html>`;
    }

    // ====================================================================
    // LA MISE EN PAGE, DANS LE DOCUMENT RENDU
    // ====================================================================

    /**
     * À appeler une fois le document chargé (images décodées) : signes combinés, calage des questions, pages de
     * chaque apprenant. Rend { reduites, scindees, pages: [nombre de pages de chaque jeu] }.
     */
    async function mettreEnPage(doc) {
        await Promise.all([...doc.images].map(img => (img.decode ? img.decode().catch(() => {}) : null)));
        signesCombines(doc);
        if (doc.fonts && doc.fonts.ready) await doc.fonts.ready;
        const bilan = ajusterAuxPages(doc);
        bilan.pages = paginer(doc);
        return bilan;
    }

    /**
     * LES VECTEURS ET AUTRES SIGNES COMBINÉS. Un vecteur s'écrit F⃗ : la lettre puis une flèche COMBINANTE (U+20D7).
     * Georgia n'a pas cette flèche, et une police de repli la pose à côté de la lettre : seule Segoe UI Symbol la pose
     * dessus (comparé sous Windows). On entoure chaque signe combiné — la lettre, ses marques, l'indice qui suit — d'un
     * `span.signe-combine`. Le texte est d'abord recomposé (NFC) : un « é » décomposé redevient celui de Georgia.
     */
    function signesCombines(doc) {
        const MARQUES = /[̀-ͯ⃐-⃿]/;
        const SIGNE = /(\S[̀-ͯ⃐-⃿]+[₀-ₜ]*)/;
        const fenetre = doc.defaultView;
        const parcours = doc.createTreeWalker(doc.body, (fenetre && fenetre.NodeFilter ? fenetre.NodeFilter : NodeFilter).SHOW_TEXT);
        const noeuds = [];
        for (let n = parcours.nextNode(); n; n = parcours.nextNode()) {
            if (MARQUES.test(n.nodeValue) && !n.parentElement.closest('svg, .qr-nom, .signe-combine')) noeuds.push(n);
        }
        for (const noeud of noeuds) {
            const morceaux = noeud.nodeValue.normalize('NFC').split(SIGNE);
            if (morceaux.length < 2) { noeud.nodeValue = morceaux[0]; continue; }
            const fragment = doc.createDocumentFragment();
            morceaux.forEach((texte, i) => {
                if (!texte) return;
                if (i % 2) {
                    const span = doc.createElement('span');
                    span.className = 'signe-combine';
                    span.textContent = texte;
                    fragment.appendChild(span);
                } else fragment.appendChild(doc.createTextNode(texte));
            });
            noeud.replaceWith(fragment);
        }
    }

    /**
     * UNE QUESTION ET SA PLACE POUR RÉPONDRE SUR LA MÊME FEUILLE, QUAND C'EST POSSIBLE. Une question plus haute qu'une
     * page se couperait n'importe où (feuille de Phys, 07/12/2026 : l'énoncé, l'image seule, les lignes sur trois
     * pages). On la mesure à la largeur du papier et, si elle dépasse, on RÉDUIT ses images (même proportion, sans les
     * déformer) ; si, ramenées à PAGE.imageMinMm, elles ne la laissent pas tenir, elle est « scindée » et ses images
     * ramenées à une page chacune. Le texte et la place pour répondre ne sont jamais réduits.
     */
    function ajusterAuxPages(doc) {
        const pxParMm = 96 / 25.4;
        const utileMm = PAGE.hauteurMm - 2 * PAGE.margeMm - PAGE.sureteMm - PAGE.enteteMm;
        const utile = utileMm * pxParMm;
        const hauteurDe = (el) => el.getBoundingClientRect().height;
        const bilan = { reduites: 0, scindees: 0 };

        for (const bloc of doc.querySelectorAll('.question')) {
            // Trois tours au plus : les suivants rattrapent un arrondi (une légende qui passe à la ligne).
            for (let tour = 0; tour < 3; tour++) {
                const hauteur = hauteurDe(bloc);
                if (hauteur <= utile) break;
                const images = [...bloc.querySelectorAll('.enonce img')].filter(img => hauteurDe(img) > 0);
                const hImages = images.reduce((somme, img) => somme + hauteurDe(img), 0);
                const dispo = utile - (hauteur - hImages);
                if (!images.length || dispo < PAGE.imageMinMm * pxParMm * images.length) {
                    bloc.classList.add('question-scindee');
                    const maxMm = utileMm - 20;   // une image et sa légende tiennent sur une page
                    for (const img of images) {
                        if (hauteurDe(img) > maxMm * pxParMm) img.style.maxHeight = `${maxMm}mm`;
                    }
                    bilan.scindees++;
                    break;
                }
                const k = dispo / hImages;
                for (const img of images) img.style.maxHeight = `${(hauteurDe(img) * k / pxParMm).toFixed(1)}mm`;
                if (tour === 0) bilan.reduites++;
            }
        }
        return bilan;
    }

    /**
     * LES PAGES DE CHAQUE APPRENANT. Les blocs d'un jeu (la garde, puis les questions) sont rangés dans l'ordre : un
     * bloc qui ne tient plus ouvre une page, dont la ligne de tête porte le saut. Rien n'est inséré avant que tout
     * soit compté : une erreur en route laisse la feuille sans numéros, pas avec des numéros faux.
     * @returns {number[]} le nombre de pages de chaque jeu
     */
    function paginer(doc) {
        const pxParMm = 96 / 25.4;
        const utile = (PAGE.hauteurMm - 2 * PAGE.margeMm - PAGE.sureteMm - PAGE.enteteMm) * pxParMm;
        const pleine = (PAGE.hauteurMm - 2 * PAGE.margeMm) * pxParMm;
        const fenetre = doc.defaultView;
        const aInserer = [];
        const comptes = [];

        for (const jeu of doc.querySelectorAll('.jeu')) {
            const pages = [];
            let place = Infinity;
            let pageNeuve = false;   // après une question coupée, la suivante repart en haut
            for (const bloc of [...jeu.children]) {
                const hauteur = bloc.getBoundingClientRect().height;
                if (pageNeuve || place + hauteur > utile) {
                    pages.push({ premier: bloc, nb: 1 });
                    place = 0;
                    pageNeuve = false;
                }
                if (hauteur > utile) {
                    pages[pages.length - 1].nb = Math.max(1, Math.ceil((hauteur + PAGE.enteteMm * pxParMm) / pleine));
                    pageNeuve = true;
                }
                place += hauteur + (parseFloat(fenetre.getComputedStyle(bloc).marginBottom) || 0);
            }

            const total = pages.reduce((somme, p) => somme + p.nb, 0);
            const nom = jeu.getAttribute('data-nom') || '';
            let numero = 1;
            pages.forEach((page, i) => {
                const entete = doc.createElement('div');
                entete.className = 'entete-page' + (i > 0 ? ' saut-avant' : '');
                const libelle = page.nb > 1 ? `pages ${numero}-${numero + page.nb - 1} / ${total}` : `page ${numero} / ${total}`;
                entete.innerHTML = `<span class="entete-nom"></span><span class="entete-numero"></span>`;
                entete.firstChild.textContent = nom;
                entete.lastChild.textContent = libelle;
                page.entete = entete;
                numero += page.nb;
            });
            for (const page of pages) aInserer.push([jeu, page]);
            comptes.push(total);
        }
        for (const [jeu, page] of aInserer) jeu.insertBefore(page.entete, page.premier);
        return comptes;
    }

    return {
        PAGE, echapper, ordonner, cleProgression,
        preparerImages, construireJeu, construireDocument, nomVertical,
        mettreEnPage, signesCombines, ajusterAuxPages, paginer,
    };
}));
