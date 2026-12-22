/**
 * studentCorrectionModal.js - Vue corrigé en lecture seule pour l'apprenant
 * Les styles sont injectés automatiquement — aucun fichier CSS externe requis.
 */

class StudentCorrectionModal extends CorrectionModal {

    constructor() {
        super();
        this._injectStyles();
    }

    // =========================================================================
    // INJECTION DES STYLES
    // =========================================================================

    _injectStyles() {
        if (document.getElementById('scm-styles')) return;
        const style = document.createElement('style');
        style.id = 'scm-styles';
        style.textContent = `
            /* Empêcher le body de scroller - UNE SEULE barre de défilement */
            body:has(#student-correction-modal) {
                overflow: hidden !important;
            }
            /* Overlay plein écran avec fond quasi-transparent */
            #student-correction-modal {
                position: fixed;
                top: 0; left: 0; right: 0; bottom: 0;
                background: rgba(248, 249, 250, 0.98);
                display: block;
                z-index: 1100;
                padding: 0;
                overflow-y: auto;
                overflow-x: hidden;
            }
            /* Modal qui s'étend naturellement - aligné avec max-width */
            .scm-modal {
                background: #ffffff;
                width: 100%;
                max-width: 1400px;
                margin: 0 auto;
                min-height: 100%;
                display: flex;
                flex-direction: column;
                box-shadow: none;
                border-radius: 0;
                border: none;
            }
            .scm-header {
                padding: 0.75rem 1.5rem;
                border-bottom: 1px solid #e9ecef;
                display: flex;
                justify-content: space-between;
                align-items: flex-start;
                background: #ffffff;
            }
            .scm-title {
                font-size: 1rem;
                font-weight: 600;
                color: #2c3e50;
                margin: 0 0 6px;
            }
            .scm-meta {
                display: flex;
                align-items: center;
                gap: 8px;
                flex-wrap: wrap;
            }
            .scm-note-pill {
                display: inline-flex;
                align-items: center;
                background: #dbeafe;
                color: #1e40af;
                border-radius: 20px;
                padding: 3px 12px;
                font-size: 0.8rem;
                font-weight: 600;
            }
            .scm-validated-label {
                font-size: 0.75rem;
                color: #6c757d;
            }
            .scm-close-btn {
                background: #ffffff;
                border: 1px solid #dee2e6;
                cursor: pointer;
                color: #6c757d;
                font-size: 1.1rem;
                padding: 4px 9px;
                border-radius: 6px;
                line-height: 1;
                flex-shrink: 0;
            }
            .scm-close-btn:hover { background: #f8f9fa; color: #343a40; }
            .scm-global-comment {
                margin: 0.875rem 1.25rem 0;
                background: #dbeafe;
                border-left: 3px solid #3b82f6;
                border-radius: 6px;
                padding: 0.75rem 1rem;
            }
            .scm-global-comment-label {
                font-size: 0.7rem;
                color: #1e40af;
                font-weight: 600;
                text-transform: uppercase;
                letter-spacing: 0.05em;
                margin-bottom: 4px;
            }
            .scm-global-comment-text {
                font-size: 0.875rem;
                color: #1e3a8a;
                font-style: italic;
                line-height: 1.6;
                margin: 0;
            }
            /* Suivi / bonus / pénalité : même forme que l'appréciation générale, mais des
               tons ambrés pour qu'on ne confonde pas le suivi du comportement — tenu au fil
               des séances — avec le bilan de fin de chapitre. */
            .scm-suivi {
                margin: 0.875rem 1.25rem 0;
                background: #fef3c7;
                border-left: 3px solid #f59e0b;
                border-radius: 6px;
                padding: 0.75rem 1rem;
            }
            .scm-suivi-label {
                font-size: 0.7rem;
                color: #92400e;
                font-weight: 600;
                text-transform: uppercase;
                letter-spacing: 0.05em;
                margin-bottom: 4px;
            }
            .scm-suivi-points {
                display: inline-block;
                margin-left: 6px;
                padding: 1px 8px;
                border-radius: 999px;
                background: #f59e0b;
                color: #ffffff;
                font-size: 0.7rem;
                font-weight: 700;
                letter-spacing: 0;
                text-transform: none;
            }
            .scm-suivi-text {
                font-size: 0.875rem;
                color: #78350f;
                font-style: italic;
                line-height: 1.6;
                margin: 0;
            }
            .scm-body {
                padding: 0.875rem 1.25rem 1.5rem;
                display: flex;
                flex-direction: column;
                gap: 0.625rem;
                background: #ffffff;
            }
            .scm-summary {
                background: #f8f9fa;
                border-radius: 8px;
                border: 1px solid #e9ecef;
                padding: 0.75rem 1rem;
                display: grid;
                grid-template-columns: repeat(4,1fr);
                gap: 8px;
            }
            .scm-summary-cell { display: flex; flex-direction: column; gap: 2px; }
            .scm-summary-label { font-size: 0.65rem; color: #6c757d; text-transform: uppercase; letter-spacing: 0.05em; }
            .scm-summary-value { font-size: 0.9rem; font-weight: 600; color: #2c3e50; }
            .scm-summary-total .scm-summary-value { color: #1e40af; font-size: 1rem; }
            .scm-section-title {
                font-size: 0.7rem;
                font-weight: 600;
                color: #6c757d;
                text-transform: uppercase;
                letter-spacing: 0.07em;
                padding: 0.375rem 0 0.125rem;
                margin-top: 0.25rem;
            }
            .scm-card {
                background: #ffffff;
                border: 1px solid #e9ecef;
                border-radius: 8px;
                overflow: hidden;
            }
            .scm-card.scm-ok    { border-left: 3px solid #2e7d32; background-color: #e8f5e9; }
            .scm-card.scm-err   { border-left: 3px solid #c62828; background-color: #ffebee; }
            .scm-card.scm-warn  { border-left: 3px solid #ef6c00; background-color: #fff3e0; }
            .scm-card.scm-neutral { border-left: 3px solid #dee2e6; }
            .scm-card-head {
                padding: 0.55rem 0.875rem;
                background: #f8f9fa;
                border-bottom: 1px solid #e9ecef;
                display: flex;
                align-items: center;
                gap: 8px;
            }
            .scm-card-head { flex-wrap: wrap; }
            .scm-card-title { font-size: 0.875rem; font-weight: 600; color: #2c3e50; flex: 1; margin: 0; }
            .scm-type-badge { font-size: 0.72rem; font-weight: 500; padding: 2px 9px; border-radius: 12px; white-space: nowrap; flex-shrink: 0; background: #eef2f7; color: #475569; border: 1px solid #dbe2ea; }
            .scm-score-pill { font-size: 0.78rem; font-weight: 600; padding: 2px 10px; border-radius: 12px; white-space: nowrap; flex-shrink: 0; }
            .scm-score-pill.scm-ok      { background: #c8e6c9; color: #2e7d32; }
            .scm-score-pill.scm-err     { background: #ffcdd2; color: #c62828; }
            .scm-score-pill.scm-neutral { background: #ffe0b2; color: #ef6c00; border: 1px solid #ffcc80; }
            .scm-row {
                display: flex;
                gap: 10px;
                padding: 0.45rem 0.875rem;
                border-bottom: 1px solid #f0f0f0;
                background: #ffffff;
            }
            .scm-row:last-of-type { border-bottom: none; }
            .scm-row-label { font-size: 0.75rem; color: #6c757d; min-width: 130px; padding-top: 2px; flex-shrink: 0; }
            .scm-row-value { font-size: 0.875rem; color: #2c3e50; flex: 1; line-height: 1.5; }
            .scm-row-value > p, .scm-row-value > ul, .scm-row-value > ol { margin: 0 0 0.4em; }
            .scm-row-value > :last-child { margin-bottom: 0; }
            .scm-row-value pre { margin: 0.4em 0; white-space: pre-wrap; }
            .scm-row-value.scm-ok  { color: #2e7d32; font-weight: 600; }
            .scm-row-value.scm-err { color: #c62828; font-weight: 500; text-decoration: line-through; opacity: 0.85; }
            .scm-sys-note { padding: 0.35rem 0.875rem; background: #f8f9fa; border-top: 1px solid #f0f0f0; font-size: 0.72rem; color: #6c757d; }
            .scm-q-comment { display: flex; gap: 8px; padding: 0.5rem 0.875rem; background: #dbeafe; border-top: 1px solid #bfdbfe; }
            .scm-q-comment-text { font-size: 0.8rem; color: #1e3a8a; font-style: italic; line-height: 1.5; margin: 0; white-space: pre-line; }
            .scm-course-card { background: #ffffff; border: 1px solid #e9ecef; border-radius: 8px; padding: 0.55rem 0.875rem; display: flex; align-items: center; gap: 8px; }
            .scm-course-card.scm-err { border-left: 3px solid #dc3545; }
            .scm-course-name { font-size: 0.875rem; color: #2c3e50; flex: 1; }
            .scm-course-name.scm-muted { color: #6c757d; }
            .scm-badge { display: inline-flex; align-items: center; padding: 2px 9px; border-radius: 10px; font-size: 0.7rem; font-weight: 600; flex-shrink: 0; }
            .scm-badge.scm-ok      { background: #d4edda; color: #155724; }
            .scm-badge.scm-err     { background: #f8d7da; color: #721c24; }
            .scm-badge.scm-neutral { background: #f8f9fa; color: #6c757d; border: 1px solid #dee2e6; }
            @media (max-width: 600px) {
                .scm-summary { grid-template-columns: repeat(2,1fr); }
                .scm-row { flex-direction: column; gap: 2px; }
                .scm-row-label { min-width: unset; }
            }
        `;
        document.head.appendChild(style);
    }

