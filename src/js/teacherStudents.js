/**
 * teacherStudents.js - Module dédié à la vue Apprenants
 * Affichage détaillé, filtres, suivi de progression par étudiant
 * Séparé de teacherSubmissions pour une meilleure maintenabilité
 */
class TeacherStudents {
    constructor(dashboard) {
        this.dashboard = dashboard;
        this.container = document.getElementById('students-content');
        this.students = [];
        this.allStudentsCount = 0;
        this.duplicatesCount = 0;
        this.activeCount = 0;
        this.progressCache = new Map(); // studentId -> progress (partagé sur un cycle load/render)
        this.init();
    }

    async init() {
        this.renderLoading();
        try {
            await this.loadStudents();
            await this.render();
        } catch (error) {
            console.error('[TeacherStudents] Erreur de chargement:', error);
            this.renderError();
        }

        document.addEventListener('click', () => {
            document.querySelectorAll('.chapter-actions-dropdown.active').forEach(menu => {
                menu.classList.remove('active');
            });
        });
    }

    async refresh() {
        this.progressCache.clear();
        try {
            await this.loadStudents();
            await this.render();
        } catch (error) {
            console.error('[TeacherStudents] Erreur de rafraîchissement:', error);
            this.renderError();
        }
    }

    renderLoading() {
        this.container.innerHTML = `
            <div class="students-loading">
                <div class="spinner"></div>
                <p>Chargement des apprenants…</p>
            </div>
        `;
    }

    renderError() {
        this.container.innerHTML = `
            <div class="students-error">
                <p>❌ Impossible de charger le suivi des apprenants.</p>
                <small>Vérifiez votre connexion au stockage puis réessayez.</small>
            </div>
        `;
    }

    // Lecture de la progression avec cache partagé (évite les relectures multiples)
    async getProgress(studentId) {
        if (!this.progressCache.has(studentId)) {
            this.progressCache.set(studentId, await this.dashboard.getStudentProgress(studentId));
        }
        return this.progressCache.get(studentId);
    }

    async loadStudents() {
        const allStudents = await this.dashboard.getStudents();
        this.allStudentsCount = allStudents.length;

        // Dédupliquer
        const uniqueStudents = new Map();
        allStudents.forEach(student => {
            if (!uniqueStudents.has(student.id)) {
                uniqueStudents.set(student.id, student);
            }
        });

        this.students = Array.from(uniqueStudents.values());
        this.duplicatesCount = this.allStudentsCount - this.students.length;

        // Tri alphabétique classe puis nom — appliqué une fois ici, préservé par les filtres
        // (filterStudents part toujours de [...this.students])
        this.students.sort((a, b) => {
            const classCompare = (a.class || '').localeCompare(b.class || '');
            if (classCompare !== 0) return classCompare;
            return (a.name || '').localeCompare(b.name || '');
        });

        // ✅ Charger toutes les progressions une seule fois (cache réutilisé par le rendu et les filtres)
        await Promise.all(this.students.map(student => this.getProgress(student.id)));

        // ✅ Déterminer les actifs à partir du cache (aucun appel réseau supplémentaire).
        // this.activeStudentIds sert aussi à afficher une pastille par élève (voir renderStudentsList).
        const now = new Date();
        const FIFTEEN_MINUTES = 15 * 60 * 1000;

        this.activeStudentIds = new Set(
            this.students.filter(student => {
                const progress = this.progressCache.get(student.id);
                let latestDate = null;
                Object.values(progress.chapters).forEach(chapter => {
                    if (chapter.updatedAt) {
                        const date = new Date(chapter.updatedAt);
                        if (!latestDate || date > latestDate) latestDate = date;
                    }
                });
                return latestDate && (now - latestDate < FIFTEEN_MINUTES);
            }).map(student => student.id)
        );
        this.activeCount = this.activeStudentIds.size;
    }

