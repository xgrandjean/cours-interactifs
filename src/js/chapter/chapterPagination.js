// ============================================================================
// CHAPTER PAGINATION - Affichage question par question
// ============================================================================
// Option « question par question », disponible dans les modes Examen, Blind et
// Millionnaire. En Millionnaire, « Recommencer » retire l'ordre au sort : la
// pagination est alors relancée (init), pour suivre le nouvel ordre depuis le début.
// Un écran = un élément : les blocs de cours sont des étapes comme les questions,
// sinon un long cours resterait affiché au-dessus de chaque question.
//
// Navigation libre dans les deux sens : aucune étape ne verrouille la suivante — SAUF avec une
// durée ⏱️ (ChapterChrono.sansRetour) : on avance d'une étape à la fois, sans revenir, et l'étape en
// cours est lue dans la copie au lieu d'être déduite des réponses.
// Rien n'est mémorisé — à l'ouverture on se place sur la première étape non faite,
// ce qui est déduit des réponses déjà enregistrées et non d'un avancement stocké.
//
// Aucune condition sur le type de correction : contrairement à l'ordre aléatoire,
// afficher une question ouverte seule à l'écran ne pose aucun problème.
//
// Chapitre rendu, validé ou verrouillé : la pagination s'efface, la relecture se
// fait d'un seul tenant.
// ============================================================================

const ChapterPagination = {

    MODES_PAGINABLES: ['exam', 'blind', 'millionnaire', 'entrainement'],

    etapes: [],
    index: 0,
    _clavierBranche: false,

    // ------------------------------------------------------------------------
    // DÉCISION
    // ------------------------------------------------------------------------

    estProposable() {
        const mode = window.ChapterOrdre?.mode?.() || 'normal';
        return this.MODES_PAGINABLES.includes(mode);
    },

    estActif() {
        if (window.currentExamContext?.isChapterLocked) return false;
        if (!this.estProposable()) return false;
        return window.currentChapterConfig?.questionParQuestion === true;
    },

    // ------------------------------------------------------------------------
    // MISE EN PLACE
    // ------------------------------------------------------------------------

    /**
     * À appeler après ChapterOrdre.appliquer() : l'ordre des étapes en dépend. Peut être
     * rappelé après un nouveau tirage (Millionnaire) : les étapes sont relues dans le
     * DOM, la barre reconstruite, et l'on repart de la première étape à faire.
     */
    init() {
        if (!this.estActif()) return false;

        this.etapes = [...document.querySelectorAll('.question-section, .course-content')];
        if (this.etapes.length < 2) return false;

        document.querySelector('.chapter-content')?.classList.add('mode-pagine');
        this._construireBarre();
        this._brancherClavier();
        if (window.ChapterChrono?.sansRetour()) this._placer(ChapterChrono.rangEnCours(this.etapes));
        else this._placer(this._premiereEtapeAFaire());

        console.log(`[Pagination] ${this.etapes.length} étape(s)`);
        return true;
    },

    _construireBarre() {
        document.getElementById('pagination-barre')?.remove();

        const barre = document.createElement('nav');
        barre.id = 'pagination-barre';
        barre.className = 'pagination-barre';
        barre.innerHTML = `
            <button type="button" class="pagination-btn" id="pagination-precedent">← Précédent</button>
            <span class="pagination-position" id="pagination-position"></span>
            <button type="button" class="pagination-btn" id="pagination-suivant">Suivant →</button>
        `;

        document.querySelector('.chapter-content')?.appendChild(barre);

        document.getElementById('pagination-precedent')
            .addEventListener('click', () => this.aller(this.index - 1));
        document.getElementById('pagination-suivant')
            .addEventListener('click', () => this.aller(this.index + 1));
    },

    /**
     * Flèches gauche/droite — sans jamais voler les touches à un champ de saisie.
     * Branché une seule fois : init() peut être rappelé, et un second écouteur ferait
     * avancer de deux étapes à chaque touche.
     */
    _brancherClavier() {
        if (this._clavierBranche) return;
        this._clavierBranche = true;
        document.addEventListener('keydown', (evenement) => {
            if (!this.estActif()) return;
            // `closest` n'existe que sur les éléments : la cible peut être document.
            if (evenement.target?.closest?.('input, textarea, select')) return;
            if (evenement.key === 'ArrowLeft')  this.aller(this.index - 1);
            if (evenement.key === 'ArrowRight') this.aller(this.index + 1);
        });
    },

    /**
     * Première étape non faite : question sans réponse, ou cours à valider non
     * validé. Les cours purement informatifs ne sont jamais un point d'arrêt.
     */
    _premiereEtapeAFaire() {
        const questions = ChapterSession.progress?.chapters?.[ChapterSession.chapterId]?.questions || {};
        let rangCours = -1;

        for (let i = 0; i < this.etapes.length; i++) {
            const etape = this.etapes[i];

            if (etape.classList.contains('course-content')) {
                // Les cours ne sont pas réordonnés : leur rang dans le DOM correspond
                // à la clé course_N de la progression (cf. ChapterUI.restoreCourses).
                rangCours++;
                const aValider = !!etape.querySelector('.btn-course-validate, button');
                if (aValider && questions[`course_${rangCours}`]?.isCorrect !== true) return i;
                continue;
            }

            if (!questions[etape.dataset.questionId]?.answered) return i;
        }

        return 0;
    },

    // ------------------------------------------------------------------------
    // NAVIGATION
    // ------------------------------------------------------------------------

    aller(cible) {
        if (!this.etapes.length) return;
        if (window.ChapterChrono?.sansRetour()) {
            if (cible <= this.index || this.index >= this.etapes.length - 1) return;
            if (ChapterChrono.quitter(this.etapes[this.index])) this.avancer();
            return;
        }
        this._placer(cible);
    },

    /** L'étape suivante, sans condition (fin du temps d'une question : ChapterChrono). */
    avancer() {
        this._placer(this.index + 1);
        window.ChapterChrono?.entrer(this.etapes[this.index]);
    },

    _placer(cible) {
        if (!this.etapes.length) return;

        this.index = Math.max(0, Math.min(cible, this.etapes.length - 1));

        this.etapes.forEach((etape, i) => {
            etape.classList.toggle('etape-masquee', i !== this.index);
        });

        const position = document.getElementById('pagination-position');
        if (position) position.textContent = `${this.index + 1} / ${this.etapes.length}`;

        const precedent = document.getElementById('pagination-precedent');
        const suivant   = document.getElementById('pagination-suivant');
        if (precedent) {
            precedent.disabled = this.index === 0;
            // Masqué et non retiré : la position reste centrée.
            precedent.style.visibility = window.ChapterChrono?.sansRetour() ? 'hidden' : '';
        }
        if (suivant)   suivant.disabled   = this.index === this.etapes.length - 1;

        this.etapes[this.index].scrollIntoView({ block: 'start', behavior: 'auto' });
    },

    /** Rétablit l'affichage complet — utilisé quand le chapitre se verrouille. */
    toutAfficher() {
        this.etapes.forEach(etape => etape.classList.remove('etape-masquee'));
        document.querySelector('.chapter-content')?.classList.remove('mode-pagine');
        document.getElementById('pagination-barre')?.remove();
    }
};

window.ChapterPagination = ChapterPagination;