    // =========================================================================
    // POINT D'ENTRÉE PUBLIC
    // =========================================================================

    async open(chapterId) {
        const context = await this._getStudentContext(chapterId);
        if (!context) return;

        this.context   = context;
        this.viewModel = this.buildQuestionsViewModel(context);

        this._injectModalHTML();
        this._bindStudentEvents();
    }

    // =========================================================================
    // CHARGEMENT DU CONTEXTE APPRENANT
    // =========================================================================

    async _getStudentContext(chapterId) {
        try {
            const token = sessionStorage.getItem('current_student_token');
                if (!token) { alert('Veuillez vous connecter pour voir le corrigé.'); return null; }

            // ✅ Récupérer le slug du parcours
            const slug = window.currentParcoursSlug || (window.Parcours ? Parcours.slug : null);
            if (!slug) {
                alert('Parcours non identifié.');
                return null;
            }

            // ✅ Utiliser la clé complète avec slug
            const key = `${slug}:${token}:student_${token}_progress`;
            const progress = await storage.get(key);
            if (!progress) {
                alert('Aucune progression trouvée.');
                return null;
            }

            const chapter = progress.chapters?.[chapterId];
            if (!chapter) {
                alert('Chapitre introuvable dans votre progression.');
                return null;
            }

            if (!window.chaptersIndex) {
                const data = await staticJson.get('/parcours/cours.json');

                if (data && Array.isArray(data.parcours)) {
                    const parcours = data.parcours.find(p => p.slug === slug);
                    if (parcours) {
                        window.chaptersIndex = { chapters: parcours.chapitres };
                    }
                }
            }

            let chapterConfig = window.chaptersIndex?.chapters?.find(ch => ch.id == chapterId);
            if (!chapterConfig) {
                alert('Configuration du chapitre introuvable.');
                return null;
            }

            // 📌 Le corrigé de SA copie : sa version du chapitre (lot 3, 04/12/2026), même republié depuis.
            if (window.VersionsChapitres) {
                const versionCopie = await window.VersionsChapitres.pourLaCopie(chapterConfig, chapter);
                if (versionCopie.introuvable) {
                    alert("Le corrigé n'a pas pu être chargé (service momentanément indisponible) : réessayez dans un instant.");
                    return null;
                }
                chapterConfig = versionCopie.config;
            }

            // ✅ Lire la config spécifique du chapitre avec la bonne clé
            const configKey = `${slug}:config:chapter_config`;
            const storageConfig = await storage.get(configKey) || {};
            const finalConfig = { ...chapterConfig, ...(storageConfig[chapterId] || {}) };

            return {
                student: { name: 'Vous', class: '' },
                progress,
                chapter,
                chapterConfig: finalConfig,
                studentId: token,
                chapterId,
                slug
            };
        } catch (err) {
            console.error('[StudentCorrectionModal] Erreur:', err);
            alert('Erreur lors du chargement du corrigé.');
            return null;
        }
    }
    // =========================================================================
    // INJECTION DU MODAL
    // =========================================================================

