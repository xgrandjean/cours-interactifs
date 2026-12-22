export class ChapterRenderer {

    // jeton : celui de l'élève connecté, pour lire sa date limite propre (datesEleves).
    // storageConfigFournie : chapter_config déjà lu par l'appelant (index.js), pour ne pas le relire.
    async render(chapters, progress, computeState, jeton = null, storageConfigFournie = null) {
        const container = document.querySelector('.chapters');

        container.innerHTML = chapters.map(c =>
            this.generateChapterCardHTML(c)
        ).join('');

        this.attachEvents(container);

        // ✅ Récupérer le slug du parcours
        const slug = window.currentParcoursSlug || (window.Parcours ? Parcours.slug : null);
        let storageConfig = storageConfigFournie || {};
        if (!storageConfigFournie && slug) {
            storageConfig = await storage.get(`${slug}:config:chapter_config`) || {};
        }

        for (const chapter of chapters) {
            const chapterProgress = progress.chapters?.[chapter.id] || {};
            const finalConfig = {
                ...chapter,
                ...(storageConfig[chapter.id] || {})
            };
            
            const state = computeState(chapterProgress, finalConfig, jeton);

            this.updateChapterCard(chapter.id, state, chapterProgress, finalConfig, jeton);
        }
    }

    // La date limite de CET élève : celle figée quand il a ouvert le chapitre (initChapter,
    // progressManager.js) ; avant, sa date propre posée à l'attribution (datesEleves), sinon le
    // modèle du chapitre. null : pas de date limite. La règle vit dans core/echeances.js, que les
    // vues du formateur emploient aussi.
    echeanceDuChapitre(chapterProgress, config, jeton) {
        return window.Echeances ? window.Echeances.dateLimite(chapterProgress, config, jeton) : null;
    }
    attachEvents(container) {
        container.querySelectorAll('.details-btn').forEach(btn => {
            btn.addEventListener('click', () => {
                window.showChapterDetails(btn.dataset.id);
            });
        });

        container.querySelectorAll('.btn-primary').forEach(btn => {
            btn.addEventListener('click', () => {
                window.navigateToChapter(btn.dataset.href);
            });
        });
    }

    updateChapterCard(chapterId, state, chapterProgress = {}, chapterConfig = {}, jeton = null) {
        const fill = document.getElementById(`progress-fill-${chapterId}`);
        const value = document.getElementById(`progress-value-${chapterId}`);
        const grade = document.getElementById(`chapter-grade-${chapterId}`);
        const status = document.getElementById(`chapter-${chapterId}-status`);
        const btn = document.querySelector(`.chapter-card[data-chapter="${chapterId}"] .details-btn`);

        if (fill && value) {
            fill.setAttribute('stroke-dasharray', `${state.percent}, 100`);
            value.textContent = `${state.percent}%`;
        }

        // Chapitre sans question notable (uniquement du cours, ou vide) : ni note, ni bilan.
        const analysis = window.analyzeChapterQuestions(chapterConfig.questions, chapterConfig.courseCount);
        const noBilan = analysis.isEmpty || analysis.isCourseOnly;

        if (grade) {
            grade.style.display = noBilan ? 'none' : '';
            grade.textContent = state.note !== null
                ? `Note: ${state.note}/20`
                : 'Note: --';
        }

        if (status) {
            status.textContent = state.label;
            status.className = `chapter-status status-${state.status}`;
        }

        // ── Logique conditionnelle du bouton bilan / corrigé ──────────────────
        // Si le chapitre est validé définitivement par le professeur :
        //   → texte "📄 Voir le corrigé", action = ouvrir StudentCorrectionModal
        // Sinon :
        //   → texte "⭐ Voir le bilan", action = comportement existant (showChapterDetails)
        if (btn) {
            btn.style.display = noBilan ? 'none' : '';
            const isValidated = chapterProgress.submissionStatus === 'validated';

            if (noBilan) {
                // Rien à afficher : ni bilan ni corrigé.
            } else if (isValidated) {
                btn.textContent = '📄 Voir le corrigé';
                btn.title = 'Voir le corrigé détaillé';

                // Remplacement de l'événement : on retire l'ancien listener (attachEvents)
                // en clonant le nœud, puis on attache le nouveau
                const newBtn = btn.cloneNode(true);
                btn.parentNode.replaceChild(newBtn, btn);
                newBtn.addEventListener('click', () => {
                    window.studentCorrectionModal?.open(chapterId);
                });

                // Le bouton corrigé est toujours accessible (pas de disabled)
                newBtn.removeAttribute('disabled');
            } else {
                // Comportement existant inchangé
                btn.textContent = '⭐ Voir le bilan';
                btn.title = 'Bilan des exercices';

                state.bilanLocked
                    ? btn.setAttribute('disabled', 'disabled')
                    : btn.removeAttribute('disabled');
            }
        }

        // ── Badge du mode de chapitre (exam, blind, millionnaire, atelier, consigne, normal → Découverte) ─────
        const modeBadge = document.getElementById(`chapter-mode-${chapterId}`);
        if (modeBadge) {
            const mode = state.chapterMode || 'normal';
            const modeConfig = {
                exam:         { icon: '📝', label: 'Examen' },
                blind:        { icon: '🥽', label: 'Blind' },
                millionnaire: { icon: '💰', label: 'Millionnaire' },
                atelier:      { icon: '🧾', label: 'Atelier AR' },
                consigne:     { icon: '📋', label: 'Copie papier' },
                entrainement: { icon: '🔁', label: 'Entraînement' },
                normal:       { icon: '📖', label: 'Découverte' },
            };
            const config = modeConfig[mode] || modeConfig.normal;
            modeBadge.textContent = `${config.icon} ${config.label}`;
            modeBadge.className = `chapter-mode-badge mode-${mode}`;
            modeBadge.removeAttribute('title');
            // 🔁 Entraînement : le meilleur résultat gardé, en étoiles (chapter/chapterEntrainement.js).
            // Lu après coup : la carte s'affiche sans attendre.
            const CE = window.ChapterEntrainement;
            if (mode === 'entrainement' && CE && CE.etoilesDuChapitre) {
                CE.etoilesDuChapitre(chapterId, jeton).then(meilleur => {
                    if (!meilleur || !modeBadge.isConnected || !modeBadge.classList.contains('mode-entrainement')) return;
                    modeBadge.textContent = `${config.icon} ${config.label} ${CE.etoilesTexte(meilleur.etoiles)}`;
                    modeBadge.title = `Ton meilleur résultat : ${String(meilleur.meilleureNote).replace('.', ',')}/20 `
                        + `(${meilleur.essais} essai${meilleur.essais > 1 ? 's' : ''})`;
                }).catch(() => {});
            }
        }

        // ── ⏱️ Épreuve chronométrée : sa durée, avant d'ouvrir (chapter/chapterChrono.js) ──
        const dureeEl = document.getElementById(`chapter-duree-${chapterId}`);
        if (dureeEl) {
            const duree = window.ChapterChrono?.libelleCarte(chapterProgress, chapterConfig, jeton) || '';
            dureeEl.textContent = duree;
            dureeEl.hidden = !duree;
        }

        // ── Date limite de l'élève ─────────────────────────────────────────────
        // Elle ne verrouille rien (getExamContext.js) : passée, le chapitre reste ouvert et le
        // rendu sera marqué en retard. Une fois rendu, l'état du chapitre suffit. Les mots sont
        // ceux de core/echeances.js, les mêmes que dans les vues du formateur.
        const echeanceEl = document.getElementById(`chapter-deadline-${chapterId}`);
        if (echeanceEl) {
            const e = window.Echeances ? window.Echeances.decrire(chapterProgress, chapterConfig, jeton, { masquerSiRendu: true }) : null;
            if (!e) {
                echeanceEl.hidden = true;
            } else {
                echeanceEl.textContent = e.texte;
                echeanceEl.className = 'chapter-deadline' + (e.proximite ? ' ' + e.proximite : '');
                echeanceEl.hidden = false;
            }
            // Bordure de la carte (index.css) : de la teinte de la pastille, sauf au-delà de 15 jours.
            const carteEcheance = document.querySelector(`.chapter-card[data-chapter="${chapterId}"]`);
            if (carteEcheance) {
                ['proche', 'bientot', 'demain', 'aujourdhui', 'depassee'].forEach(p =>
                    carteEcheance.classList.toggle('echeance-' + p, !!(e && e.proximite === p)));
            }
        }

        // 🔁 S'entraîner : chapitre corrigé refait à blanc, rien n'est écrit (chapter/chapterEntrainement.js).
        // Un lien, pas un .btn-primary (attachEvents les branche tous sur navigateToChapter).
        const carte = document.querySelector(`.chapter-card[data-chapter="${chapterId}"]`);
        let lienEntrainement = document.getElementById(`entrainement-${chapterId}`);
        // Pas de lien en mode Entraînement : « Accéder au chapitre » y mène déjà.
        const entrainementPropose = !!(window.ChapterEntrainement && ChapterEntrainement.estDisponible(chapterProgress, chapterConfig)
            && !ChapterEntrainement.estModeEntrainement(chapterConfig, chapterProgress));
        if (entrainementPropose && carte && !lienEntrainement) {
            lienEntrainement = document.createElement('a');
            lienEntrainement.id = `entrainement-${chapterId}`;
            lienEntrainement.className = 'lien-entrainement';
            lienEntrainement.textContent = "🔁 S'entraîner";
            lienEntrainement.title = "Refaire ce chapitre à blanc pour t'entraîner : rien n'est enregistré, ta note ne change pas";
            lienEntrainement.href = ChapterEntrainement.url(chapterId);
            carte.appendChild(lienEntrainement);
        } else if (!entrainementPropose && lienEntrainement) {
            lienEntrainement.remove();
        }

        const accessBtn = document.querySelector(`.chapter-card[data-chapter="${chapterId}"] .btn-primary`);
        if (accessBtn) {
            if (state.locked) {
                accessBtn.setAttribute('disabled', 'disabled');
                accessBtn.style.pointerEvents = 'none';
                accessBtn.style.opacity = '0.5';
            } else {
                accessBtn.removeAttribute('disabled');
                accessBtn.style.pointerEvents = '';
                accessBtn.style.opacity = '';
            }
        }        
    }

    renderEmptyState(message = '⚠️ Aucun chapitre disponible') {
        const container = document.querySelector('.chapters');
        const p = document.createElement('p');
        p.style.cssText = 'color:#e74c3c;text-align:center;padding:2rem;';
        p.textContent = message;
        container.replaceChildren(p);
    }

    generateChapterCardHTML(chapter) {
        return `
            <div class="chapter-card" data-chapter="${chapter.id}">
                <div class="chapter-mode-badge" id="chapter-mode-${chapter.id}"></div>
                <h3>Chapitre ${chapter.numero}</h3>
                <p>${chapter.title}</p>

                <div class="chapter-stats">
                    <div class="progress-ring">
                        <svg viewBox="0 0 36 36">
                            <path class="progress-bg"/>
                            <path class="progress-fill" id="progress-fill-${chapter.id}"/>
                        </svg>
                        <span id="progress-value-${chapter.id}">0%</span>
                    </div>

                    <div id="chapter-grade-${chapter.id}">Note: --</div>

                    <button class="details-btn" data-id="${chapter.id}">
                        ⭐ Voir le bilan
                    </button>
                </div>

                <div id="chapter-${chapter.id}-status"></div>
                <div class="chapter-duree" id="chapter-duree-${chapter.id}" hidden></div>
                <div class="chapter-deadline" id="chapter-deadline-${chapter.id}" hidden></div>

                <button class="btn btn-primary" data-href="${chapter.id}">
                    Accéder au chapitre
                </button>
            </div>
        `;
    }
}
