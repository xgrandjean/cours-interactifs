// ============================================================================
// CHAPTER COURS RÉDUITS - Réduire ou afficher un bloc de cours
// ============================================================================
// Un long cours prend toute la place au-dessus des questions. Chaque bloc de cours reçoit
// une barre « ▾ Réduire » / « ▸ Afficher » avec son titre (le premier titre du cours,
// sinon « Cours n ») : réduit, il ne montre plus que cette barre ET sa coche de lecture
// (« ✅ J'ai lu et compris » ou « ✓ Validé ») — l'apprenant voit toujours ce qui reste à lire.
//
// RIEN N'EST ÉCRIT dans la progression : réduire n'est pas lire, et un cours réduit non lu
// le reste. Le choix est gardé dans le navigateur (localStorage, par parcours et chapitre),
// commodité de ce poste seulement : stockage absent ou refusé, tout s'affiche, comme avant.
//
// LA BASCULE N'EST PAS UN <button>. Deux lectures cherchent « le premier bouton » d'un bloc
// de cours : ChapterUI.restoreCourses (pour remettre « ✓ Validé ») et
// ChapterPagination._premiereEtapeAFaire (un cours avec bouton est « à valider »). Un
// <button> de plus en tête du bloc les tromperait. C'est donc un élément de rôle bouton,
// au clavier comme à la souris — et les verrouillages (copie rendue, vue formateur), qui
// désactivent les <button>, le laissent actif : il ne change que l'affichage.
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

    /** Le titre d'un cours : son premier titre, sinon « Cours n ». */
    function titreDuCours(section, rang) {
        const titre = section.querySelector('.content-box h1, .content-box h2, .content-box h3, .content-box h4');
        const texte = titre?.textContent?.replace(/\s+/g, ' ').trim();
        return texte || `Cours ${rang + 1}`;
    }

    function appliquer(section, reduit) {
        section.classList.toggle(CLASSE_REDUIT, reduit);
        const bascule = section.querySelector(`.${CLASSE_BARRE}`);
        if (!bascule) return;
        bascule.setAttribute('aria-expanded', String(!reduit));
        bascule.querySelector('.cours-repli-action').textContent = reduit ? '▸ Afficher' : '▾ Réduire';
        bascule.title = reduit ? 'Afficher le cours' : 'Réduire le cours';
    }

    /**
     * Pose la barre sur chaque bloc de cours, une seule fois, et rétablit les cours réduits
     * la dernière fois. Peut être rappelée : un bloc déjà équipé est laissé tel quel.
     */
    function init() {
        const sections = [...document.querySelectorAll('.chapter-content .course-content')];
        if (!sections.length) return;
        const reduits = lireReduits();

        sections.forEach((section, rang) => {
            if (section.querySelector(`.${CLASSE_BARRE}`)) return;

            const barre = document.createElement('div');
            barre.className = CLASSE_BARRE;
            barre.setAttribute('role', 'button');
            barre.setAttribute('tabindex', '0');
            barre.innerHTML = '<span class="cours-repli-titre"></span><span class="cours-repli-action"></span>';
            barre.querySelector('.cours-repli-titre').textContent = '📖 ' + titreDuCours(section, rang);

            const basculer = () => {
                const ensemble = lireReduits();
                const reduire = !section.classList.contains(CLASSE_REDUIT);
                if (reduire) ensemble.add(rang); else ensemble.delete(rang);
                ecrireReduits(ensemble);
                appliquer(section, reduire);
            };
            barre.addEventListener('click', basculer);
            barre.addEventListener('keydown', (e) => {
                if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); basculer(); }
            });

            section.insertBefore(barre, section.firstChild);
            appliquer(section, reduits.has(rang));
        });
    }

    return { init, CLASSE_REDUIT, CLASSE_BARRE };
})();

window.ChapterCoursReduits = ChapterCoursReduits;