    _injectModalHTML() {
        document.getElementById('student-correction-modal')?.remove();
        const wrapper = document.createElement('div');
        wrapper.id        = 'student-correction-modal';
        wrapper.innerHTML = this._buildModalHTML();
        document.body.appendChild(wrapper);
    }

    close() {
        document.getElementById('student-correction-modal')?.remove();
    }

    // =========================================================================
    // HTML COMPLET
    // =========================================================================

    _buildModalHTML() {
        const { chapterConfig, chapter } = this.context;
        const { scoring }                = this.viewModel;
        const noteSur20                  = Math.round(scoring.noteSur20 * 10) / 10;
        const validatedAt = chapter.validatedAt
            ? new Date(chapter.validatedAt).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' })
            : null;

        return `
        <div class="scm-modal">
            ${this._buildHeader(chapterConfig.title, noteSur20, validatedAt)}
            ${this._buildSuivi(scoring.coursePenalty, window.Bareme ? Bareme.sansMarqueurs(chapter.coursePenaltyComment) : chapter.coursePenaltyComment)}
            ${chapter.globalComment ? this._buildGlobalComment(chapter.globalComment) : ''}
            <div class="scm-body">
                ${this._buildSummary(scoring)}
                ${this._buildQuestions()}
                ${this._buildCourses()}
            </div>
        </div>`;
    }