    async render() {
        const allClasses = [...new Set(this.students.map(s => s.class).filter(c => c))].sort();

        const activeStudentNames = this.students
            .filter(s => this.activeStudentIds.has(s.id))
            .map(s => s.name)
            .sort((a, b) => a.localeCompare(b));
        const activeTooltip = activeStudentNames.length > 0
            ? activeStudentNames.join(', ')
            : 'Aucun élève actif actuellement';

        let html = `
            <div class="section-header">
                <h2>👥 Suivi des apprenants</h2>
                <p>${this.students.length} apprenant(s) enregistré(s) - <span class="active-count-pill" title="${this.escapeHtml(activeTooltip)}">${this.activeCount} actif(s)</span>
                    ${this.duplicatesCount > 0 ?
                        `<span style="color: #e67e22; margin-left: 1rem;">⚠️ ${this.duplicatesCount} doublons masqués (voir console)</span>` :
                        ''}
                </p>
            </div>

            <div class="submissions-filters">
                <div class="filter-group">
                    <label for="filter-student-search">Recherche:</label>
                    <input type="text" id="filter-student-search" oninput="dashboard.modules.students.filterStudents()" placeholder="Rechercher un nom...">
                </div>
                <div class="filter-group">
                    <label for="filter-student-class">Classe:</label>
                    <select id="filter-student-class" onchange="dashboard.modules.students.filterStudents()">
                        <option value="all">Toutes</option>
                        ${allClasses.map(cls => `<option value="${cls}">${cls}</option>`).join('')}
                    </select>
                </div>
                <div class="filter-group">
                    <label for="filter-student-chapter">Chapitre:</label>
                    <select id="filter-student-chapter" onchange="dashboard.modules.students.filterStudents()">
                        <option value="all">Tous</option>
                        ${this.dashboard.chapters.map(ch => `<option value="${ch.id}">${ch.title}</option>`).join('')}
                    </select>
                </div>
                <div class="filter-group">
                    <label for="filter-student-status">Statut:</label>
                    <select id="filter-student-status" onchange="dashboard.modules.students.filterStudents()">
                        <option value="all">Tous</option>
                        <option value="validated">✅ Correction publiée</option>
                        <option value="returned_for_revision">🔄 À revoir</option>
                        <option value="submitted">📤 Rendu</option>
                        <option value="late_submitted">⚠️ Rendu en retard</option>
                        <option value="exam_in_progress">⛔ Examen en cours</option>
                        <option value="exam">📋 Mode examen</option>
                        <option value="blind">🥽 Mode blind</option>
                        <option value="atelier">🧾 Mode atelier AR</option>
                        <option value="in_progress">🟡 En cours</option>
                        <option value="not_started">⚪ Non commencé</option>
                        <option value="locked">🔒 Verrouillé</option>
                    </select>
                </div>
            </div>

            <div class="students-grid" id="students-grid">
        `;

        if (this.students.length === 0) {
            html += this.renderEmptyState(
                'Aucun apprenant enregistré',
                'La liste des apprenants sera affichée ici dès qu\'il y aura des connexions.'
            );
        } else {
            html += await this.renderStudentsList(this.students);
        }

        html += '</div>';
        // Les quatre filtres sont des champs du HTML qu'on vient de réécrire : sans cette
        // sauvegarde, ils repartaient à zéro et la liste réapparaissait entière. Or on
        // rafraîchit après CHAQUE action — enregistrer une appréciation, forcer un rendu,
        // renvoyer pour reprise —, si bien qu'on perdait son filtre à chaque geste et qu'il
        // fallait retrouver l'élève à la main. On les relit donc avant, on les repose après.
        const filtres = this._lireFiltres();
        this.container.innerHTML = html;
        this._reposerFiltres(filtres);
    }

    _lireFiltres() {
        const valeur = (id) => document.getElementById(id)?.value ?? null;
        return {
            recherche: valeur('filter-student-search'),
            classe: valeur('filter-student-class'),
            chapitre: valeur('filter-student-chapter'),
            statut: valeur('filter-student-status'),
        };
    }

    _reposerFiltres(filtres) {
        if (!filtres) return;
        const poser = (id, valeur) => {
            if (valeur === null || valeur === undefined) return false;
            const champ = document.getElementById(id);
            // Une option disparue (classe ou chapitre qui n'existe plus) ne se repose pas :
            // le select retomberait silencieusement sur « Tous ».
            if (!champ || (champ.tagName === 'SELECT' && !champ.querySelector(`option[value="${CSS.escape(valeur)}"]`))) return false;
            champ.value = valeur;
            return champ.value !== '' && champ.value !== 'all';
        };
        let filtrant = false;
        filtrant = poser('filter-student-search', filtres.recherche) || filtrant;
        filtrant = poser('filter-student-class', filtres.classe) || filtrant;
        filtrant = poser('filter-student-chapter', filtres.chapitre) || filtrant;
        filtrant = poser('filter-student-status', filtres.statut) || filtrant;
        // Reposer les valeurs ne suffit pas : c'est filterStudents qui redessine la grille.
        // On ne la rappelle que si un filtre restreint réellement l'affichage — sinon on
        // referait tout le rendu pour rien.
        if (filtrant) this.filterStudents();
    }

    renderEmptyState(message, hint) {
        return `
            <div class="empty-submissions">
                <p>📋 ${message}</p>
                <small>${hint}</small>
            </div>
        `;
    }

