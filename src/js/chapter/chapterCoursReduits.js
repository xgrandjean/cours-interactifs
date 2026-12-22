// ============================================================================
// CHAPTER COURS RÉDUITS - Réduire ou afficher un bloc de cours, ou tous à la fois
// ============================================================================
// Un long cours prend toute la place au-dessus des questions. Chaque bloc de cours reçoit
// une barre « ▾ Réduire » / « ▸ Afficher » avec son titre (le premier titre du cours,
// sinon « Cours n ») : réduit, il ne montre plus que cette barre ET sa coche de lecture
// (« ✅ J'ai lu et compris » ou « ✓ Validé ») — l'apprenant voit toujours ce qui reste à lire.
//
// TOUS À LA FOIS : dès deux cours, chaque barre porte aussi « ⇈ Tout réduire » (au moins
// un cours ouvert) ou « ⇊ Tout afficher » (tous réduits) — le même libellé sur toutes les
// barres, pour agir depuis le cours que l'on regarde sans remonter la page. Réduire les
// cours du dessus ferait sauter la page : la barre cliquée est ramenée là où elle était.
//
// RIEN N'EST ÉCRIT dans la progression : réduire n'est pas lire, et un cours réduit non lu
// le reste. Le choix est gardé dans le navigateur (localStorage, par parcours et chapitre),
// commodité de ce poste seulement : stockage absent ou refusé, tout s'affiche, comme avant.
//
// LES BASCULES NE SONT PAS DES <button>. Deux lectures cherchent « le premier bouton » d'un
// bloc de cours : ChapterUI.restoreCourses (pour remettre « ✓ Validé ») et
// ChapterPagination._premiereEtapeAFaire (un cours avec bouton est « à valider »). Un
// <button> de plus en tête du bloc les tromperait. Ce sont donc des éléments de rôle bouton,
// au clavier comme à la souris — et les verrouillages (copie rendue, vue formateur), qui
// désactivent les <button>, les laissent actifs : ils ne changent que l'affichage.
// La barre elle-même n'est qu'un conteneur : deux zones cliquables côte à côte, et non
// une zone cliquable dans une autre, qu'un lecteur d'écran ne saurait pas annoncer.
//
// L'impression (chapterImpression.js) retire la barre et imprime les cours en entier.
// ============================================================================

const ChapterCoursReduits = (() => {

    const CLASSE_REDUIT = 'cours-reduit';
    const CLASSE_BARRE = 'cours-repli';

    function cleStockage() {
        const slug = window.currentParcoursSlug || (window.Parcours ? Parcours.slug : '') || '';
        const chapitre = window.currentChapitreId || '';
        return `coursReduits:${slug}:${chapitre}`;
    }

    function lireReduits() {
        try {
            const valeur = JSON.parse(localStorage.getItem(cleStockage()) || '[]');
            return new Set(Array.isArray(valeur) ? valeur : []);
        } catch (e) {
            return new Set();
        }
    }

    function ecrireReduits(ensemble) {
        try {
            if (ensemble.size) localStorage.setItem(cleStockage(), JSON.stringify([...ensemble]));
            else localStorage.removeItem(cleStockage());
        } catch (e) { /* commodité seulement : sans stockage, rien n'est gardé */ }
    }

    function sectionsDeCours() {
        return [...document.querySelectorAll('.chapter-content .course-content')];
    }

    /** Le titre d'un cours : son premier titre, sinon « Cours n ». */
    function titreDuCours(section, rang) {
        const titre = section.querySelector('.content-box h1, .content-box h2, .content-box h3, .content-box h4');
        const texte = titre?.textContent?.replace(/\s+/g, ' ').trim();
        return texte || `Cours ${rang + 1}`;
    }

    function appliquer(section, reduit) {
        section.classList.toggle(CLASSE_REDUIT, reduit);
        const bascule = section.querySelector('.cours-repli-bascule');
        if (!bascule) return;
        bascule.setAttribute('aria-expanded', String(!reduit));
        bascule.querySelector('.cours-repli-action').textContent = reduit ? '▸ Afficher' : '▾ Réduire';
        bascule.title = reduit ? 'Afficher le cours' : 'Réduire le cours';
    }

    /** Le libellé « Tout » suit l'état de l'ensemble : il est le même sur toutes les barres. */
    function majToutes(sections) {
        const tousReduits = sections.every(s => s.classList.contains(CLASSE_REDUIT));
        sections.forEach(section => {
            const tout = section.querySelector('.cours-repli-tout');
            if (!tout) return;
            tout.textContent = tousReduits ? '⇊ Tout afficher' : '⇈ Tout réduire';
            tout.title = tousReduits ? 'Afficher tous les cours du chapitre' : 'Réduire tous les cours du chapitre';
        });
    }

    /** Réduit ou affiche tous les cours, en gardant la barre cliquée à sa place à l'écran. */
    function basculerTous(sections, depuis) {
        const reduire = !sections.every(s => s.classList.contains(CLASSE_REDUIT));
        const avant = depuis.getBoundingClientRect().top;

        ecrireReduits(reduire ? new Set(sections.map((_, rang) => rang)) : new Set());
        sections.forEach(section => appliquer(section, reduire));
        majToutes(sections);

        const decalage = depuis.getBoundingClientRect().top - avant;
        if (decalage) window.scrollBy(0, decalage);
    }

    /** Un élément de rôle bouton, au clavier comme à la souris. */
    function rendreActivable(element, action) {
        element.setAttribute('role', 'button');
        element.setAttribute('tabindex', '0');
        element.addEventListener('click', action);
        element.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); action(); }
        });
    }

    /**
     * Pose la barre sur chaque bloc de cours, une seule fois, et rétablit les cours réduits
     * la dernière fois. Peut être rappelée : un bloc déjà équipé est laissé tel quel.
     */
    function init() {
        const sections = sectionsDeCours();
        if (!sections.length) return;
        const reduits = lireReduits();
        const plusieurs = sections.length > 1;

        sections.forEach((section, rang) => {
            if (section.querySelector(`.${CLASSE_BARRE}`)) return;

            const barre = document.createElement('div');
            barre.className = CLASSE_BARRE;
            barre.innerHTML = '<span class="cours-repli-bascule">'
                + '<span class="cours-repli-titre"></span><span class="cours-repli-action"></span></span>';
            barre.querySelector('.cours-repli-titre').textContent = '📖 ' + titreDuCours(section, rang);

            rendreActivable(barre.querySelector('.cours-repli-bascule'), () => {
                const ensemble = lireReduits();
                const reduire = !section.classList.contains(CLASSE_REDUIT);
                if (reduire) ensemble.add(rang); else ensemble.delete(rang);
                ecrireReduits(ensemble);
                appliquer(section, reduire);
                majToutes(sectionsDeCours());
            });

            // Un seul cours : « Tout réduire » ferait doublon avec « Réduire ».
            if (plusieurs) {
                const tout = document.createElement('span');
                tout.className = 'cours-repli-tout';
                rendreActivable(tout, () => basculerTous(sectionsDeCours(), tout));
                barre.appendChild(tout);
            }

            section.insertBefore(barre, section.firstChild);
            appliquer(section, reduits.has(rang));
        });

        majToutes(sections);
    }

    return { init, CLASSE_REDUIT, CLASSE_BARRE };
})();

window.ChapterCoursReduits = ChapterCoursReduits;
