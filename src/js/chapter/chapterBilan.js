// ============================================================================
// CHAPTER BILAN - Modal de bilan détaillé du chapitre
// ============================================================================
// Responsabilités :
//   - showDetailsBilanChapter (construit et affiche le modal)
//   - closeAutoCorrectDetails (ferme le modal)
// ============================================================================

const ChapterBilan = {

    // ── Gestion du focus : sauver/restaurer autour des modals ──────
    // Corrige le bug où les modals (confirm, alert, HTML) volent le focus
    // et empêchent la saisie dans les champs après fermeture.
    _previousFocus: null,

    _saveFocus() {
        this._previousFocus = document.activeElement;
    },

    /** Affichage d'un nombre de points : entier quand il l'est, sinon deux décimales. */
    _nombre(valeur) {
        const n = Number(valeur) || 0;
        return Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/0$/, '');
    },

    _restoreFocus() {
        const el = this._previousFocus;
        // Petit délai pour laisser le navigateur finir le cleanup du modal
        setTimeout(() => {
            if (el && typeof el.focus === 'function') {
                el.focus();
            }
            this._previousFocus = null;
        }, 100);
    },

    _echapper(texte) {
        const div = document.createElement('div');
        div.textContent = String(texte ?? '');
        return div.innerHTML;
    },

    /**
     * Suivi / bonus / pénalité, en tête du bilan.
     *
     * Le formateur écrit cette appréciation AU FIL DE L'EAU, sans attendre le rendu ni la
     * correction : c'est précisément pendant que l'apprenant travaille qu'elle a un sens,
     * et le bilan est l'écran qu'il ouvre dans ce temps-là (après validation, c'est le
     * corrigé qui prend la main, et il la montre aussi).
     *
     * Les POINTS, eux, ne sont pas dans la fourchette affichée plus bas : celle-ci reste
     * théorique jusqu'à la correction, par une règle posée plus haut dans ce fichier. On
     * l'écrit noir sur blanc plutôt que de laisser l'apprenant additionner et ne pas
     * retrouver son compte.
     *
     * Rien ne s'affiche quand il n'y a ni points ni texte — même règle que partout
     * ailleurs, pour ne pas ouvrir un cadre vide sur chaque bilan.
     */
    _blocSuivi(chapter) {
        const points = Number(chapter?.coursePenalty) || 0;
        const brut = String(chapter?.coursePenaltyComment || '');
        // Sans le drapeau ⟦Auto : …⟧ : l'élève lit le texte, pas le repère du formateur.
        const texte = (window.Bareme ? Bareme.sansMarqueurs(brut) : brut).trim();
        if (!points && !texte) return '';

        const signe = points > 0 ? '+' : '';
        const unite = Math.abs(points) <= 1 ? 'pt' : 'pts';
        const pastille = points
            ? `<span class="bilan-suivi-points">${signe}${this._nombre(points)} ${unite}</span>`
            : '';
        const mention = points
            ? `<span class="bilan-suivi-mention">Ces points seront appliqués à la correction : ils ne sont pas compris dans l'estimation ci-dessous.</span>`
            : '';

        return `
            <div class="bilan-suivi">
                <div class="bilan-suivi-label">🎯 Suivi / bonus / pénalité${pastille}</div>
                ${texte ? `<p class="bilan-suivi-texte">${this._echapper(texte)}</p>` : ''}
                ${mention}
            </div>`;
    },

    // ------------------------------------------------------------------------
    // TENTATIVES (Blind, Millionnaire) — cf. Bareme, pénalité par tentative
    // ------------------------------------------------------------------------

    /**
     * Fourchette sur 20 d'un état de questions, AVANT pénalité de tentative et sans
     * pénalité de cours. Règle de _intervalle, plancher du cumul auto compris ; `blind` y
     * applique celle du Blind (juste : barème plein ; ratée ou non répondue : 0).
     * Sert à noter les tentatives archivées, et la tentative en cours en Millionnaire.
     */
    _fourchetteSur20(questions, donnees, { blind = false, chapitreOuvert = false } = {}) {
        const valide = window.isQuestionValid || (() => true);
        const liste = (questions || []).filter(valide);
        const total = liste.reduce((somme, q) => somme + (q.points || 0), 0);
        if (!(total > 0)) return { min: 0, max: 0 };

        let autoMin = 0, autoMax = 0, autreMin = 0, autreMax = 0;
        liste.forEach(q => {
            const bornes = this._intervalle(q, donnees?.[q.id], chapitreOuvert, blind);
            if (q.correctionType === 'auto') { autoMin += bornes.min; autoMax += bornes.max; }
            else { autreMin += bornes.min; autreMax += bornes.max; }
        });

        const noteMax = window.APP_CONFIG?.MAX_NOTE || 20;
        const enNote = pts => Math.round(Math.min(noteMax, Math.max(0, pts / total * noteMax)) * 10) / 10;
        return {
            min: enNote(Math.max(0, autoMin) + autreMin),
            max: enNote(Math.max(0, autoMax) + autreMax)
        };
    },

    /**
     * Note retenue parmi les tentatives. `courante` est la fourchette de la tentative en
     * cours, déjà calculée par l'appelant (sur 20, avant pénalité). Les tentatives
     * archivées sont toujours notées, même en mode « dernière » : le plancher n'est
     * acquis que si l'une d'elles l'a atteint (Bareme.noterTentatives). Leurs réponses
     * auto et semi remplacent celles d'aujourd'hui, les manuelles étant communes à toutes.
     */
    _noteRetenue(chapter, questions, courante, { blind = false } = {}) {
        const regles = Bareme.reglesTentatives(chapter);
        const candidatesMin = [{ tentative: regles.tentative, note: courante.min }];
        const candidatesMax = [{ tentative: regles.tentative, note: courante.max }];

        (chapter?.tentativesPassees || []).forEach(t => {
            const donnees = { ...(chapter.questions || {}), ...(t.questions || {}) };
            const f = this._fourchetteSur20(questions, donnees, { blind, chapitreOuvert: false });
            candidatesMin.push({ tentative: t.tentative, note: f.min });
            candidatesMax.push({ tentative: t.tentative, note: f.max });
        });

        const retenueMin = Bareme.retenirTentative(candidatesMin, chapter);
        const retenueMax = Bareme.retenirTentative(candidatesMax, chapter);
        const notees = Bareme.noterTentatives(candidatesMax, chapter);
        const courantePenalisee = notees.find(c => c.tentative === regles.tentative);
        // La meilleure des tentatives CLOSES, pénalité comprise : en « dernière », l'apprenant
        // doit savoir ce qu'il laisse en continuant (demande du formateur, 14/11/2026).
        const passees = notees.filter(c => c.tentative !== regles.tentative);
        const meilleurePassee = passees.length ? passees.reduce((m, c) => (c.note > m.note ? c : m)) : null;
        return {
            min: retenueMin.note,
            max: retenueMax.note,
            tentativeRetenue: retenueMax.tentative,
            meilleurePassee,
            retraitCourant: courantePenalisee ? courantePenalisee.retrait : 0,
            // En borne haute : « au mieux », c'est avec la meilleure issue de la tentative en cours.
            plancherAcquis: Bareme.plancherAcquis(candidatesMax, chapter),
            regles
        };
    },

    /**
     * Ligne ajoutée aux confirmations de « Recommencer » : ce que coûte la suite.
     * `plancherAcquis` vient de _noteRetenue ; la mention du plancher n'a de sens que s'il l'est.
     */
    coutRecommencer(chapter, plancherAcquis = false) {
        const r = Bareme.reglesTentatives(chapter);
        if (!(r.penalite > 0)) return '';
        const filet = plancherAcquis ? ` (sans descendre sous ${this._nombre(r.plancher)}/20)` : '';
        return `\n\nLa tentative n°${r.tentative + 1} coûtera ${this._nombre(r.penalite * r.tentative)} pt sur 20`
            + `${filet} : au mieux ${this._nombre(Bareme.meilleurePossible(chapter, plancherAcquis))}/20.`;
    },

    /**
     * L'encadré du moment où l'apprenant choisit entre arrêter et recommencer (bilan
     * Blind, modale Millionnaire) : ce qu'il garde s'il s'arrête, ce qu'il peut encore
     * espérer s'il recommence, et le moment où recommencer ne peut plus rien lui apporter.
     */
    encadreTentatives(chapter, retenue) {
        const r = retenue.regles;
        const n = valeur => this._nombre(valeur);
        const plage = (a, b) => a === b ? `${n(a)}/20` : `entre ${n(a)} et ${n(b)}/20`;
        const possible = Bareme.meilleurePossible(chapter, retenue.plancherAcquis);
        const inutile = possible <= retenue.min;

        // Le plancher n'est un filet qu'une fois atteint : avant, le promettre serait faux.
        const filet = retenue.plancherAcquis ? `, sans descendre sous ${n(r.plancher)}/20` : '';
        const regle = r.penalite > 0
            ? ` — chaque nouvelle tentative coûte ${n(r.penalite)} pt sur 20${filet}`
            : '';
        const retrait = retenue.retraitCourant > 0 ? ` Celle-ci : −${n(retenue.retraitCourant)} pt.` : '';

        return `
            <div class="bilan-tentatives">
                <div>🔁 <strong>Tentative n°${r.tentative}</strong>${regle}.${retrait}</div>
                <div>Si vous arrêtez maintenant : <strong>${plage(retenue.min, retenue.max)}</strong>${
                    r.retenue === 'meilleure' && retenue.tentativeRetenue !== r.tentative
                        ? ` (votre tentative n°${retenue.tentativeRetenue}, la meilleure)` : ''}.</div>${
                    // En « dernière », une meilleure tentative passée est perdue : le dire.
                    r.retenue !== 'meilleure' && retenue.meilleurePassee && retenue.meilleurePassee.note > retenue.min
                        ? `\n                <div>🏆 Votre meilleure tentative jusqu'ici : n°${retenue.meilleurePassee.tentative}, `
                          + `<strong>${n(retenue.meilleurePassee.note)}/20</strong> — elle n'est pas gardée : `
                          + 'seule la dernière tentative compte.</div>'
                        : ''}
                <div>Si vous recommencez : au mieux <strong>${n(possible)}/20</strong>${
                    r.retenue === 'meilleure'
                        ? ' — votre meilleure note reste acquise.'
                        : ` — la note retenue sera celle de la nouvelle tentative, même plus basse${
                            retenue.plancherAcquis ? `, mais jamais sous ${n(r.plancher)}/20` : ''}.`}</div>
                ${inutile ? '<div class="bilan-tentatives-alerte">⚠️ Recommencer ne peut plus améliorer votre note.</div>' : ''}
                ${this._ligneSorties(chapter, 'div')}
            </div>`;
    },

    /**
     * 🚪 Les sorties de page enregistrées (option du chapitre, cf. chapterSortiePage.js),
     * cumulées sur toutes les tentatives. SANS MONTANT (décision du 17/11/2026) : la sanction
     * est proposée par défaut au formateur, qui la fixe à la correction ; elle n'entre donc pas
     * dans l'estimation, comme le bonus/pénalité (_blocSuivi). Rien si l'option ne joue pas
     * pour cet apprenant ; la règle seule tant qu'il n'est pas sorti.
     */
    _ligneSorties(chapter, balise = 'p') {
        if (!window.Bareme) return '';
        const sorties = Bareme.sortiesPage(chapter);
        const attributs = balise === 'p' ? ' class="bilan-regle"' : '';
        // Le seuil n'est jamais annoncé à l'apprenant (18/11/2026, cf. chapterSortiePage.js).
        if (sorties.nombre) {
            return `<${balise}${attributs}>🚪 ${sorties.nombre} sortie${sorties.nombre > 1 ? 's' : ''} de la page `
                + `enregistrée${sorties.nombre > 1 ? 's' : ''} : c'est interdit, la sanction sera appliquée à la correction `
                + `(elle n'est pas comprise dans les notes ci-dessus).</${balise}>`;
        }
        if (chapter?.frozenSortiePage !== true) return '';
        return `<${balise}${attributs}>🚪 Quitter la page est interdit et sanctionné — aucune sortie pour l'instant.</${balise}>`;
    },

    /**
     * L'intervalle de points que cette question apporte au chapitre.
     *
     * C'est LA règle du bilan, et elle tient en une phrase : chaque question apporte un
     * intervalle `[min, max]`, et on somme. Le reste — fourchette de notes, convergence
     * vers la note définitive — en découle sans cas particulier. Quand tout est répondu
     * et corrigé, tous les intervalles sont fermés, `min` égale `max`, et le bilan
     * n'affiche plus qu'une note.
     *
     * Trois valeurs, pas deux :
     *   min     ce qui est garanti si tout ce qui reste tourne au pire
     *   max     ce qui est atteignable si tout tourne au mieux
     *   acquis  ce qui est déjà en poche — diffère de `min` sur une question auto pas
     *           encore tentée : elle N'A PAS encore coûté ses points, mais elle le peut.
     *
     * Les questions auto sont les seules à pouvoir retirer des points — sauf en Blind
     * (`blind`), où une auto vaut le barème plein ou 0 (Bareme.pointsAutoJuste/Fausse).
     * Voir aussi le plancher du cumul, appliqué par l'appelant, et la fiche « bareme »
     * de aide.js.
     */
    _intervalle(question, donnees, chapitreOuvert, blind = false) {
        const points = question.points || 0;
        const rien = { min: 0, max: 0, acquis: 0, statut: 'unanswered' };

        // « Répondue » au sens large : un 0 ou un tableau sont des réponses légitimes,
        // on ne peut pas se contenter de tester la véracité de `answer`.
        const repondue = !!donnees && (
            donnees.answered === true ||
            (typeof donnees.answer === 'string' && donnees.answer.trim() !== '') ||
            (Array.isArray(donnees.answer) && donnees.answer.length > 0)
        );

        if (question.correctionType === 'auto') {
            const pire = Bareme.pointsAutoFausse(points, blind);
            if (!donnees) {
                return chapitreOuvert
                    ? { min: pire, max: points, acquis: 0, statut: 'unanswered' }
                    : rien;
            }
            // UNE RÉPONSE VIDE VAUT 0 (décision de l'utilisateur, 20/11/2026) : des essais sans
            // réponse au rendu ne font plus une question ratée — ne rien rendre ne retire rien.
            const rate = repondue && donnees.isCorrect === false;

            if (donnees.isCorrect === true) {
                const pts = Bareme.pointsAutoJuste(points, donnees.attempts, Bareme.nbOptions(question), blind);
                return { min: pts, max: pts, acquis: pts, statut: 'correct' };
            }
            if (rate) {
                return { min: pire, max: pire, acquis: pire, statut: 'incorrect' };
            }
            // Ni réussie ni ratée : encore à tenter. C'est ce cas qui manquait — une auto
            // répondue sans verdict et sans essai comptabilisé ne tombait dans aucune
            // branche, et la note maximale annoncée était inférieure à la vérité.
            return chapitreOuvert
                ? { min: pire, max: points, acquis: 0, statut: 'unanswered' }
                : rien;
        }

        // Semi-auto et manuelles. L'ordre compte : la correction du formateur passe AVANT
        // la reconnaissance automatique — sur une semi validée d'office, un teacherScore
        // saisi ensuite l'emporte, le dernier mot est au formateur.
        if (!donnees) {
            return chapitreOuvert
                ? { min: 0, max: points, acquis: 0, statut: 'unanswered' }
                : rien;
        }
        if (donnees.manualCorrectionStatus === 'corrected'
            && typeof donnees.teacherScore === 'number' && !isNaN(donnees.teacherScore)) {
            const t = donnees.teacherScore;
            return { min: t, max: t, acquis: t, statut: 'corrected' };
        }
        if (donnees.isCorrect === true) {
            return { min: points, max: points, acquis: points, statut: 'correct' };
        }
        if (donnees.isCorrect === false) {
            // Réponse rejetée par la règle (« Texte non vide » trop court, par exemple).
            return { min: 0, max: 0, acquis: 0, statut: 'incorrect' };
        }
        if (repondue) {
            return { min: 0, max: points, acquis: 0, statut: 'pending' };
        }
        return chapitreOuvert
            ? { min: 0, max: points, acquis: 0, statut: 'unanswered' }
            : rien;
    },

    /**
     * Colonne « essais » d'une ligne du détail : ce que les essais ont coûté, dit en clair.
     * Le compteur n'a de sens que sur une question auto effectivement tentée — ailleurs,
     * « 0 essai » ou un compteur sur une question corrigée à la main ne désigne rien — et
     * jamais en Blind, où changer de réponse ne coûte rien.
     */
    _texteEssais(q, blind) {
        if (q.type !== 'auto' || !(q.attempts > 0) || blind) return '';
        if (q.status === 'correct' && q.attempts > 1) {
            const retrait = q.points - q.pointsEarned;
            const parEssai = Bareme.penaliteParEssai(q.points, q.nbOptions);
            return `Pénalité d'essais : −${this._nombre(retrait)} pt`
                + ` (${this._nombre(parEssai)} par essai en plus${q.nbOptions ? `, ${q.nbOptions} choix` : ''})`;
        }
        return `Nombre d'essais: ${q.attempts}`;
    },

    async showDetailsBilanChapter(chapterIdParam = null, progressDataParam = null) {
        this._saveFocus();
        let chapterId = chapterIdParam || ChapterSession.chapterId;
        let progress = progressDataParam || ChapterSession.progress;

        if (!progress || !chapterId) {
            console.error('showDetailsBilanChapter: manque progress ou chapterId', { progress, chapterId });
            alert('Erreur: Impossible de charger le bilan, données manquantes.');
            return;
        }

        const chapter = progress.chapters[chapterId];
        if (!chapter) return;

        const submissionStatus = chapter.submissionStatus || 'not_submitted';
        const chapterConfig = window.chaptersIndex?.chapters?.find(ch => ch.id == chapterId);
        if (!chapterConfig) return;

        const slug = window.currentParcoursSlug || (window.Parcours ? Parcours.slug : null);
        let storageConfig = {};
        if (slug) {
            storageConfig = await storage.get(`${slug}:config:chapter_config`) || {};
        }
        const finalConfig = {
            ...chapterConfig,
            ...(storageConfig[chapterId] || {})
        };

        const examContext = getExamContext(chapter, finalConfig);
        const isAllowed = !examContext.isExamMode || submissionStatus === 'validated';

        if (!isAllowed) {
            alert('⚠️ Le bilan n\'est pas disponible tant que le chapitre n\'a pas été corrigé.');
            return;
        }

        // Les questions de CET apprenant (tirage) ; avec un tirage, le total est le leur.
        const allQuestions = questionsDuChapitre(finalConfig, chapter);
        // Tirage : les points de SES questions ; sinon le total de SA version du chapitre (lot 3, 04/12/2026).
        const configCopie = typeof configDeLaCopie === 'function' ? configDeLaCopie(finalConfig, chapter) : finalConfig;
        const totalPossiblePoints = (Array.isArray(chapter.questionsTirees) ? 0 : configCopie.maxPoints)
            || allQuestions.reduce((sum, q) => sum + q.points, 0);
        const noteMax = APP_CONFIG.MAX_NOTE;

        // Le chapitre peut-il encore recevoir des réponses ? Ce qui n'a pas été fait vaut
        // zéro définitif une fois la copie rendue, alors qu'avant le rendu c'est encore
        // un enjeu — dans les deux sens pour une question auto, qui peut retirer des points.
        const chapitreOuvert = submissionStatus === 'not_submitted'
                            || submissionStatus === 'returned_for_revision';

        let autoMin = 0, autoMax = 0, autoAcquis = 0, autoMaxPossible = 0;
        let manuelMin = 0, manuelMax = 0, manuelAcquis = 0;

        const questionDetails = [];
        const blind = examContext.isBlindMode;

        allQuestions.forEach(q => {
            const qData = chapter.questions[q.id];
            const bornes = this._intervalle(q, qData, chapitreOuvert, blind);

            if (q.correctionType === 'auto') {
                autoMaxPossible += q.points;
                autoMin += bornes.min;
                autoMax += bornes.max;
                autoAcquis += bornes.acquis;
            } else {
                manuelMin += bornes.min;
                manuelMax += bornes.max;
                manuelAcquis += bornes.acquis;
            }

            questionDetails.push({
                id: q.id,
                title: q.title,
                type: q.correctionType,
                nature: natureQuestion(q),
                points: q.points,
                status: bornes.statut,
                attempts: qData ? (qData.attempts || 0) : 0,
                nbOptions: Bareme.nbOptions(q),
                pointsEarned: bornes.acquis
            });
        });

        // Le cumul auto ne descend jamais sous 0 : un mauvais résultat sur les QCM ne
        // vient pas manger les points gagnés ailleurs. Les blocs semi et manuel ne
        // peuvent pas devenir négatifs par construction, il n'y a rien à y plancher.
        const autoBrutAcquis = autoAcquis;
        autoMin = Math.max(0, autoMin);
        autoMax = Math.max(0, autoMax);
        autoAcquis = Math.max(0, autoAcquis);
        // Ce qui a été ramené à 0, pour l'expliquer : sans cela l'apprenant additionne le
        // détail et ne retrouve pas le total.
        const autoRamene = autoAcquis - autoBrutAcquis;

        const minScore = autoMin + manuelMin;
        const maxScorePossible = autoMax + manuelMax;
        const currentScore = autoAcquis + manuelAcquis;

        // Pénalité de cours : l'AUTOMATIQUE seule, jamais la valeur discrétionnaire que le
        // formateur peut saisir à la correction (chapter.coursePenalty, bonus compris).
        // La fourchette reste ainsi une note THÉORIQUE : le geste du formateur lui
        // appartient et n'est annoncé qu'à la validation.
        // Même critère que correctionModal : un cours déclaré obligatoire et non validé.
        const coursObligatoireManquant = (finalConfig.courses || []).some(cours => {
            if (!cours.requiresValidation) return false;
            return chapter.questions?.[`course_${cours.index}`]?.isCorrect !== true;
        });
        const coursePenalty = coursObligatoireManquant ? -2 : 0;

        // Convention alignée sur le formateur : la pénalité est négative et s'AJOUTE à la
        // note, après le rapport au barème. Le clamp final est celui de calculateNoteSur20.
        //
        // Même ordre que calculateNoteSur20 : points → /20 → arrondi → pénalité par
        // tentative (Blind, Millionnaire) et tentative retenue → pénalité de cours → borne.
        const enNoteBrute = (points) => totalPossiblePoints > 0
            ? Math.round((points / totalPossiblePoints) * noteMax * 10) / 10
            : 0;
        const retenue = this._noteRetenue(chapter, allQuestions,
            { min: enNoteBrute(minScore), max: enNoteBrute(maxScorePossible) },
            { blind: examContext.isBlindMode });
        // 🚪 Les sorties de page n'entrent pas dans l'estimation : leur sanction se décide à la
        // correction, l'apprenant n'en connaît pas le montant (cf. _ligneSorties).
        const finir = (note) => Math.min(noteMax, Math.max(0, note + coursePenalty));
        const minNote = finir(retenue.min);
        const maxNote = finir(retenue.max);
        // En Blind et en Millionnaire, ce qui coûte, ce sont les tentatives : on le dit dès
        // la première, sans quoi l'apprenant ne sait pas qu'une règle existe.
        const regles = retenue.regles;
        const aTentatives = blind || examContext.isMillionnaireMode;
        const regleTentatives = regles.penalite > 0
            ? `chaque nouvelle tentative coûte ${this._nombre(regles.penalite)} pt sur 20`
            : 'une nouvelle tentative ne coûte rien dans ce chapitre';
        const effetTentative = retenue.retraitCourant > 0
            ? ` : −${this._nombre(retenue.retraitCourant)} pt sur la note${retenue.plancherAcquis ? ` (sans descendre sous ${this._nombre(regles.plancher)}/20)` : ''}`
            : (regles.tentative === 1 && regles.penalite > 0 ? ' : aucune pénalité pour l\'instant' : '');
        const ligneTentatives = (aTentatives || regles.tentative > 1)
            ? `<p class="bilan-regle">🔁 Tentative n°${regles.tentative} — ${regleTentatives}${effetTentative}.</p>`
            : '';
        const ligneBlind = blind
            ? `<p class="bilan-regle">🥽 Mode Blind : chaque question compte d'après la réponse rendue — changer de réponse ne coûte rien.</p>`
            : '';

        let questionsHtml = '';
        questionDetails.forEach(q => {
            let statusIcon = '';
            let statusText = '';
            let statusClass = '';

            // `manualCorrectionStatus` ne figure pas dans questionDetails : le statut de
            // l'intervalle est le seul discriminant.
            if (q.status === 'corrected') {
                if (q.pointsEarned >= q.points) {
                    statusIcon = '✅'; statusClass = 'correct';
                } else if (q.pointsEarned > 0) {
                    statusIcon = '🟠'; statusClass = 'partial';
                } else {
                    statusIcon = '❌'; statusClass = 'incorrect';
                }
                statusText = 'Corrigé';
            } else {
                // En Blind, le nombre de clics ne dit rien : seule la réponse rendue compte.
                switch (q.status) {
                    case 'correct':
                        statusIcon = '✅';
                        statusText = blind ? 'Juste' : (q.attempts > 1 ? `${q.attempts} essais` : '1 essai');
                        statusClass = 'correct';
                        break;
                    case 'incorrect':
                        statusIcon = '❌';
                        statusText = blind ? 'Fausse'
                            : (q.attempts > 0 ? `${q.attempts} essai${q.attempts > 1 ? 's' : ''}` : 'Non réussie');
                        statusClass = 'incorrect';
                        break;
                    case 'unanswered':
                        statusIcon = '⚪'; statusText = 'Non répondue'; statusClass = 'unanswered';
                        break;
                    case 'pending':
                        statusIcon = '⏳'; statusText = 'En attente'; statusClass = 'pending';
                        break;
                    // 'corrected' est traité plus haut, avec une icône proportionnelle
                    // aux points obtenus — la branche attendait ce statut sans qu'aucun
                    // calcul ne le produise jamais.
                }
            }

            questionsHtml += `
                <div class="detail-row">
                    <span class="detail-qid">${q.title}</span>
                    <span class="detail-type" title="${this._echapper(`${q.nature.long} — ${q.nature.correction}`)}">${this._echapper(q.nature.court)}</span>
                    <span class="detail-status ${statusClass}">${statusIcon} ${statusText}</span>
                    <span class="detail-attempts">${this._texteEssais(q, blind)}</span>
                    <span class="detail-points">${q.pointsEarned > 0 ? '+' : ''}${this._nombre(q.pointsEarned)}/${q.points}</span>
                </div>
            `;
        });

        const modalContent = `
            <div class="modal-overlay" onclick="ChapterBilan.closeAutoCorrectDetails(event)">
                <div class="modal-content bilan-complet">
                    <div class="modal-header">
                        <h3>📊 Bilan du chapitre</h3>
                        <button class="modal-close" onclick="ChapterBilan.closeAutoCorrectDetails(event)">×</button>
                    </div>
                    <div class="modal-body">
${'' /* Pas de « Note finale » ici, et ce n'est pas un oubli : LE BILAN S'ARRÊTE À LA
                             VALIDATION. Dès qu'un chapitre est `validated`, les deux points d'entrée
                             (chapterUI et chapterRenderer) basculent le bouton sur « 📄 Voir le
                             corrigé » et ouvrent studentCorrectionModal, qui affiche la note du
                             formateur, le détail et les commentaires. Le bilan sert tout ce qui
                             précède ; le corrigé prend la main après. Une ligne de note définitive
                             ici serait inatteignable — c'est ce qu'était l'ancienne, qui lisait de
                             surcroît un champ `noteSur20` que rien n'écrit. */}
                        ${this._blocSuivi(chapter)}
                        <div class="section-title">📋 Résumé</div>
                        <div class="note-range">
                            ${autoMaxPossible > 0 ? `
                            <div class="note-item">
                                <span class="note-label">Points auto-corrigés</span>
                                <span class="note-value current">${this._nombre(autoAcquis)} sur ${autoMaxPossible}</span>
                            </div>
                            ${autoRamene > 0 ? `
                            <div class="note-item note-item-mention">
                                <span class="note-label">dont ${this._nombre(-autoRamene)} ramené${autoRamene > 1 ? 's' : ''} à 0</span>
                                <span class="note-value">le total des questions auto ne descend pas sous 0</span>
                            </div>
                            ` : ''}
                            ` : ''}
                            ${(totalPossiblePoints - autoMaxPossible) > 0 ? `
                            <div class="note-item">
                                <span class="note-label">Points semi/manuels validés</span>
                                <span class="note-value current">${this._nombre(manuelAcquis)} sur ${totalPossiblePoints - autoMaxPossible}</span>
                            </div>
                            ` : ''}
                            <div class="note-item">
                                <span class="note-label">Total acquis actuellement</span>
                                <span class="note-value current">${this._nombre(currentScore)} sur ${totalPossiblePoints}</span>
                            </div>
${'' /* Les bornes se rejoignent d'elles-mêmes à mesure que les intervalles se
                              ferment. Quand il ne reste plus rien d'incertain, une seule note. */}
                            ${minScore !== maxScorePossible ? `
                            <div class="note-item">
                                <span class="note-label">Total minimal possible</span>
                                <span class="note-value min">${this._nombre(minScore)} sur ${totalPossiblePoints}</span>
                            </div>
                            <div class="note-item">
                                <span class="note-label">Note minimale possible</span>
                                <span class="note-value min">${minNote.toFixed(1)} sur ${noteMax}</span>
                            </div>
                            <div class="note-item">
                                <span class="note-label">Note maximale possible</span>
                                <span class="note-value max">${maxNote.toFixed(1)} sur ${noteMax}</span>
                            </div>
                            ` : `
                            <div class="note-item">
                                <span class="note-label">Note</span>
                                <span class="note-value final">${minNote.toFixed(1)} sur ${noteMax}</span>
                            </div>
                            `}
                        </div>
                        ${ligneBlind}
                        ${ligneTentatives}
                        ${this._ligneSorties(chapter)}
                        ${finalConfig.courseValidationCount > 0 ? `
                        <div class="section-title">📚 Cours validés</div>
                        <div class="note-range">
                            <div class="note-item">
                                <span class="note-label">Cours marqués comme lus</span>
                                <span class="note-value current">${chapter.answeredCourses || 0} sur ${finalConfig.courseValidationCount}</span>
                            </div>
                            ${coursePenalty !== 0 ? `
                            <div class="note-item">
                                <span class="note-label">Pénalité pour cours obligatoire non validé</span>
                                <span class="note-value min">${coursePenalty} sur la note</span>
                            </div>
                            ` : ''}
                        </div>
                        ` : ''}
                        <div class="section-title">📝 Détail par question</div>
                        <div class="questions-list">
                            ${questionsHtml}
                        </div>
                    </div>
                </div>
            </div>
        `;

        let existingModal = document.getElementById('auto-correct-details-modal');
        if (existingModal) existingModal.remove();

        const modalDiv = document.createElement('div');
        modalDiv.id = 'auto-correct-details-modal';
        modalDiv.innerHTML = modalContent;
        document.body.appendChild(modalDiv);

        // Focus sur le bouton de fermeture pour accessibilité
        const closeBtn = modalDiv.querySelector('.modal-close');
        if (closeBtn) closeBtn.focus();
    },

    // ------------------------------------------------------------------------
    // BILAN SIMPLIFIÉ POUR LE MODE BLIND (modale avec 2 choix)
    // ------------------------------------------------------------------------

    showBlindBilan(totalPointsDOM, chapterConfig, chapter) {
        this._saveFocus();
        // Supprimer toute modale existante
        document.getElementById('auto-correct-details-modal')?.remove();

        // --- Calcul des notes min/max en mode "rendu définitif" ---
        // Principe : auto non répondu ou erroné = 0 pt (définitif).
        // Seules les questions manuelles/semi vraiment incertaines
        // (réponse présente ET seuil de caractères atteint si applicable)
        // contribuent à la note maximale.
        const noteMax = APP_CONFIG.MAX_NOTE;

        // Mêmes questions que celles affichées à l'apprenant : le rendu écarte les
        // questions incohérentes (isQuestionValid), et une question jamais montrée n'a
        // pas à peser dans le barème. Sans ce filtre, le dénominateur — somme des
        // data-points du DOM — et la boucle ci-dessous ne parlaient pas de la même
        // liste, et la note maximale annoncée devenait inatteignable.
        const valide = window.isQuestionValid || (() => true);
        const allQuestions = questionsDuChapitre(chapterConfig, chapter).filter(valide);
        const totalPoints = allQuestions.reduce((somme, q) => somme + (q.points || 0), 0)
                         || totalPointsDOM || 0;
        const chapterQuestions = (chapter && chapter.questions) ? chapter.questions : {};

        let blindMinScore = 0;
        let blindMaxScore = 0;

        allQuestions.forEach(q => {
            const qData = chapterQuestions[q.id];
            const answerText = (qData && typeof qData.answer === 'string') ? qData.answer : '';
            const answerLength = answerText.trim().length;

            if (q.correctionType === 'auto') {
                // Auto : on ne compte que ce qui est déjà acquis (isCorrect === true), au
                // barème plein — en Blind, changer de réponse ne coûte rien (core/bareme.js).
                if (qData && qData.isCorrect === true) {
                    const pts = Bareme.pointsAutoJuste(q.points, qData.attempts, Bareme.nbOptions(q), true);
                    blindMinScore += pts;
                    blindMaxScore += pts;
                }
                // Non répondu ou incorrect → 0 dans les deux cas (définitif)

            } else {
                // Questions manuelles ou semi-auto
                const hasMinLength = q.minLength && q.minLength > 0;
                const answered = qData && (
                    qData.answered === true ||
                    (typeof qData.answer === 'string' && qData.answer.trim() !== '') ||
                    (Array.isArray(qData.answer) && qData.answer.length > 0)
                );

                if (q.correctionType === 'semi' && hasMinLength) {
                    // Semi avec seuil : incertain seulement si le seuil est atteint
                    if (answered && answerLength >= q.minLength) {
                        // Incertain → contribue à la note max uniquement
                        blindMaxScore += q.points;
                    }
                    // Sous le seuil ou non répondu → faux à coup sûr → 0 partout

                } else {
                    // Manuel (toutes règles) ou semi sans seuil : incertain si répondu
                    if (answered) {
                        blindMaxScore += q.points;
                    }
                    // Non répondu → 0 partout (pas d'espoir si rien n'a été envoyé)
                }
            }
        });

        const arrondi = note => Math.round(note * 10) / 10;
        const brutMin = totalPoints > 0 ? arrondi((blindMinScore / totalPoints) * noteMax) : 0;
        const brutMax = totalPoints > 0 ? arrondi((blindMaxScore / totalPoints) * noteMax) : 0;

        // Pénalité par tentative, et choix de la tentative retenue (dernière ou meilleure) :
        // ce que le formateur retrouvera à la correction (cf. Bareme, correctionModal).
        const retenue = this._noteRetenue(chapter, allQuestions, { min: brutMin, max: brutMax }, { blind: true });
        const blindMinNote = retenue.min;
        const blindMaxNote = retenue.max;

        const modalContent = `
            <div class="modal-overlay" style="cursor: default;">
                <div class="modal-content bilan-reduit">
                    <div class="modal-header">
                        <h3>📋 Bilan — Mode Blind</h3>
                    </div>
                    <div class="modal-body">
                        <div class="section-title">📊 Résumé</div>
                        <div class="note-range">
                            ${blindMinNote !== blindMaxNote ? `
                            <div class="note-item">
                                <span class="note-label">Note minimale</span>
                                <span class="note-value min">${blindMinNote.toFixed(1)} / ${noteMax} (${this._nombre(blindMinScore)} pt${blindMinScore > 1 ? 's' : ''})</span>
                            </div>
                            <div class="note-item">
                                <span class="note-label">Note maximale</span>
                                <span class="note-value max">${blindMaxNote.toFixed(1)} / ${noteMax} (${this._nombre(blindMaxScore)} pt${blindMaxScore > 1 ? 's' : ''})</span>
                            </div>
                            ` : `
                            <div class="note-item">
                                <span class="note-label">Note</span>
                                <span class="note-value final">${blindMinNote.toFixed(1)} / ${noteMax} (${this._nombre(blindMinScore)} pt${blindMinScore > 1 ? 's' : ''})</span>
                            </div>
                            `}
                        </div>
                        ${blindMinNote !== blindMaxNote ? `
                        <p style="text-align:center; font-size:0.85rem; color:#666; margin-top:0.75rem;">
                            L'écart vient des questions qui attendent une correction manuelle.
                        </p>
                        ` : ''}
                        ${this.encadreTentatives(chapter, retenue)}
                        <div style="display: flex; gap: 1rem; justify-content: center; margin-top: 2rem;">
                            <button class="btn btn-success" id="blind-validate-btn" style="padding: 0.75rem 1.5rem; font-size: 1.1rem;">
                                📤 Rendre définitivement
                            </button>
                            <button class="btn btn-warning" id="blind-retry-btn" style="padding: 0.75rem 1.5rem; font-size: 1.1rem;">
                                🔄 Recommencer
                            </button>
                        </div>
                    </div>
                </div>
            </div>
        `;

        const modalDiv = document.createElement('div');
        modalDiv.id = 'auto-correct-details-modal';
        modalDiv.innerHTML = modalContent;
        document.body.appendChild(modalDiv);

        // Cacher le bouton de rendu initial
        const submitBtn = document.getElementById('submit-chapter-btn');
        if (submitBtn) submitBtn.style.display = 'none';

        // Événement "Rendre définitivement" — un dépôt de l'apprenant : il prend le verbe du
        // dépôt, « rendre ». « Publier » est réservé au geste du formateur.
        document.getElementById('blind-validate-btn').addEventListener('click', async () => {
            if (!await ChapterSubmission._confirmModal('📤 Êtes-vous sûr de vouloir RENDRE DÉFINITIVEMENT votre copie ?\n\nVous ne pourrez plus la modifier.')) return;
            await ChapterSubmission._finalizeBlindSubmission(chapterConfig);
            // Réafficher le bouton de rendu (mis à jour par updateSubmitButton)
            const submitBtn = document.getElementById('submit-chapter-btn');
            if (submitBtn) submitBtn.style.display = 'block';
            document.getElementById('auto-correct-details-modal')?.remove();
            ChapterBilan._restoreFocus();
        });

        // Événement "Recommencer"
        document.getElementById('blind-retry-btn').addEventListener('click', async () => {
            if (!await ChapterSubmission._confirmModal('🔄 Êtes-vous sûr de vouloir RECOMMENCER ?\n\n'
                + 'Toutes les questions auto-corrigées seront remises à zéro.\n'
                + 'Les questions à correction manuelle seront conservées.'
                + ChapterBilan.coutRecommencer(chapter, retenue.plancherAcquis))) return;
            await ChapterSubmission._resetBlindAttempt();
            document.getElementById('auto-correct-details-modal')?.remove();
            ChapterBilan._restoreFocus();
        });
    },

    closeAutoCorrectDetails(event) {
        if (event) event.stopPropagation();
        document.getElementById('auto-correct-details-modal')?.remove();
        // Remettre le bouton de rendu si la modale est fermée sans valider (mode blind)
        const submitBtn = document.getElementById('submit-chapter-btn');
        if (submitBtn) submitBtn.style.display = 'block';
        // Restaurer le focus sur l'élément actif avant l'ouverture du modal
        this._restoreFocus();
    }
};

window.ChapterBilan = ChapterBilan;
window.showDetailsBilanChapter = (...args) => ChapterBilan.showDetailsBilanChapter(...args);
window.closeAutoCorrectDetails = (event) => ChapterBilan.closeAutoCorrectDetails(event);