    _buildHeader(title, note, validatedAt) {
        return `
        <div class="scm-header">
            <div>
                <p class="scm-title">📄 ${this.escapeHtml(title)}</p>
                <div class="scm-meta">
                    <span class="scm-note-pill">Note finale : ${note} / 20</span>
                    ${validatedAt ? `<span class="scm-validated-label">Corrigé le ${validatedAt}</span>` : ''}
                </div>
            </div>
            <button class="scm-close-btn" id="scm-close-btn" title="Fermer">&times;</button>
        </div>`;
    }

    _buildGlobalComment(comment) {
        return `
        <div class="scm-global-comment">
            <div class="scm-global-comment-label">Appréciation générale</div>
            <p class="scm-global-comment-text">${this.escapeHtml(comment)}</p>
        </div>`;
    }

    /**
     * Suivi / bonus / pénalité, montré à l'apprenant.
     *
     * Ce que le formateur écrit au fil des séances — assiduité, retards, entraide — ne lui
     * revenait jamais : seule l'appréciation générale lui était rendue, et les points de
     * bonus/pénalité n'apparaissaient que comme un chiffre nu dans le tableau de scores,
     * sans un mot pour l'expliquer. Or c'est précisément ce retour-là qui lui montre qu'il
     * est suivi.
     *
     * Rien ne s'affiche quand il n'y a rien à dire — ni points, ni appréciation — pour ne
     * pas ouvrir un bloc vide sur chaque copie. Même règle que le report vers XSpro.
     */
    _buildSuivi(penalite, appreciation) {
        const points = Number(penalite) || 0;
        const texte = String(appreciation || '').trim();
        if (!points && !texte) return '';

        const signe = points > 0 ? '+' : '';
        const unite = Math.abs(points) <= 1 ? 'pt' : 'pts';
        const pastille = points
            ? `<span class="scm-suivi-points">${signe}${points} ${unite}</span>`
            : '';

        return `
        <div class="scm-suivi">
            <div class="scm-suivi-label">🎯 Suivi / bonus / pénalité${pastille}</div>
            ${texte ? `<p class="scm-suivi-text">${this.escapeHtml(texte)}</p>` : ''}
        </div>`;
    }

    _buildSummary(scoring) {
        const note = Math.round(scoring.noteSur20 * 10) / 10;
        return `
        <div class="scm-summary">
            <div class="scm-summary-cell">
                <span class="scm-summary-label">Automatique</span>
                <span class="scm-summary-value">${scoring.auto.teacher} / ${scoring.auto.max}</span>
            </div>
            <div class="scm-summary-cell">
                <span class="scm-summary-label">Correction</span>
                <span class="scm-summary-value">${scoring.manual.teacher} / ${scoring.manual.max}</span>
            </div>
            <div class="scm-summary-cell">
                <span class="scm-summary-label">Bonus / Pénalité</span>
                <span class="scm-summary-value">${(scoring.coursePenalty ?? 0) > 0 ? '+' : ''}${scoring.coursePenalty ?? 0} pt</span>
            </div>
            <div class="scm-summary-cell scm-summary-total">
                <span class="scm-summary-label">Note finale</span>
                <span class="scm-summary-value">${note} / 20</span>
            </div>
        </div>`;
    }

