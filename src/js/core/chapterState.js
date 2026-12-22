// jeton : l'élève connecté (accueil), pour son exception de verrou (getExamContext).
export function computeChapterState(progress = {}, chapterConfig = {}, jeton = null) {

    const submissionStatus = progress.submissionStatus || 'not_submitted';
    // Recompté, pas lu : le champ stocké a pu être figé à 0 par une entrée de chapitre
    // incomplète, et l'apprenant aurait vu « 0 % » sur un chapitre qu'il a rempli — ici
    // le pourcentage décide aussi du libellé (« Non commencé » contre « En cours »).
    // Voir compterAvancement dans progressManager.js.
    const percent = window.ProgressManager?.pourcentageAvancement
        ? window.ProgressManager.pourcentageAvancement(progress, chapterConfig)
        : (progress.completionPercent ?? 0);
    const note = progress.noteSur20 ?? progress.noteAttribuee ?? null;

    const examContext = getExamContext(progress, chapterConfig, jeton);
    const isExamMode = examContext.isExamMode;
    const chapterMode = examContext._debug?.chapterMode || 'normal';
    // Verrou manuel (direct) OU date limite figée dépassée pour cet élève, sauf exception accordée
    const isTeacherLocked = examContext.isTeacherLocked === true;

    // Validé — prime sur tout, verrou compris (même ordre que getChapterBadgeState côté
    // formateur). Un chapitre d'examen est souvent verrouillé une fois l'épreuve passée :
    // testé après le verrou, la note publiée disparaissait (« Note: -- », « 🔒 Verrouillé »).
    // Le verrou garde son effet sur l'accès au chapitre ; le corrigé reste consultable.
    if (submissionStatus === 'validated') {
        return {
            status: 'validated',
            label: isTeacherLocked ? '✅ Correction publiée · 🔒' : '✅ Correction publiée',
            note,
            percent,
            locked: isTeacherLocked,
            bilanLocked: false,
            chapterMode,
        };
    }

    // Verrouillé par le formateur
    if (isTeacherLocked) {
        return {
            status: percent > 0 ? 'locked_inprogress' : 'locked',
            label: percent > 0 ? '🔒 Verrouillé (progression conservée)' : '🔒 Verrouillé',
            note: null,
            percent,
            locked: true,
            bilanLocked: true,
            chapterMode,
        };
    }

    // 🔁 Entraînement : rien à rendre ni à noter, le chapitre se rejoue à volonté — sauf pour qui
    // l'avait commencé dans un autre mode, qui le garde (getExamContext, isEntrainementMode).
    if (examContext.isEntrainementMode) {
        return {
            status: 'entrainement',
            label: '🔁 Entraînement',
            note: null,
            percent: 0,
            locked: false,
            bilanLocked: true,
            chapterMode: 'entrainement',
        };
    }

    // Retourné pour retouche
    if (submissionStatus === 'returned_for_revision') {
        return {
            status: 'returned_for_revision',
            label: '🔄 Retourné pour retouche',
            note: null,
            percent,
            locked: false,
            bilanLocked: false,
            chapterMode,
        };
    }

    // Rendu — en attente
    if (submissionStatus === 'submitted') {
        return {
            status: 'submitted',
            label: '📝 Rendu - En attente de correction',
            note: null,
            percent,
            locked: false,
            bilanLocked: false,
            chapterMode,
        };
    }

    // Rendu en retard
    if (submissionStatus === 'late_submitted') {
        return {
            status: 'late_submitted',
            label: '⚠️ Rendu - En retard',
            note: null,
            percent,
            locked: false,
            bilanLocked: false,
            chapterMode,
        };
    }

    // 📚 Non suivi (getExamContext.js, nonSuiviPourEleve) : disponible, pas encore à rendre — ni date
    // limite ni retard ; l'avancement reste affiché.
    if (typeof window.nonSuiviPourEleve === 'function' && window.nonSuiviPourEleve(chapterConfig, jeton)) {
        return {
            status: 'nonSuivi',
            label: percent > 0 ? '📚 Non suivi · en cours' : '📚 Non suivi',
            note: null,
            percent,
            locked: false,
            bilanLocked: percent === 0,
            chapterMode,
        };
    }

    // Mode examen (seulement si pas encore rendu)
    if (isExamMode) {
        return {
            status: percent > 0 ? 'exam_in_progress' : 'exam',
            label: percent > 0 ? '⛔ Examen en cours' : '⛔ Examen - Non commencé',
            note: null,
            percent,
            locked: false,
            bilanLocked: true,
            chapterMode,
        };
    }

    // En cours
    if (percent > 0) {
        return {
            status: 'inprogress',
            label: '⏳ En cours',
            note: null,
            percent,
            locked: false,
            bilanLocked: false,
            chapterMode,
        };
    }

    // Non commencé
    return {
        status: 'not_started',
        label: '⬜ Non commencé',
        note: null,
        percent,
        locked: false,
        bilanLocked: true,
        chapterMode,
    };
}