    async renderStudentsList(students) {
        if (students.length === 0) {
            return this.renderEmptyState('Aucun résultat pour ces filtres', 'Essayez de modifier ou réinitialiser les filtres ci-dessus.');
        }

        // ✅ Progressions déjà disponibles dans le cache partagé (chargées par loadStudents/refresh)
        await Promise.all(students.map(student => this.getProgress(student.id)));

        // Récupérer les filtres une seule fois
        const chapterSelect = document.getElementById('filter-student-chapter');
        const selectedChapterId = chapterSelect ? chapterSelect.value : 'all';
        const statusSelect = document.getElementById('filter-student-status');
        const selectedStatus = statusSelect ? statusSelect.value : 'all';

        // Construire le HTML sans nouveaux appels réseau
        let html = '';

        for (const student of students) {
            const progress = this.progressCache.get(student.id) || { chapters: {} };

            // Dernière activité (calculée sans appel réseau si getLastActivity est synchrone)
            const lastActivity = this.getLastActivity(progress);

            // Ne montrer, dans la carte de cet élève, que les chapitres qui correspondent aux
            // filtres actifs (chapitre précis et/ou statut) — au lieu d'afficher systématiquement
            // les 4 chapitres même quand un filtre ne concerne qu'un seul d'entre eux.
            const visibleChapters = this.dashboard.chapters.filter(chapter => {
                if (selectedChapterId !== 'all' && chapter.id !== selectedChapterId) return false;
                if (selectedStatus !== 'all') {
                    const chapterData = progress.chapters[chapter.id] || { completed: false, score: 0 };
                    const state = getChapterBadgeState(chapterData, chapter, student.id);
                    if (!matchesStatus(state, selectedStatus)) return false;
                }
                return true;
            });
            
            html += `
                <div class="student-card">
                    <div class="student-header">
                        <h4>${this.escapeHtml(student.name)}</h4>
                        <span class="student-class">${this.escapeHtml(student.class || 'Non spécifié')}</span>
                    </div>
                    
                    <div class="student-stats">
                        <div class="stat-row">
                            <span>Dernière activité</span>
                            <span>${this.activeStudentIds.has(student.id) ? '<span class="active-dot" title="Actif actuellement"></span>' : ''}${lastActivity}</span>
                        </div>
                    </div>

                    <div class="chapter-list">
                        <ul>
            `;
            
            for (const chapter of visibleChapters) {
                const chapterData = progress.chapters[chapter.id] || { completed: false, score: 0 };
                const state = getChapterBadgeState(chapterData, chapter, student.id);
                const hasStarted = state.status !== 'not_started';
                // 🔁 Entraînement (mode effectif) : neutre — ni avancement, ni actions, ni appréciation
                // au fil de l'eau, ni réponses à voir : l'apprenant le rejoue, rien n'est enregistré.
                const entrainement = state.mode === 'entrainement';
                // Recompté, jamais lu dans le champ stocké : le badge juste à côté, lui,
                // a toujours recompté, et les deux se contredisaient (« 📤 Rendu » et
                // « 0 % » sur la même ligne). Voir compterAvancement dans progressManager.js.
                const percent = window.ProgressManager.pourcentageAvancement(chapterData, chapter);
                const titleEscaped = this.escapeHtml(chapter.title);
                // La date limite de l'élève, ou son rendu (core/echeances.js) : la phrase au survol du
                // badge, et le badge dit le retard d'une copie pas rendue à la date passée. `chapter`
                // est l'objet fusionné de dashboard.chapters : datesEleves y est.
                const echeance = window.Echeances ? window.Echeances.decrire(chapterData, chapter, student.id) : null;
                const badgeTitre = echeance ? ` title="${this.escapeHtml(echeance.texte)}"` : '';
                // Une copie en retard déjà corrigée s'affiche « À publier » : le retard y reste dit.
                const retardMasque = echeance && echeance.enRetard && !/retard/i.test(state.label);
                const badgeCouleur = echeance && (echeance.depassee || retardMasque) ? 'warning' : state.color;
                const badgeSuffixe = echeance && echeance.depassee ? ' · ⏰ en retard' : (retardMasque ? ' · ⚠️ rendu en retard' : '');

                html += `
                    <li class="chapter-progress-item status-border-${state.color}">
                        <div class="chapter-progress-item-title" title="${titleEscaped}">
                            ${titleEscaped}
                        </div>
                        <div class="chapter-progress-item-percent${hasStarted && !entrainement ? '' : ' is-neutral'}">
                            ${entrainement ? '' : `${percent}%`}
                        </div>
                        <div class="chapter-progress-item-row">
                            <div class="chapter-progress-item-left">
                                <span class="status-badge status-${badgeCouleur}"${badgeTitre}>${state.icon} ${state.label}${badgeSuffixe}</span>

                                ${entrainement ? '' : `<div class="chapter-actions-menu">
                                    <button class="btn-chapter-actions" onclick="dashboard.modules.students.toggleChapterActionsMenu(event, '${student.id}', '${chapter.id}')" title="Actions formateur">
                                        ✏️
                                    </button>
                                    <div class="chapter-actions-dropdown" id="actions-menu-${student.id}-${chapter.id}">
                                    </div>
                                </div>`}
                            </div>

                            ${hasStarted && !entrainement && typeof chapterData.noteAttribuee === 'number' ? `
                            <span class="chapter-progress-item-score">
                                📝 ${chapterData.noteAttribuee}/20
                            </span>
                            ` : ''}

                            ${entrainement ? '' : `<button class="btn-chapter-comment" onclick="dashboard.modules.students.editChapterPenaltyComment('${student.id}', '${chapter.id}', event)" title="Appréciation suivi / bonus / pénalité — modifiable au fil de l'eau">
                                🎯
                            </button>

                            <button class="btn-view-student${hasStarted ? '' : ' is-neutral'}" onclick="dashboard.showStudentChapterView('${student.id}', '${chapter.id}')" title="Voir les réponses de l'apprenant">
                                👁️
                            </button>`}
                        </div>
                    </li>
                `;
            }
            
            html += `
                        </ul>
                    </div>
                </div>
            `;
        }
        
        return html;
    }

    escapeHtml(text) {
        if (!text) return '';
        const div = document.createElement('div');
        div.textContent = text;
        return div.innerHTML;
    }

    getLastActivity(progress) {
        let latestDate = null;
        
        // ✅ Utiliser updatedAt qui est mis à jour à CHAQUE action dans progressManager
        Object.values(progress.chapters).forEach(chapter => {
            if (chapter.updatedAt) {
                const date = new Date(chapter.updatedAt);
                if (!latestDate || date > latestDate) {
                    latestDate = date;
                }
            }
        });

        if (!latestDate) return 'Jamais';
        
        const now = new Date();
        const diffMs = now - latestDate;
        const diffMins = Math.round(diffMs / 60000);
        const diffHours = Math.round(diffMs / 3600000);
        const diffDays = Math.round(diffMs / 86400000);
        
        if (diffMins < 60) return `Il y a ${diffMins} min`;
        if (diffHours < 24) return `Il y a ${diffHours}h`;
        if (diffDays < 7) return `Il y a ${diffDays}j`;
        
        return latestDate.toLocaleDateString('fr-FR');
    }

