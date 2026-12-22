// ============================================================================
// CHAPTER CHRONO - Option « ⏱️ Durée par question »
// ============================================================================
// Option d'un chapitre (chapter_config.dureeQuestion, en SECONDES PAR QUESTION, réglée sur la carte du site ou
// dans la colonne 25 de « Gestion des chapitres » de XPro), en Examen et Millionnaire, FIGÉE
// pour chaque apprenant à son premier démarrage (frozenDureeQuestion, progressManager.js ; un apprenant
// peut avoir la sienne, dureesEleves[jeton], posée par XPro). Vide
// ou 0 : pas de chronomètre, et rien ne change. Règles : docs/etude-chronometre-examen.md (XPro).
//
// Décisions de l'utilisateur (22/12/2026) :
//   - TOUT AFFICHÉ : un seul chronomètre, durée × nombre de questions reçues (tirage 🎯 compris), quel
//     que soit leur type. À la fin, la copie
//     est rendue d'office avec ce qui est saisi, sans confirmation ;
//   - 📄 QUESTION PAR QUESTION : la durée, pour chacune. Aucun retour en arrière. Les questions
//     ouvertes (texte long) ne sont jamais chronométrées ; les cours non plus ;
//   - la durée est arrondie aux 5 secondes SUPÉRIEURES (dureeAFiger, progressManager.js) ;
//   - fin du temps d'une question : en Examen la saisie est gardée et on passe à la suivante (après
//     la dernière étape, la copie est rendue) ; en Millionnaire, comme une mauvaise réponse ;
//   - le temps court page fermée. Recommencer (Millionnaire) remet le chronomètre à neuf.
//
// DANS LA COPIE : chapter.chrono = { debut, tentative, etape, debutEtape }, des INSTANTS (ms), jamais
// un temps restant : recharger ne rend rien, et on n'écrit qu'au départ puis à chaque changement
// de question. `ordreQuestions` fige l'ordre 🎲 quand on ne peut pas revenir (chapterOrdre.js).
//
// Le départ attend que toutes les fenêtres d'annonce soient fermées ; d'ici là les questions
// restent cachées (.chrono-en-attente), sinon on les lirait derrière la fenêtre sans que le temps coure.
//
// Inerte : vue formateur, entraînement, progression illisible, copie rendue, renvoyée pour
// reprise, validée ou verrouillée. En simulation il joue : c'est le moyen de le voir.
// Limite : l'horloge est celle de l'appareil. Page ouverte, la reculer ne rend pas de temps
// (maintenant()) ; après un rechargement, on ne peut pas le savoir.
// ============================================================================