    _buildQuestions() {
        const questions = this.viewModel.questions.filter(q => !q.isCourse);
        if (!questions.length) return '';
        return `<div class="scm-section-title">Questions</div>${questions.map(q => this._buildQuestionCard(q)).join('')}`;
    }

    _buildQuestionCard(q) {
        const maxPoints  = q.points || 0;
        const isAuto     = q.correctionType === 'auto' || q.correctionType === 'semi';
        const finalScore = (typeof q.teacherScore === 'number' && !isNaN(q.teacherScore))
            ? q.teacherScore
            : parseFloat(q.theoreticalScore ?? q.score ?? 0);

        let borderClass, pillClass;
        if (finalScore === maxPoints && maxPoints > 0) {
            borderClass = 'scm-ok';  pillClass = 'scm-ok';
        } else if (finalScore <= 0) {
            borderClass = 'scm-err'; pillClass = 'scm-err';
        } else {
            borderClass = 'scm-warn'; pillClass = 'scm-neutral';
        }

        let studentAnswer = '<em style="color:#6c757d;">Pas de réponse</em>';
        if (q.answer !== undefined && q.answer !== null && q.answer !== '') {
            // Une liste de choix enregistre, comme un QCM, l'index de l'option choisie.
            if ((q.type === 'qcm' || q.type === 'selection') && q.options && !Array.isArray(q.answer)) {
                studentAnswer = this.escapeHtml(q.options[parseInt(q.answer)] ?? q.answer);
            } else if (Array.isArray(q.answer)) {
                studentAnswer = q.answer.map(i => this.escapeHtml(q.options ? q.options[i] : i)).join(', ');
            } else if (window.ReponseFormatee?.estFormatee(q)) {
                // ✎ Laissée en « Aperçu formaté » : l'apprenant relit sa copie comme il l'a rendue.
                studentAnswer = window.ReponseFormatee.afficherReponse(q.answer, true);
            } else {
                studentAnswer = this.escapeHtml(q.answer);
            }
        }

        let expectedRow = '';
        if (isAuto) {
            let expected = '';
            if (q.options && q.correctAnswers !== undefined) {
                expected = Array.isArray(q.correctAnswers)
                    ? q.correctAnswers.map(i => q.options[i]).join(' & ')
                    : (q.options[q.correctAnswers] ?? '');
            } else if (q.type === 'courte' && Array.isArray(q.correctAnswers)) {
                expected = q.correctAnswers.join(' ou ');
            }
            if (expected) {
                expectedRow = `<div class="scm-row"><span class="scm-row-label">Réponse attendue</span><span class="scm-row-value scm-ok">${this.escapeHtml(expected)}</span></div>`;
            }
        }

        // Explication de la correction : le seul endroit où l'élève la voit. Elle n'est
        // jamais dans la page du chapitre (publishParcours.js ne la met pas dans le HTML
        // de la question) ; explicationHtml est déjà converti et filtré à la publication.
        const explicationRow = q.explicationHtml
            ? `<div class="scm-row"><span class="scm-row-label">Explication</span><span class="scm-row-value">${q.explicationHtml}</span></div>`
            : '';

        const nature = natureQuestion(q);
        const sysNote = `<div class="scm-sys-note">${[this._texteCorrection(q), this._texteEssais(q)]
            .filter(Boolean).join(' · ')}</div>`;

        const commentHtml = q.teacherComment
            ? `<div class="scm-q-comment"><p class="scm-q-comment-text">${this.escapeHtml(q.teacherComment)}</p></div>`
            : '';

        const answerClass = finalScore === maxPoints && maxPoints > 0 ? 'scm-ok'
            : finalScore <= 0 ? 'scm-err' : '';

        return `
        <div class="scm-card ${borderClass}">
            <div class="scm-card-head">
                <p class="scm-card-title">${this.escapeHtml(q.title || `Question ${q.id}`)}</p>
                <span class="scm-type-badge" title="${this.escapeHtml(nature.correction)}">${nature.icone} ${this.escapeHtml(nature.long)}</span>
                <span class="scm-score-pill ${pillClass}">${finalScore} / ${maxPoints} pt${maxPoints > 1 ? 's' : ''}</span>
            </div>
            ${q.questionText ? `<div class="scm-row"><span class="scm-row-label">Consigne</span><span class="scm-row-value">${this.enonceHtml(q)}</span></div>` : ''}
            <div class="scm-row">
                <span class="scm-row-label">Votre réponse</span>
                <span class="scm-row-value ${answerClass}">${studentAnswer}</span>
            </div>
            ${expectedRow}
            ${explicationRow}
            ${sysNote}
            ${commentHtml}
        </div>`;
    }