    showStudentChapterDetails(studentId, chapterId) {
        alert(`Détails du chapitre ${chapterId} pour l'apprenant ${studentId} - Fonctionnalité à implémenter`);
    }

    async filterStudents() {
        const grid = document.getElementById('students-grid');
        try {
            const searchFilter = document.getElementById('filter-student-search').value.toLowerCase().trim();
            const classFilter = document.getElementById('filter-student-class').value;
            const chapterFilter = document.getElementById('filter-student-chapter').value;
            const statusFilter = document.getElementById('filter-student-status').value;

            let filtered = [...this.students];

            if (classFilter !== 'all') {
                filtered = filtered.filter(s => s.class === classFilter);
            }

            if (searchFilter !== '') {
                filtered = filtered.filter(s =>
                    s.name.toLowerCase().includes(searchFilter) ||
                    s.id.toLowerCase().includes(searchFilter)
                );
            }

            if (statusFilter !== 'all' || chapterFilter !== 'all') {
                // Progressions déjà en cache (chargées par loadStudents) : aucun nouvel appel réseau
                for (let i = filtered.length - 1; i >= 0; i--) {
                    const student = filtered[i];
                    const progress = await this.getProgress(student.id);

                    // CAS 1 : un chapitre spécifique sélectionné
                    if (chapterFilter !== 'all') {
                        const chapterConfig = this.dashboard.chapters.find(c => c.id === chapterFilter);
                        const chapterData = progress.chapters[chapterFilter] || {};
                        const state = getChapterBadgeState(chapterData, chapterConfig, student.id);

                        const match = statusFilter === 'all' || matchesStatus(state, statusFilter);
                        if (!match) filtered.splice(i, 1);

                    // CAS 2 : tous les chapitres
                    } else {
                        const hasAtLeastOneMatch = this.dashboard.chapters.some(chapter => {
                            const chapterData = progress.chapters[chapter.id] || {};
                            const state = getChapterBadgeState(chapterData, chapter, student.id);
                            return matchesStatus(state, statusFilter);
                        });

                        if (!hasAtLeastOneMatch) filtered.splice(i, 1);
                    }
                }
            }

            grid.innerHTML = await this.renderStudentsList(filtered);
        } catch (error) {
            console.error('[TeacherStudents] Erreur de filtrage:', error);
            if (grid) grid.innerHTML = this.renderEmptyState('Erreur lors du filtrage', 'Réessayez ou rechargez la page.');
        }
    }

    toggleChapterActionsMenu(event, studentId, chapterId) {
        event.stopPropagation();
        
        // Fermer tous les autres menus ouverts
        document.querySelectorAll('.chapter-actions-dropdown.active').forEach(menu => {
            if (menu.id !== `actions-menu-${studentId}-${chapterId}`) {
                menu.classList.remove('active');
            }
        });

        const menu = document.getElementById(`actions-menu-${studentId}-${chapterId}`);
        menu.classList.toggle('active');
        
        if (menu.classList.contains('active')) {
            this._orienterMenuActions(menu, event.currentTarget);
            this.populateChapterActionsMenu(menu, studentId, chapterId);
        }
    }

    /**
     * Choisit le côté vers lequel le menu s'ouvre : celui où il y a le plus de place.
     *
     * Plus d'espace à droite du bouton qu'à sa gauche, et le menu s'aligne sur le bord
     * GAUCHE du bouton pour se déployer vers la droite ; sinon il fait l'inverse. Sans
     * ce choix, il pendait toujours vers la gauche depuis un bouton déjà situé à gauche
     * de la ligne, et sortait de la fenêtre sur une carte collée au bord — au zoom en
     * particulier, où la grille retombe sur une seule colonne.
     *
     * On ne calcule aucune coordonnée : le menu reste ancré à son bouton en position
     * absolue, et on ne bascule que l'arête alignée. Il suit donc sa carte en toutes
     * circonstances, y compris sous le `transform` de `.student-card:hover`.
     */
    _orienterMenuActions(menu, bouton) {
        if (!menu || !bouton) return;
        const cadre = bouton.getBoundingClientRect();
        const versLaDroite = (window.innerWidth - cadre.right) >= cadre.left;
        menu.classList.toggle('ouvre-a-droite', versLaDroite);
        menu.classList.toggle('ouvre-a-gauche', !versLaDroite);
    }