const ChapterChrono = (() => {

    const MODES = ['exam', 'millionnaire'];
    const ID_BARRE = 'chrono-chapitre';
    const RELEVE_MS = 250;

    /** Fin du temps (demande de l'utilisateur, 22/12/2026) : rouge, puis plus grand. Durées fixes, quelle que soit l'épreuve. */
    const ROUGE_MS = 15000;
    const GROSSI_MS = 10000;
    /** Aucune fenêtre ouverte depuis ce temps : toutes les annonces sont lues (celle de la sortie
     *  de page s'ouvre jusqu'à 400 ms après la fermeture de la précédente). */
    const CALME_MS = 900;

    let horloge = () => Date.now();
    let compteur = () => performance.now();
    let armer = (fn, ms) => setTimeout(fn, ms);
    let relever = (fn, ms) => setInterval(fn, ms);
    let arreterReleve = id => clearInterval(id);

    let base = null;            // { heure, compteur } : pour ignorer une horloge reculée
    let releve = null;
    let pret = false;           // les réponses enregistrées sont remises dans la page
    let finEnCours = false;
    // Millionnaire : question ratée ou expirée, le choix « recommencer ou rendre » est posé. Le temps ne
    // compte plus, même pendant la confirmation du rendu — sans cela il la refermerait aussitôt.
    let perdue = false;

    // ------------------------------------------------------------------------
    // CALCULS
    // ------------------------------------------------------------------------

    function formater(ms) {
        const s = Math.max(0, Math.ceil(ms / 1000));
        const deux = n => String(n).padStart(2, '0');
        const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60;
        return h ? `${h}:${deux(m)}:${deux(s % 60)}` : `${deux(m)}:${deux(s % 60)}`;
    }

    function enClair(secondes) {
        const m = Math.floor(secondes / 60), s = secondes % 60;
        return [m ? `${m} minute${m > 1 ? 's' : ''}` : '', s ? `${s} secondes` : ''].filter(Boolean).join(' ');
    }

    function maintenant() {
        const heure = horloge(), c = compteur();
        if (!base) base = { heure, compteur: c };
        return Math.max(heure, base.heure + (c - base.compteur));
    }

    /** Abrégé : les cartes sont étroites. */
    function court(secondes) { return enClair(secondes).replace(/minutes?/, 'min').replace('secondes', 's'); }

    /** Ce qui sera chronométré : celles qu'il reçoit s'il a commencé, sinon le chapitre et son tirage 🎯. */
    function compter(config, progression) {
        const valide = window.isQuestionValid || (() => true);
        const commence = progression?.frozenAt != null;
        const questions = (commence ? window.ProgressManager.questionsDuChapitre(config, progression) : (config.questions || [])).filter(valide);
        const tirees = Math.floor(Number(config.nombreQuestions)) || 0;
        const tirage = !commence && tirees > 0 && tirees < questions.length;
        const nombre = tirage ? tirees : questions.length;
        return {
            nombre, tirage,
            ouvertes: questions.filter(q => q.type === 'ouverte').length,
            uneParUne: config.questionParQuestion === true && nombre + (Number(config.courseCount) || 0) >= 2
        };
    }

    /**
     * La durée, pour la carte du chapitre à l'accueil de l'élève (core/chapterRenderer.js) : celle
     * figée s'il a commencé, sinon la sienne ou celle du chapitre. null : rien à dire (pas de
     * chronomètre, copie rendue ou renvoyée pour reprise). « Max » n'est écrit que s'il est vrai :
     * question par question, les questions rédigées ne sont pas chronométrées.
     */
    function libelleCarte(progression, config, jeton) {
        const secondes = Number(progression?.frozenAt != null ? progression.frozenDureeQuestion
            : window.ProgressManager?.dureeAFiger?.(config, jeton)) || 0;
        if (!(secondes > 0) || (progression?.submissionStatus || 'not_submitted') !== 'not_submitted') return null;
        const titre = '⏱️ Épreuve chronométrée : ';
        const c = compter(config, progression);
        if (!c.nombre) return null;
        if (!c.uneParUne) return `${titre}${court(secondes * c.nombre)} max`;
        if (c.ouvertes === c.nombre) return null;
        return c.ouvertes
            ? `${titre}${court(secondes)} par question, hors questions rédigées`
            : `${titre}${court(secondes * c.nombre)} max, ${court(secondes)} par question`;
    }

    /** La durée totale, pour la carte du formateur (teacherChapters.js) ; '' sans durée. Même texte que
     *  l'infobulle de XPro (reglagesChapitres.js, texteDureeTotale). */
    function libelleTotal(config) {
        const secondes = window.ProgressManager?.dureeAFiger?.(config);
        const c = compter(config, null);
        if (!secondes || !c.nombre) return '';
        const hors = c.uneParUne && c.ouvertes > 0;
        const n = hors && !c.tirage ? c.nombre - c.ouvertes : c.nombre;
        return `Durée totale : ${court(secondes * n) || '0'}${hors && c.tirage ? ' au plus' : ''} (${n} question${n > 1 ? 's' : ''} × ${court(secondes)})`
            + (hors ? ', questions rédigées non chronométrées' : '');
    }

    // ------------------------------------------------------------------------
    // DÉCISION
    // ------------------------------------------------------------------------

    function chapitre() {
        const S = window.ChapterSession;
        return S?.progress?.chapters?.[S.chapterId] || null;
    }

    function mode() { return window.ChapterOrdre?.mode?.() || 'normal'; }

    /** Le chronomètre joue-t-il, maintenant, pour cet apprenant ? */
    function estConcerne() {
        const P = window.Parcours;
        if (P && typeof P.estVueFormateur === 'function' && P.estVueFormateur()) return false;
        const S = window.ChapterSession;
        if (!S || S.entrainement || S.ecritureBloquee) return false;
        const ch = chapitre();
        if (!ch || !(Number(ch.frozenDureeQuestion) > 0) || !MODES.includes(mode())) return false;
        // Renvoyée pour reprise : le temps est passé, l'apprenant retouche librement.
        if ((ch.submissionStatus || 'not_submitted') !== 'not_submitted') return false;
        return window.currentExamContext?.isChapterLocked !== true;
    }

    /** 📄 + ⏱️ : on avance, on ne revient pas. Même condition que ChapterPagination.init. */
    function sansRetour() {
        return estConcerne() && window.ChapterPagination?.estActif?.() === true
            && document.querySelectorAll('.question-section, .course-content').length >= 2;
    }

    function estOuverte(section) {
        const q = window.currentChapterConfig?.questions?.find(x => String(x.id) === String(section.dataset.questionId));
        return q ? q.type === 'ouverte' : !!section.querySelector('textarea');
    }

    function dureeQuestionMs() { return 1000 * Number(chapitre()?.frozenDureeQuestion); }

    /** Tout affiché : la durée de chaque question que porte la page (les siennes, tirage fait). */
    function dureeTotaleMs() { return dureeQuestionMs() * document.querySelectorAll('.question-section').length; }

    /** null : étape sans limite de temps (question ouverte, cours). */
    function limiteEtape(etape) {
        if (!etape || !etape.classList.contains('question-section') || estOuverte(etape)) return null;
        return dureeQuestionMs();
    }

    function cle(etape) {
        if (etape.dataset?.questionId) return String(etape.dataset.questionId);
        return 'course_' + [...document.querySelectorAll('.course-content')].indexOf(etape);
    }

    function etapeCourante() {
        const P = window.ChapterPagination;
        return P?.etapes?.[P.index] || null;
    }

    /** Rang de l'étape où l'apprenant en est (0 s'il n'a pas commencé). */
    function rangEnCours(etapes) {
        const voulue = chapitre()?.chrono?.etape;
        return Math.max(0, voulue == null ? 0 : etapes.findIndex(e => cle(e) === voulue));
    }

    /** Le temps global est-il fini ? (rouvrir un chapitre après la fin rend la copie) */
    function globalEcoule() {
        const ch = chapitre();
        if (!estConcerne() || sansRetour() || !ch.chrono?.debut) return false;
        return maintenant() >= ch.chrono.debut + dureeTotaleMs();
    }

    /** Une tentative est-elle entamée, même sans réponse ? (chapitre.js, Millionnaire) */
    function aCommence() { return estConcerne() && !!chapitre().chrono?.debut; }

    // ------------------------------------------------------------------------
    // AFFICHAGE
    // ------------------------------------------------------------------------

    function barre() {
        let el = document.getElementById(ID_BARRE);
        if (!el) {
            const contenu = document.querySelector('.chapter-content');
            if (!contenu) return null;
            el = document.createElement('div');
            el.id = ID_BARRE;
            el.className = 'chrono-chapitre';
            el.setAttribute('role', 'timer');
            contenu.insertBefore(el, contenu.firstChild);
            contenu.classList.add('chrono-actif');
        }
        return el;
    }

    function afficher(restantMs, totalMs, texte) {
        const el = barre();
        if (!el) return;
        const contenu = texte || `⏱️ ${formater(restantMs)}`;
        if (el.textContent !== contenu) el.textContent = contenu;
        const part = texte ? 1 : restantMs / totalMs;
        el.classList.toggle('chrono-fin', !texte && restantMs <= ROUGE_MS);
        el.classList.toggle('chrono-grossi', !texte && restantMs <= GROSSI_MS);
        el.classList.toggle('chrono-bientot', part <= 0.25);
    }

    function cacherQuestions(oui) {
        document.querySelector('.chapter-content')?.classList.toggle('chrono-en-attente', oui);
    }

    function fenetreOuverte() { return !!document.getElementById('_native-dialog-overlay'); }

    /** Une fois toutes les fenêtres fermées, et plus aucune sur le point de s'ouvrir. */
    function quandToutEstLu(fn, calmeDepuis = null) {
        const t = compteur();
        if (fenetreOuverte()) calmeDepuis = null;
        else if (calmeDepuis === null) calmeDepuis = t;
        if (calmeDepuis !== null && t - calmeDepuis >= CALME_MS) fn();
        else armer(() => quandToutEstLu(fn, calmeDepuis), 150);
    }

    function annonce() {
        const suite = '\n\nLe temps continue de courir si vous fermez ou rechargez la page. '
            + 'Il démarre dès que vous fermez cette fenêtre.';
        if (!sansRetour()) {
            return `⏱️ Chapitre chronométré : ${enClair(dureeTotaleMs() / 1000)}\n\n`
                + 'Le temps restant est affiché en haut de la page. À la fin, votre copie est rendue '
                + 'automatiquement, avec ce que vous avez saisi.' + suite;
        }
        const sections = [...document.querySelectorAll('.question-section')];
        const ouvertes = sections.filter(estOuverte).length;
        const fin = mode() === 'millionnaire'
            ? 'Temps écoulé = mauvaise réponse : vous devrez recommencer ou rendre.'
            : 'Temps écoulé : votre réponse est gardée telle quelle et la question suivante s\'affiche.';
        return (ouvertes === sections.length
            ? '⏱️ Questions l\'une après l\'autre\n\n'
            : `⏱️ Chapitre chronométré : ${enClair(dureeQuestionMs() / 1000)} par question\n\n${fin}\n\n`)
            + '⛔ Pas de retour en arrière : une question passée ne se rouvre pas.'
            + (ouvertes ? '\n\nLes questions à réponse rédigée ne sont pas chronométrées.' : '') + suite;
    }

    // ------------------------------------------------------------------------
    // ENREGISTREMENT
    // ------------------------------------------------------------------------

    function enregistrer(immediat) {
        const pm = window.ProgressManager, S = window.ChapterSession;
        if (!pm || !S?.studentId) return;
        const sauver = !immediat && typeof pm.saveProgressDiffere === 'function' ? pm.saveProgressDiffere : pm.saveProgress;
        if (typeof sauver !== 'function') return;
        try {
            Promise.resolve(sauver(S.studentId, S.progress))
                .catch(e => console.warn('[Chrono] enregistrement :', e?.message || e));
        } catch (e) { console.warn('[Chrono] enregistrement :', e?.message || e); }
    }

    /** La saisie d'une question qu'on quitte pour de bon (un champ texte n'est sinon enregistré
     *  qu'à la perte du focus). Jamais une réponse à vérifier du Millionnaire. */
    function garderSaisie(section) {
        if (!section?.classList.contains('question-section') || !window.QuestionEngine) return;
        const humain = window.partChezUnHumain?.(section);
        if (!humain && mode() !== 'exam') return;
        window.viderLesBrouillonsEnAttente?.();
        const r = QuestionEngine.evaluate(section);
        const id = section.dataset.questionId;
        if (humain) window.ecrireBrouillon?.(id, r.hasAnswer ? r.userAnswer : null);
        else if (r.hasAnswer) window.syncAnswerToProgress?.(id, r.userAnswer, r.isCorrect, r.isCorrect ? r.points : 0);
    }

    /** Fin du temps global en Millionnaire : une réponse juste saisie mais pas encore vérifiée
     *  compte. Une fausse n'est pas enregistrée, comme d'habitude dans ce mode : 0 point. */
    function garderJustesNonVerifiees() {
        document.querySelectorAll('.question-section').forEach(section => {
            const id = section.dataset.questionId;
            if (window.partChezUnHumain?.(section) || chapitre()?.questions?.[id]?.answered) return;
            const r = QuestionEngine.evaluate(section);
            if (r.hasAnswer && r.isCorrect === true) {
                window.syncAnswerToProgress?.(id, r.userAnswer, true, Number(section.dataset.points) || 0);
            }
        });
    }

    // ------------------------------------------------------------------------
    // DÉROULEMENT
    // ------------------------------------------------------------------------

    function demarrer() {
        if (!estConcerne()) { arreter(); return; }
        const ch = chapitre();
        if (!ch.chrono?.debut) {
            const t = maintenant();
            perdue = false;
            ch.chrono = { debut: t, tentative: Math.max(1, Number(ch.tentative) || 1) };
            if (sansRetour() && etapeCourante()) Object.assign(ch.chrono, { etape: cle(etapeCourante()), debutEtape: t });
            enregistrer(true);
        }
        cacherQuestions(false);
        if (releve === null) releve = relever(tic, RELEVE_MS);
        tic();
    }

    function arreter() {
        if (releve !== null) { arreterReleve(releve); releve = null; }
        document.getElementById(ID_BARRE)?.remove();
        cacherQuestions(false);
        document.querySelector('.chapter-content')?.classList.remove('chrono-actif');
    }

    /** Appelé par ChapterPagination quand une étape s'affiche, sans retour possible. */
    function entrer(etape) {
        const ch = chapitre();
        if (!ch?.chrono?.debut) return;     // annonce encore ouverte : demarrer() posera l'étape
        if (ch.chrono.etape === cle(etape)) return;   // rechargement : le temps déjà passé reste passé
        ch.chrono.etape = cle(etape);
        ch.chrono.debutEtape = maintenant();
        enregistrer(false);
        tic();
    }

    /** « Suivant » : peut-on quitter cette étape ? En Millionnaire, une réponse saisie mais pas
     *  vérifiée l'est ici : on ne pourra pas y revenir, elle serait perdue. */
    function quitter(etape) {
        if (!chapitre()?.chrono?.debut || perdue) return false;
        const id = etape.dataset?.questionId;
        if (mode() === 'millionnaire' && id && !window.partChezUnHumain?.(etape)
            && !chapitre().questions?.[id]?.answered && QuestionEngine.evaluate(etape).hasAnswer) {
            window.studentWorkEditor.handleAnswer(id, etape.dataset.correctionType, Number(etape.dataset.points) || 0);
            if (perdue) return false;
        }
        garderSaisie(etape);
        window.ChapterAntiIA?.masquerTout?.();
        return true;
    }

    async function rendre() {
        if (finEnCours) return;
        finEnCours = true;
        try {
            if (mode() === 'millionnaire') garderJustesNonVerifiees();
            window.ChapterAntiIA?.masquerTout?.();
            await ChapterSubmission.rendreAutomatiquement();
            arreter();
            ChapterSubmission._alertModal('⏱️ Temps écoulé.\n\n'
                + 'Votre copie a été rendue automatiquement, avec ce que vous aviez saisi.');
        } catch (e) {
            console.error('[Chrono] rendu automatique :', e);
        } finally {
            finEnCours = false;
        }
    }

    function finEtape(etape) {
        // Une réponse courte corrigée à la main n'est ni juste ni fausse : saisie, elle est gardée.
        const envoyee = window.partChezUnHumain?.(etape) && QuestionEngine.evaluate(etape).hasAnswer;
        if (mode() === 'millionnaire' && !envoyee) {
            // Une confirmation de rendu ouverte est annulée : la question est perdue, au choix.
            ChapterSubmission._fermerFenetre(false);
            window.ChapterAntiIA?.masquerTout?.();
            window.studentWorkEditor.showMillionnaireChoiceModal(etape.dataset.questionId, true);
            return;
        }
        garderSaisie(etape);
        window.ChapterAntiIA?.masquerTout?.();
        const P = window.ChapterPagination;
        if (P.index >= P.etapes.length - 1) rendre();   // rien après, et on ne revient pas
        else P.avancer();
    }

    function tic() {
        const ch = chapitre();
        if (!estConcerne()) { if (!finEnCours) arreter(); return; }
        if (!ch.chrono?.debut || finEnCours) return;

        if (!sansRetour()) {
            const total = dureeTotaleMs();
            const restant = ch.chrono.debut + total - maintenant();
            afficher(restant, total);
            if (restant <= 0 && pret) rendre();
            return;
        }

        const etape = etapeCourante();
        const total = limiteEtape(etape);
        if (total === null) { afficher(0, 0, '⏱️ Sans limite de temps'); return; }
        if (mode() === 'millionnaire') {
            if (perdue) return;
            // Pas pour une réponse corrigée à la main : enregistrée dès la première lettre.
            if (!window.partChezUnHumain?.(etape) && ch.questions?.[etape.dataset.questionId]?.answered) { afficher(0, 0, '⏱️ Répondu'); return; }
        }
        // Copie passée de « tout affiché » à « question par question » en cours de route.
        if (ch.chrono.etape !== cle(etape) || !ch.chrono.debutEtape) { ch.chrono.etape = null; entrer(etape); return; }
        const restant = ch.chrono.debutEtape + total - maintenant();
        afficher(restant, total);
        if (restant <= 0 && pret) finEtape(etape);
    }

    /**
     * À appeler quand les autres annonces du chapitre sont lancées (chapitre.js).
     * @returns {boolean} le chronomètre joue pour cet apprenant
     */
    function init() {
        if (!estConcerne()) return false;
        document.addEventListener('visibilitychange', tic);
        if (chapitre().chrono?.debut) { demarrer(); return true; }   // déjà parti : il court
        cacherQuestions(true);
        if (sansRetour()) afficher(dureeQuestionMs(), dureeQuestionMs());
        else afficher(dureeTotaleMs(), dureeTotaleMs());
        quandToutEstLu(() => {
            ChapterSubmission._alertModal(annonce());
            quandToutEstLu(demarrer);
        });
        return true;
    }

    return {
        MODES,
        formater,
        libelleCarte,
        libelleTotal,
        estConcerne,
        sansRetour,
        globalEcoule,
        aCommence,
        rangEnCours,
        entrer,
        quitter,
        init,
        tic,
        /** Les réponses sont remises dans la page : la fin du temps peut rendre la copie. */
        reponsesRestaurees() { pret = true; if (releve !== null) tic(); },
        /** Le choix du Millionnaire s'ouvre (studentWorkEditor.showMillionnaireChoiceModal). */
        questionPerdue() { perdue = true; },
        /** Nouvelle tentative (Recommencer) : chapter.chrono a été effacé avec les réponses. */
        recommencer() { if (estConcerne()) demarrer(); },
        /** Pour les bancs : horloges et minuteurs remplaçables. */
        _configurer(o = {}) {
            if (o.horloge) horloge = o.horloge;
            if (o.compteur) compteur = o.compteur;
            if (o.armer) armer = o.armer;
            if (o.relever) relever = o.relever;
            if (o.arreterReleve) arreterReleve = o.arreterReleve;
            base = null;
        }
    };
})();

window.ChapterChrono = ChapterChrono;