    /** Points arrondis au centième : 2/3 de point ne s'affiche pas 0.6666666666666666. */
    _nombre(valeur) {
        return String(Math.round((Number(valeur) || 0) * 100) / 100);
    }

    /**
     * Qui a fixé le score de cette question. Ce n'est pas le correctionType : une semi peut
     * avoir été reconnue d'office ou lue par l'évaluateur, et une auto ajustée à la main.
     */
    _texteCorrection(q) {
        const noteFormateur = typeof q.teacherScore === 'number' && !isNaN(q.teacherScore);
        const systeme = q.theoreticalScore;
        const aSysteme = q.correctionType !== 'manuel' && systeme !== null && systeme !== undefined;
        if (aSysteme && (!noteFormateur || q.teacherScore === systeme)) return 'Corrigée automatiquement';
        if (aSysteme) return 'Score automatique ajusté par votre évaluateur';
        return 'Score attribué par votre évaluateur';
    }

    /**
     * Les essais et ce qu'ils ont coûté. Seules les questions auto paient leurs essais
     * (Bareme.pointsAuto) ; ailleurs on donne le compte en disant qu'il est sans effet,
     * sans quoi l'apprenant cherche une pénalité qui n'existe pas. En Blind, le nombre de
     * clics ne dit rien : seule la réponse rendue a compté.
     */
    _texteEssais(q) {
        if (Bareme.estBlind(this.context?.chapter)) {
            return q.correctionType === 'auto' ? '🥽 Mode Blind : seule la réponse rendue compte' : '';
        }
        const essais = Number(q.attempts) || 0;
        if (!(essais > 0)) return '';
        const compte = `🔁 ${essais} essai${essais > 1 ? 's' : ''}`;

        if (q.correctionType !== 'auto') return `${compte}, sans effet sur la note`;
        if (q.isCorrect !== true) return `${compte}, sans trouver la réponse attendue`;
        if (essais === 1) return '🔁 Réussie au premier essai';

        const nbOptions = Bareme.nbOptions(q);
        const retrait = (Number(q.points) || 0) - Bareme.pointsAuto(q.points, essais, nbOptions);
        const parEssai = Bareme.penaliteParEssai(q.points, nbOptions);
        return `${compte} : pénalité d'essais −${this._nombre(retrait)} pt`
            + ` (${this._nombre(parEssai)} pt par essai en plus${nbOptions ? `, ${nbOptions} choix` : ''})`;
    }

    _buildCourses() {
        const courses = this.viewModel.questions.filter(q => q.isCourse);
        if (!courses.length) return '';
        return `<div class="scm-section-title">Cours</div>${courses.map(c => this._buildCourseCard(c)).join('')}`;
    }

    _buildCourseCard(course) {
        if (!course.isRequired) {
            return `<div class="scm-course-card"><span class="scm-course-name scm-muted">${this.escapeHtml(course.title || course.id)}</span><span class="scm-badge scm-neutral">Informatif</span></div>`;
        }
        const isRead = course.isCorrect === true;
        return `
        <div class="scm-course-card ${isRead ? '' : 'scm-err'}">
            <span class="scm-course-name">${this.escapeHtml(course.title || course.id)}</span>
            <span class="scm-badge ${isRead ? 'scm-ok' : 'scm-err'}">${isRead ? 'Lu' : 'Non lu'}</span>
        </div>`;
    }

    // =========================================================================
    // ÉVÉNEMENTS
    // =========================================================================

    _bindStudentEvents() {
        document.getElementById('scm-close-btn')
            ?.addEventListener('click', () => this.close());
        document.getElementById('student-correction-modal')
            ?.addEventListener('click', (e) => {
                if (e.target.id === 'student-correction-modal') this.close();
            });
    }

    // =========================================================================
    // DÉSACTIVATION DES MÉTHODES D'ÉCRITURE
    // =========================================================================

    saveAllCorrections()          {}
    applyTeacherInputsToChapter() {}
    calculateScoreLive()          {}
    updateGlobalSummary()         {}
    render()                      {}
}

window.studentCorrectionModal = new StudentCorrectionModal();