    async populateChapterActionsMenu(menu, studentId, chapterId) {
        const progress = await this.dashboard.getStudentProgress(studentId);
        const chapterData = progress.chapters[chapterId] || {};
        const chapterConfig = this.dashboard.chapters.find(c => String(c.id) === String(chapterId));

        const state = getChapterBadgeState(chapterData, chapterConfig, studentId);

        let html = '';

        // Le verrou : celui du chapitre par défaut, une exception pour cet élève l'emporte
        // (verrousEleves, 06/11/2026 — un parcours sert plusieurs classes). Jamais figé.
        const propres = (chapterConfig && chapterConfig.verrousEleves) || {};
        const aException = Object.prototype.hasOwnProperty.call(propres, studentId);
        const ferme = verrouPourEleve(chapterConfig, studentId);
        const verrouChapitre = !!(chapterConfig && chapterConfig.locked === true);
        html += ferme
            ? `<button class="success" onclick="dashboard.modules.students.setStudentLock('${studentId}', '${chapterId}', false)">🔓 Déverrouiller pour cet élève</button>`
            : `<button class="warning" onclick="dashboard.modules.students.setStudentLock('${studentId}', '${chapterId}', true)">🔒 Verrouiller pour cet élève</button>`;
        if (aException) {
            html += `<button onclick="dashboard.modules.students.setStudentLock('${studentId}', '${chapterId}', null)">↺ Comme le chapitre (${verrouChapitre ? '🔒 verrouillé' : '🔓 déverrouillé'})</button>`;
        }

        // Modifier la date limite individuelle de cet élève (figée à son démarrage) —
        // uniquement pertinent s'il a déjà commencé le chapitre.
        if (chapterData.frozenAt) {
            html += `
                <button onclick="dashboard.modules.students.changeStudentDeadline('${studentId}', '${chapterId}')">
                    📅 Modifier sa date limite
                </button>
            `;
        }

        // Validé définitivement
        if (state.status === 'validated') {
            html += `
                <button onclick="dashboard.modules.students.reopenApproved('${studentId}', '${chapterId}')">
                    ✏️ Rouvrir pour modification
                </button>
                <button class="warning" onclick="dashboard.modules.students.returnApprovedForRevision('${studentId}', '${chapterId}')">
                    🔄 Renvoyer pour reprise
                </button>
            `;
        }
        // Rendu (en attente)
        else if (state.status === 'submitted' || state.status === 'late_submitted') {
            html += `
                <button onclick="dashboard.openCorrectionModal('${studentId}', '${chapterId}')">
                    ✏️ Ouvrir la correction
                </button>
                <button class="warning" onclick="dashboard.modules.students.returnForReview('${studentId}', '${chapterId}')">
                    🔄 Renvoyer pour reprise
                </button>
            `;
        }

        // Retourné pour reprise
        else if (state.status === 'returned_for_revision') {
            html += `
                <button class="success" onclick="dashboard.modules.students.forceSubmit('${studentId}', '${chapterId}')">
                    ✅ Forcer comme rendu
                </button>
            `;
        }

        // En cours / Non commencé / Examen
        else {
            html += `
                <button class="success" onclick="dashboard.modules.students.forceSubmit('${studentId}', '${chapterId}')">
                    ✅ Forcer comme rendu
                </button>
            `;
        }

        // Blind, Millionnaire : le compteur d'essais gonfle vite (en Millionnaire, quitter le
        // chapitre compte comme une tentative). Il n'y a rien à remettre plus bas à la 1re.
        if (Bareme.reglesTentatives(chapterData).tentative > 1) {
            html += `
                <button class="warning" onclick="dashboard.modules.students.resetAttemptCounter('${studentId}', '${chapterId}')">
                    🔁 Réinitialiser le compteur d'essais
                </button>
            `;
        }

        // Repartir de zéro sur CE chapitre, quel que soit son statut : réponses, tentatives,
        // contexte figé. Rien à effacer tant que l'apprenant n'a pas d'entrée de chapitre.
        if (progress.chapters[chapterId]) {
            html += `
                <button class="danger" onclick="dashboard.modules.students.resetChapter('${studentId}', '${chapterId}')">
                    ❌ Réinitialiser complètement
                </button>
            `;
        }

        menu.innerHTML = html;
    }
    // Rafraîchit également le badge "Rendus à corriger"
    async _refreshSubmissionsBadge() {
        if (this.dashboard.modules.submissions && typeof this.dashboard.modules.submissions.refresh === 'function') {
            await this.dashboard.modules.submissions.refresh();
        }
    }

    /**
     * L'exception de verrou de CET élève : true (fermé), false (ouvert), null (comme le chapitre).
     * Écrite dans chapter_config.verrousEleves, que XPro lit et écrit aussi (datesLimitesParcours.js).
     * Ne touche jamais sa progression : le verrou se lit en direct (verrouPourEleve).
     */
    async setStudentLock(studentId, chapterId, valeur) {
        const configChapitre = await this.dashboard.getChapterConfig(chapterId);
        const verrousEleves = { ...(configChapitre.verrousEleves || {}) };
        if (valeur === true || valeur === false) verrousEleves[studentId] = valeur;
        else delete verrousEleves[studentId];
        await this.dashboard.updateChapterConfig(chapterId, { verrousEleves });
        // dashboard.chapters porte la fusion cours.json + chapter_config que lisent les badges.
        const enMemoire = (this.dashboard.chapters || []).find(c => String(c.id) === String(chapterId));
        if (enMemoire) enMemoire.verrousEleves = verrousEleves;
        this.refresh();
    }

    async forceSubmit(studentId, chapterId) {
        if (!await confirm('Confirmer que cette copie est considérée comme rendue ?')) return;
        // Un rendu forcé est un rendu : en Examen, les essais reviennent à 1 comme quand
        // l'apprenant rend lui-même (19/11/2026, ramenerEssaisExamen).
        await this.dashboard.updateSubmissionStatus(studentId, chapterId, 'submitted', { rendu: true });
        this.refresh();
        await this._refreshSubmissionsBadge();
    }

    async returnForReview(studentId, chapterId) {
        if (!await confirm('Renvoyer cette copie à l\'apprenant pour reprise ?')) return;
        await this.dashboard.updateSubmissionStatus(studentId, chapterId, 'returned_for_revision');
        this.refresh();
        await this._refreshSubmissionsBadge();
    }

    async validateFinal(studentId, chapterId) {
        if (!await confirm('Publier la correction de cette copie ?')) return;
        await this.dashboard.updateSubmissionStatus(studentId, chapterId, 'validated');
        this.refresh();
        await this._refreshSubmissionsBadge();
    }

    async reopenForCorrection(studentId, chapterId) {
        if (!await confirm('Rouvrir cette copie pour correction ?')) return;
        await this.dashboard.updateSubmissionStatus(studentId, chapterId, 'submitted');
        this.refresh();
        await this._refreshSubmissionsBadge();
    }

    async reopenApproved(studentId, chapterId) {
        if (!await confirm('Rouvrir cette correction publiée pour modification ?')) return;
        
        const slug = window.currentParcoursSlug;
        if (!slug) return;
        
        const progress = await this.dashboard.getStudentProgress(studentId);
        const chapter = progress.chapters[chapterId];
        
        if (chapter) {
            delete chapter.correctionStatus;
            // 'in_progress' n'existe dans aucun lecteur de statut : la copie rouverte
            // repart de « pas encore rendue », que l'apprenant peut re-rendre.
            ProgressManager.setSubmissionStatus(chapter, 'not_submitted');
            chapter.updatedAt = new Date().toISOString();
            
            const key = `${slug}:${studentId}:student_${studentId}_progress`;
            await storage.set(key, progress);
            alert('✅ Chapitre rouvert ! Il repasse en statut "En cours"');
            this.refresh();
            await this._refreshSubmissionsBadge();
        }
    }

    async returnApprovedForRevision(studentId, chapterId) {
        if (!await confirm('Renvoyer à l\'apprenant, pour reprise, ce chapitre dont la correction est publiée ?')) return;
        
        const slug = window.currentParcoursSlug;
        if (!slug) return;
        
        const progress = await this.dashboard.getStudentProgress(studentId);
        const chapter = progress.chapters[chapterId];
        
        if (chapter) {
            delete chapter.correctionStatus;
            // Le setter efface validatedAt : sans cela le chapitre reviendrait à
            // « validé » au premier recalcul, et la reprise serait sans effet.
            ProgressManager.setSubmissionStatus(chapter, 'returned_for_revision');
            chapter.updatedAt = new Date().toISOString();
            
            const key = `${slug}:${studentId}:student_${studentId}_progress`;
            await storage.set(key, progress);
            alert('🔄 Chapitre renvoyé pour reprise !');
            this.refresh();
            await this._refreshSubmissionsBadge();
        }
    }

    async resetChapter(studentId, chapterId) {
        if (!await confirm('⚠️ ÊTES VOUS SÛR ? Ceci effacera COMPLETEMENT toutes les réponses et le progrès de l\'apprenant sur ce chapitre. Cette action est irréversible.\n\nSi le chapitre tire ses questions au hasard, un nouveau tirage sera fait.')) return;
        
        const slug = window.currentParcoursSlug;
        if (!slug) return;
        
        const progress = await this.dashboard.getStudentProgress(studentId);
        // Sans sa config, initChapter poserait un chapitre à zéro question : l'apprenant
        // qui le referait resterait bloqué à 0 % d'avancement, faute de dénominateur.
        // Mieux vaut ne rien effacer du tout.
        const chapterConfig = this.dashboard.chapters.find(c => String(c.id) === String(chapterId));
        if (!chapterConfig) {
            alert('❌ Chapitre introuvable dans ce parcours : rien n\'a été réinitialisé.');
            return;
        }

        // Réinitialiser complètement le chapitre (même structure qu'un chapitre jamais commencé)
        progress.chapters[chapterId] = window.ProgressManager.initChapter(chapterConfig, studentId);

        const key = `${slug}:${studentId}:student_${studentId}_progress`;
        await storage.set(key, progress);
        alert('✅ Chapitre réinitialisé complètement !');
        this.refresh();
        await this._refreshSubmissionsBadge();
    }

    /**
     * Remet le compteur d'essais (`chapter.tentative`) à une valeur plus basse.
     *
     * Les tentatives archivées de rang ≥ N sont supprimées : repartir de N pardonne ces
     * essais, et deux tentatives ne doivent pas porter le même numéro. Celles de rang < N
     * restent, car c'est sur elles que se lit le plancher et la « meilleure note ».
     *
     * Ne touche ni à `updatedAt` (il appartient à l'apprenant), ni à `frozen*`, ni au
     * statut de rendu : l'entrée du chapitre existe déjà, on n'y retouche que le compteur.
     * Une correction déjà enregistrée garde son bonus/pénalité figé — seule une correction
     * rouverte reprend la proposition recalculée.
     */
    async resetAttemptCounter(studentId, chapterId) {
        document.querySelectorAll('.chapter-actions-dropdown.active').forEach(el => el.classList.remove('active'));

        const slug = window.currentParcoursSlug;
        if (!slug) return;

        // Lecture à froid, pour ne pas écraser ce que l'apprenant vient d'enregistrer.
        const fresh = await this.dashboard.getStudentProgress(studentId);
        const chapter = fresh.chapters?.[chapterId];
        if (!chapter) return;

        const actuelle = Bareme.reglesTentatives(chapter).tentative;
        if (actuelle <= 1) {
            alert('Ce chapitre en est à sa première tentative : il n\'y a rien à remettre plus bas.');
            return;
        }

        const saisie = await window.prompt(
            `Compteur d'essais actuel : tentative n°${actuelle}.\n` +
            `Nouveau numéro de tentative (de 1 à ${actuelle - 1}) :`,
            String(actuelle - 1)
        );
        if (saisie === null) return; // annulé

        const nouvelle = Number(String(saisie).trim());
        if (!Number.isInteger(nouvelle) || nouvelle < 1 || nouvelle >= actuelle) {
            alert(`❌ Valeur invalide : entrez un entier de 1 à ${actuelle - 1}.`);
            return;
        }

        const archives = chapter.tentativesPassees || [];
        const aEffacer = archives.filter(t => t.tentative >= nouvelle).length;
        const correctionPubliee = chapter.submissionStatus === 'validated';
        if (!await confirm(
            `Remettre le compteur d'essais à la tentative n°${nouvelle} (au lieu de n°${actuelle}) ?\n\n` +
            (aEffacer ? `${aEffacer} tentative${aEffacer > 1 ? 's' : ''} archivée${aEffacer > 1 ? 's' : ''} de rang ${nouvelle} ou plus ` +
                        `ser${aEffacer > 1 ? 'ont' : 'a'} effacée${aEffacer > 1 ? 's' : ''}.\n` : '') +
            (correctionPubliee ? 'La correction est déjà publiée : sa note n\'est pas recalculée (rouvrez-la pour cela).\n' : '')
        )) return;

        if (nouvelle <= 1) delete chapter.tentative; else chapter.tentative = nouvelle;
        chapter.tentativesPassees = archives.filter(t => t.tentative < nouvelle);
        delete chapter.tentativeRetenue;

        const key = `${slug}:${studentId}:student_${studentId}_progress`;
        await storage.set(key, fresh);
        this.progressCache.set(studentId, fresh);
        alert(`✅ Compteur remis à la tentative n°${nouvelle}.`);
        this.refresh();
        await this._refreshSubmissionsBadge();
    }

    // Formate une date ISO en "AAAA-MM-JJ HH" (heure locale), pour pré-remplir le prompt
    _formatDeadlineForPrompt(isoString) {
        const d = new Date(isoString);
        const pad = n => String(n).padStart(2, '0');
        return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${d.getHours()}`;
    }

    async changeStudentDeadline(studentId, chapterId) {
        const slug = window.currentParcoursSlug;
        if (!slug) return;

        const progress = await this.dashboard.getStudentProgress(studentId);
        const chapter = progress.chapters[chapterId];
        if (!chapter) return;

        const current = (chapter.frozenDateLimitEnabled && chapter.frozenEndDate)
            ? this._formatDeadlineForPrompt(chapter.frozenEndDate)
            : '';

        const input = await window.prompt(
            'Date limite individuelle pour cet élève (format AAAA-MM-JJ HH, ex: 2026-08-15 18).\nLaisser vide pour lui retirer toute date limite personnelle.',
            current
        );
        if (input === null) return; // annulé

        const trimmed = input.trim();
        if (trimmed === '') {
            chapter.frozenDateLimitEnabled = false;
            chapter.frozenEndDate = null;
        } else {
            const match = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})\s+(\d{1,2})$/);
            if (!match) {
                alert('❌ Format invalide. Utilisez AAAA-MM-JJ HH, par exemple 2026-08-15 18.');
                return;
            }
            const [, year, month, day, hour] = match;
            const newEndDate = new Date(Number(year), Number(month) - 1, Number(day), Number(hour), 0, 0, 0);
            chapter.frozenDateLimitEnabled = true;
            chapter.frozenEndDate = newEndDate.toISOString();
        }
        // Copie déjà rendue : son retard se rejuge sur la nouvelle date (06/11/2026).
        const retardRejuge = window.ProgressManager.rejugerRetard(chapter, chapter.frozenDateLimitEnabled ? chapter.frozenEndDate : null);

        const key = `${slug}:${studentId}:student_${studentId}_progress`;
        await storage.set(key, progress);
        // La même date dans chapter_config.datesEleves, que lit XSpro pour le journal des
        // activités (prochaine échéance) : sans elle, le site et XSpro se contrediraient.
        const configChapitre = await this.dashboard.getChapterConfig(chapterId);
        await this.dashboard.updateChapterConfig(chapterId, {
            datesEleves: {
                ...(configChapitre.datesEleves || {}),
                [studentId]: chapter.frozenDateLimitEnabled ? chapter.frozenEndDate : null
            }
        });
        alert('✅ Date limite individuelle mise à jour pour cet élève.'
            + (retardRejuge ? (chapter.submissionStatus === 'late_submitted'
                ? '\n⚠️ Sa copie, rendue après cette date, passe en « Rendu en retard ».'
                : '\n📤 Sa copie, rendue avant cette date, n\'est plus en retard.') : ''));
        this.refresh();
    }

    // ---------------------------------------------------------------------
    // APPRÉCIATION BONUS / PÉNALITÉ « AU FIL DE L'EAU »
    // ---------------------------------------------------------------------
    // Ouvre une mini-fenêtre modale (exclusive) pour lire/écrire
    // `chapter.coursePenaltyComment` à n'importe quel moment (avant comme après le
    // rendu, quel que soit le mode). Une seule modale ouverte à la fois. La sauvegarde
    // se fait sur une relecture À FROID de la progression (même pattern que
    // updateSubmissionStatus) pour ne pas écraser une écriture récente de
    // l'apprenant pendant que le formateur rédige.
    //
    // POURQUOI CE CHAMP, ET PAS `globalComment`. C'est ici qu'on note ce qui se suit
    // séance après séance — assiduité, retards, entraide — et c'est cette appréciation
    // que XSpro reporte dans le suivi de l'élève. L'appréciation GÉNÉRALE, elle, est un
    // bilan de fin de chapitre : elle se rédige au moment de corriger (modal de
    // correction, ou correction en salle), pas au fil de l'eau.
    //
    // Aucune garde de statut, volontairement : cette appréciation n'entre pas dans le
    // calcul de la note, donc l'écrire ne défait aucune validation et ne change aucun
    // statut. C'est ce qui la distingue d'une correction.
    async editChapterPenaltyComment(studentId, chapterId, event) {
        if (event) event.stopPropagation();

        // Une seule modale à la fois : fermer les autres avant d'en ouvrir une.
        document.getElementById('chapter-comment-modal')?.remove();
        document.querySelectorAll('.chapter-actions-dropdown.active').forEach(el => el.classList.remove('active'));

        const slug = window.currentParcoursSlug;
        if (!slug) return;

        const student = this.students.find(s => s.id === studentId);
        const chapterConfig = this.dashboard.chapters.find(c => String(c.id) === String(chapterId));

        // Lecture à froid au moment de l'OUVERTURE, uniquement pour pré-remplir.
        const progress = await this.dashboard.getStudentProgress(studentId);
        const chapter = progress.chapters?.[chapterId] || {};

        const overlay = document.createElement('div');
        overlay.id = 'chapter-comment-modal';
        overlay.className = 'modal-overlay';
        overlay.innerHTML = `
            <div class="modal-content chapter-comment-modal-content">
                <div class="modal-header">
                    <h3>🎯 Appréciation suivi / bonus / pénalité</h3>
                    <button type="button" class="close-btn btn-cancel">&times;</button>
                </div>
                <div class="modal-body">
                    <p class="chapter-comment-modal-subtitle">
                        ${this.escapeHtml(student?.name || studentId)} — ${this.escapeHtml(chapterConfig?.title || chapterId)}
                    </p>
                    <textarea rows="5" placeholder="Assiduité, retards, entraide… — l'appréciation qui suit le comportement au fil des séances">${this.escapeHtml(chapter.coursePenaltyComment || '')}</textarea>
                    <p class="chapter-comment-modal-subtitle">Un bloc ⟦Auto : …⟧ est le texte écrit par le code (tentatives) : il est réécrit à la correction. Le reste est à vous ; effacez les ⟦ ⟧ pour garder le texte tel quel.</p>
                    <div class="chapter-comment-editor-actions">
                        <button type="button" class="btn btn-secondary btn-cancel">Annuler</button>
                        <button type="button" class="btn btn-primary btn-save" disabled>Enregistrer</button>
                    </div>
                </div>
            </div>
        `;

        const closeModal = () => overlay.remove();
        // Exclusive : un clic en dehors du contenu ferme sans sauvegarder (comme Annuler).
        overlay.addEventListener('click', (e) => {
            if (e.target === overlay) closeModal();
        });
        const onKeydown = (e) => {
            if (e.key === 'Escape') closeModal();
        };
        document.addEventListener('keydown', onKeydown, { once: true });

        overlay.querySelectorAll('.btn-cancel').forEach(btn => btn.addEventListener('click', closeModal));

        const textarea = overlay.querySelector('textarea');
        const saveBtn = overlay.querySelector('.btn-save');
        const initialValue = textarea.value;
        textarea.addEventListener('input', () => {
            saveBtn.disabled = (textarea.value === initialValue);
        });
        saveBtn.addEventListener('click', async () => {
            const value = textarea.value.trim();

            // Relecture À FROID juste avant l'écriture : la fenêtre pendant laquelle
            // une écriture de l'apprenant pourrait être écrasée est minimale.
            const fresh = await this.dashboard.getStudentProgress(studentId);
            if (!fresh.chapters) fresh.chapters = {};
            // ENTRÉE COMPLÈTE, AVEC SES COMPTEURS. L'entrée creuse d'avant (sans
            // `progressItemCount`) condamnait l'avancement du chapitre à 0 % : le
            // dénominateur manquait à tous les recalculs suivants, et personne ne le
            // reposait jamais. L'apprenant pouvait répondre à tout puis rendre sa copie,
            // sa carte affichait « 📤 Rendu — 0 % ».
            let target = fresh.chapters[chapterId];
            if (!target) {
                if (!chapterConfig) {
                    alert('❌ Chapitre introuvable dans ce parcours : appréciation non enregistrée.');
                    return;
                }
                target = fresh.chapters[chapterId] = window.ProgressManager.initChapter(chapterConfig);
                // Écrire une appréciation n'est pas démarrer le chapitre : le mode et la date
                // limite restent à figer au premier accès de l'apprenant (ensureChapterInitialized).
                window.ProgressManager.degelerContexteChapitre(target);
            }
            target.coursePenaltyComment = value;
            // `updatedAt` N'EST PAS TOUCHÉ. Cette date est réservée aux actions de
            // l'APPRENANT — c'est d'elle que la colonne « Dernière activité » est tirée
            // (cf. la même règle dans teacherDashboard.updateSubmissionStatus). L'écrire
            // ici faisait passer une saisie du formateur pour du travail de l'élève.

            const key = `${slug}:${studentId}:student_${studentId}_progress`;
            await storage.set(key, fresh);
            this.progressCache.set(studentId, fresh);
            closeModal();
            this.refresh();
        });

        document.body.appendChild(overlay);
        textarea.focus();
    }
}
