/**
 * progressManager.js - Gestion centralisée de la progression des apprenants
 * 
 * Ce fichier fournit une interface unifiée pour stocker et récupérer la progression
 * des apprenants selon la structure standard définie dans PROGRESSION_FORMAT.md
 */

// ============================================================================
// CONFIGURATION
// ============================================================================

const ALLOW_MULTIPLE_ATTEMPTS = true; // Autoriser plusieurs tentatives par question

// ============================================================================
// CONSTANTES DE STOCKAGE
// ============================================================================

const PROGRESS_STORAGE_KEY = 'student_progress';

// ============================================================================
// FONCTIONS UTILITAIRES
// ============================================================================

/**
 * Récupère l'ID du chapitre courant depuis l'URL
 * @returns {string|null} L'ID du chapitre ou null
 */
function getCurrentChapterId() {
    // Source la plus fiable : variable globale définie par chapter_template.html
    if (window.currentChapitreId) return window.currentChapitreId;

    // Nouvelle méthode : depuis les paramètres URL (?chapitre=1)
    const urlParams = new URLSearchParams(window.location.search);
    const chapitreParam = urlParams.get('chapitre');
    if (chapitreParam) return chapitreParam;

    return null;
}


/**
 * Récupère l'ID de l'apprenant courant
 * @returns {string|null} L'ID de l'apprenant ou null
 */
function getCurrentStudentId() {
    const urlParams = new URLSearchParams(window.location.search);

    // Identité portée par l'URL — aperçu formateur ou simulation, avec session
    // formateur (cf. Parcours.identiteParUrl) : le student_id doit primer sur toute
    // session élève restée active dans cet onglet, sinon on afficherait et on
    // écrirait sous le mauvais apprenant.
    const identiteParUrl = !!(window.Parcours && Parcours.identiteParUrl && Parcours.identiteParUrl());
    if (identiteParUrl && urlParams.has('student_id')) {
        return urlParams.get('student_id');
    }

    // Récupérer le token depuis sessionStorage (utilisé par dataStorage.js)
    const SESSION_KEY = 'current_student_token';
    const token = sessionStorage.getItem(SESSION_KEY);
    if (token) {
        return token;
    }

    // Mode vue formateur : vérifier le paramètre student_id dans l'URL
    if (urlParams.has('student_id')) {
        return urlParams.get('student_id');
    }

    // Fallback: vérifier dans l'URL ou un paramètre studentId
    if (urlParams.has('studentId')) {
        return urlParams.get('studentId');
    }

    // Dernier fallback: utiliser un ID par défaut
    return 'anonymous';
}

/**
 * Récupère la progression d'un apprenant depuis le stockage
 * @param {string} studentId - L'ID de l'apprenant
 * @returns {Promise<Object|null>} La progression ou null
 */
// Lecture brute, par le chemin de la page (Parcours.scoped.student décide direct ou pont).
// options.strict : une panne lève, en direct comme par le pont (storage.get) — sans cela, le
// chemin direct rendait null sur panne, et la « lecture stricte » du 19/10 ne protégeait que
// le pont (NERJAT Ayeley, P100, 20/10/2026).
async function lireProgression(studentId, options = {}) {
    if (window.Parcours && Parcours.scoped && Parcours.scoped.student) {
        return Parcours.scoped.student.get(`student_${studentId}_progress`, options);
    }
    // Fallback pour les pages sans Parcours
    return storage.get(`student_${studentId}_progress`, options);
}

// Préchargement (19/10/2026) : la page de chapitre lance la lecture de la progression dès
// DOMContentLoaded, en parallèle de cours.json, au lieu de l'attendre ; loadProgress la
// consomme ensuite, une fois. Elle est STRICTE, pour que loadProgress strict relaie une panne ;
// un appelant non strict qui la trouve en panne relit, lui, avec repli sur le cache.
const _progressionsPrechargees = new Map();
function prechargerProgression(studentId) {
    if (!studentId || _progressionsPrechargees.has(studentId)) return;
    const promesse = lireProgression(studentId, { strict: true });
    promesse.catch(() => {});   // elle sera relue par loadProgress : pas de rejet orphelin
    _progressionsPrechargees.set(studentId, promesse);
}

/**
 * 📌 Le chapitre que la page doit afficher pour la copie de l'apprenant (lot 3, 04/12/2026) : SA version si elle a
 * noté une autre que la version publiée (core/versionsChapitres.js), sinon le chapitre publié. Appelée par
 * chapter_template.html AVANT d'écrire les questions dans la page. La progression est lue par le préchargement, qui
 * reste à consommer par loadProgress : rien n'est lu deux fois. Simulation (purgée d'abord) : le chapitre publié.
 * @returns {Promise<{config: Object, introuvable: boolean}>} introuvable : la version de la copie n'a pas pu être
 *   chargée — la page s'ouvre alors en lecture seule (chapitre.js), jamais sur la version publiée en écrivant.
 */
async function versionDeLaPage(chapitrePublie) {
    const neutre = { config: chapitrePublie, introuvable: false };
    if (!chapitrePublie || typeof window === 'undefined' || !window.VersionsChapitres) return neutre;
    if (window.Simulation && Simulation.active && Simulation.active()) return neutre;
    const id = getCurrentStudentId();
    if (!id || id === 'anonymous') return neutre;
    let progression = null;
    try {
        const vueFormateur = !!(window.Parcours && Parcours.estVueFormateur && Parcours.estVueFormateur());
        if (vueFormateur) {
            progression = await lireProgression(id);
        } else {
            prechargerProgression(id);
            progression = await (_progressionsPrechargees.get(id) || lireProgression(id));
        }
    } catch (_) {
        return neutre;   // progression illisible : la page s'ouvrira en lecture seule (initProgression)
    }
    const entree = progression && progression.chapters ? progression.chapters[chapitrePublie.id] : null;
    return window.VersionsChapitres.pourLaCopie(chapitrePublie, entree);
}

async function loadProgress(studentId, options = {}) {
    const strict = !!(options && options.strict);
    try {
        const prechargee = _progressionsPrechargees.get(studentId);
        if (prechargee) {
            _progressionsPrechargees.delete(studentId);
            try {
                return await prechargee;
            } catch (e) {
                if (strict) throw e;
                // non strict : relecture ordinaire ci-dessous, dernière valeur connue permise
            }
        }
        return await lireProgression(studentId, { strict });
    } catch (e) {
        console.error('❌ Erreur lors du chargement de la progression:', e);
        // strict : la panne remonte, pour qu'on ne la confonde pas avec « pas de progression »
        // (getOrCreateStudentProgress créerait sinon une progression vide par-dessus celle du
        // serveur). Les autres appelants gardent null, comme avant.
        if (options && options.strict) throw e;
        return null;
    }
}



// Champs d'une question écrits par le FORMATEUR depuis un autre appareil (correction en
// salle, tableau de bord). arSaisiAt suit l'AR : un nouvel AR le remet à null.
const CHAMPS_CORRECTION_FORMATEUR = [
    'teacherScore', 'teacherComment', 'teacherFeedback', 'manualCorrectionStatus',
    'correctedBy', 'correctedAt',
    'arPoints', 'arAppreciation', 'arHash', 'arEmisAt', 'arEmisPar', 'arSaisiAt'
];

/** Date de la dernière intervention du formateur sur une question ('' si aucune). */
function dateCorrection(question) {
    const dates = [question?.correctedAt, question?.arEmisAt].filter(Boolean).sort();
    return dates.length ? dates[dates.length - 1] : '';
}

// Champs d'un CHAPITRE écrits par le formateur : la publication (validatedAt, note sur 20,
// tentative retenue), la reprise demandée, l'appréciation générale et le bonus/pénalité.
// submissionStatus n'en est pas : il se déduit des dates (recomputeSubmissionStatus), et
// submittedAt appartient à l'apprenant.
const CHAMPS_CHAPITRE_FORMATEUR = [
    'validatedAt', 'revisionRequestedAt', 'noteAttribuee', 'tentativeRetenue',
    'globalComment', 'coursePenalty', 'coursePenaltyComment',
    'teacherComment', 'teacherFeedbackSummary', 'correctedBy', 'teacherMonitoring'
];

/**
 * Date de la dernière intervention du formateur sur un chapitre ('' si aucune) : publication,
 * reprise demandée, enregistrement daté par XPro (teacherMonitoring.lastTeacherActionAt), ou
 * correction d'une de ses questions.
 */
function dateActionFormateurChapitre(chapitre) {
    const dates = [chapitre?.validatedAt, chapitre?.revisionRequestedAt, chapitre?.teacherMonitoring?.lastTeacherActionAt];
    Object.values(chapitre?.questions || {}).forEach(q => dates.push(dateCorrection(q)));
    const triees = dates.filter(Boolean).sort();
    return triees.length ? triees[triees.length - 1] : '';
}

/** Même tentative : une tentative de plus (« Recommencer ») est une autre copie. */
function memeTentative(a, b) {
    return (Number(a?.tentative) || 1) === (Number(b?.tentative) || 1);
}

/** Même rendu : un rendu fait depuis par cette page en fait une autre copie. */
function memeRendu(a, b) {
    return (a?.submittedAt || null) === (b?.submittedAt || null);
}

/**
 * 📅 La date limite figée d'un chapitre est au formateur (01/12/2026). La page ne la pose qu'en
 * figeant le chapitre (premier démarrage) et ne l'efface qu'en le défigeant (« Recommencer ») :
 * frozenAt change alors. Entre-temps, seul le formateur la change dans le stockage (« Échéances du
 * parcours » de XPro, date individuelle de la fiche élève), sans toucher à frozenAt. Une page restée
 * ouverte la réécrivait avec la date lue à son ouverture — XPro disait « variable » pour une date
 * posée à tous (1NSI, P002 II.1). Même figeage des deux côtés : la date du stockage fait foi, et le
 * retard d'une copie rendue se rejuge sur elle, comme fixerSuiviEleves dans XPro.
 * @returns {boolean} vrai si la page a repris la date du stockage
 */
function reprendreDateLimiteFormateur(chapitreLocal, chapitreEnregistre) {
    if (!chapitreLocal || !chapitreEnregistre) return false;
    if (chapitreLocal.frozenAt == null || chapitreLocal.frozenAt !== chapitreEnregistre.frozenAt) return false;
    const active = chapitreEnregistre.frozenDateLimitEnabled === true;
    const date = chapitreEnregistre.frozenEndDate || null;
    if ((chapitreLocal.frozenDateLimitEnabled === true) === active && (chapitreLocal.frozenEndDate || null) === date) return false;
    chapitreLocal.frozenDateLimitEnabled = active;
    chapitreLocal.frozenEndDate = date;
    if (memeRendu(chapitreEnregistre, chapitreLocal)) rejugerRetard(chapitreLocal, active ? date : null);
    return true;
}

/** L'apprenant n'a pas touché à cette question depuis que la page l'a lue. */
function memeReponse(locale, distante) {
    return Boolean(locale?.answered) === Boolean(distante?.answered)
        && JSON.stringify(locale?.answer ?? null) === JSON.stringify(distante?.answer ?? null);
}

// arSaisiAt est écrit par l'APPRENANT (il saisit l'AR sur sa page) : la reprise d'un chapitre ne
// l'écrase pas ; seul un AR plus récent le remet à null (règle question par question).
const CHAMPS_CORRECTION_REPRIS_AVEC_LE_CHAPITRE = CHAMPS_CORRECTION_FORMATEUR.filter(c => c !== 'arSaisiAt');

/** Recopie champ par champ, absence comprise : la version enregistrée fait foi. */
function recopierChamps(cible, source, champs) {
    champs.forEach(champ => {
        if (Object.prototype.hasOwnProperty.call(source, champ)) cible[champ] = source[champ];
        else delete cible[champ];
    });
}

/**
 * La progression s'enregistre en objet entier : la page de l'apprenant, restée ouverte
 * pendant que le formateur corrige sur son téléphone, écraserait cette correction à sa
 * sauvegarde suivante (un brouillon d'une autre question suffit). Avant d'écrire, on
 * relit la version enregistrée et on reprend la correction du formateur quand elle est
 * plus récente que celle connue ici.
 *
 * DEUX NIVEAUX. Le chapitre d'abord : le formateur y est intervenu depuis que cette page
 * l'a lu, sur le même rendu — on reprend alors ce qu'il a écrit sur le chapitre
 * (publication, note sur 20, appréciation générale, bonus/pénalité) et, sur chaque question
 * à laquelle l'apprenant n'a pas touché depuis (memeReponse), sa correction telle qu'elle
 * est enregistrée, ligne remise « à corriger » comprise. Sans cela une correction PUBLIÉE
 * depuis XPro (P001 ch1, 12/11/2026) revenait « Rendu, 28 à corriger » à la sauvegarde
 * suivante de l'apprenant, qui travaillait sur le chapitre d'après : seules les questions
 * étaient protégées, et seulement quand elles portaient une date de correction. Une question
 * que l'apprenant vient de changer (atelier : il répond pendant que le formateur corrige une
 * autre consigne) ne prend que la correction plus récente que la sienne, comme avant.
 * Ensuite, hors de ce cas, question par question, comme avant.
 *
 * Une autre tentative (« Recommencer ») n'est jamais touchée : la correction de la tentative
 * précédente ne s'y pose pas.
 *
 * Relue au SERVEUR (serveur: true), jamais dans le cache : dans les 15 s qui suivent une
 * écriture de cette page, storage.get rend la valeur écrite (FENETRE_ECRITURE_MS), et une
 * correction arrivée entre deux réponses rapprochées passait inaperçue. Une relecture
 * périmée ne fait pas de mal : on ne reprend que du plus récent.
 *
 * Indispensable depuis que l'émission de l'AR inscrit la note (2026-10-05). Une relecture
 * impossible n'empêche pas d'enregistrer : on écrit comme avant.
 */
async function conserverCorrectionsFormateur(studentId, progress) {
    let enregistree = null;
    try {
        // lireProgression et non loadProgress : la lecture préchargée revient à l'ouverture
        // de la page, pas à cette garde.
        enregistree = await lireProgression(studentId, { serveur: true });
    } catch (_) {
        return;
    }
    if (!enregistree?.chapters || enregistree === progress) return;

    let reprise = false;
    Object.entries(enregistree.chapters).forEach(([chapterId, chapitreEnregistre]) => {
        const chapitreLocal = progress.chapters?.[chapterId];
        // 📅 La date limite figée, que le formateur a pu changer entre-temps (01/12/2026).
        if (reprendreDateLimiteFormateur(chapitreLocal, chapitreEnregistre)) reprise = true;
        if (!chapitreLocal?.questions || !chapitreEnregistre) return;
        if (!memeTentative(chapitreEnregistre, chapitreLocal)) return;

        if (memeRendu(chapitreEnregistre, chapitreLocal)
            && dateActionFormateurChapitre(chapitreEnregistre) > dateActionFormateurChapitre(chapitreLocal)) {
            recopierChamps(chapitreLocal, chapitreEnregistre, CHAMPS_CHAPITRE_FORMATEUR);
            Object.entries(chapitreEnregistre.questions || {}).forEach(([questionId, distante]) => {
                const locale = chapitreLocal.questions[questionId];
                // Une question que cette page n'a jamais ouverte (copie papier notée par le
                // formateur) : elle est reprise entière.
                if (!locale) { chapitreLocal.questions[questionId] = { ...distante }; return; }
                if (dateCorrection(distante) > dateCorrection(locale)) {
                    CHAMPS_CORRECTION_FORMATEUR.forEach(champ => {
                        if (distante[champ] !== undefined) locale[champ] = distante[champ];
                    });
                } else if (memeReponse(locale, distante)) {
                    recopierChamps(locale, distante, CHAMPS_CORRECTION_REPRIS_AVEC_LE_CHAPITRE);
                }
            });
            // L'étiquette se déduit des dates ; celle du formateur (« late_submitted » gardé)
            // sert de point de départ, puisque c'est la même copie.
            if (chapitreEnregistre.submissionStatus) chapitreLocal.submissionStatus = chapitreEnregistre.submissionStatus;
            recomputeChapterStats(chapitreLocal);
            reprise = true;
            return;
        }

        let touche = false;
        Object.entries(chapitreEnregistre?.questions || {}).forEach(([questionId, distante]) => {
            const locale = chapitreLocal.questions[questionId];
            if (!locale || dateCorrection(distante) <= dateCorrection(locale)) return;
            CHAMPS_CORRECTION_FORMATEUR.forEach(champ => {
                if (distante[champ] !== undefined) locale[champ] = distante[champ];
            });
            touche = true;
        });
        if (touche) {
            recomputeChapterStats(chapitreLocal);
            reprise = true;
        }
    });
    if (reprise) recomputeGlobalStats(progress);
}

/**
 * Sauvegarde la progression d'un apprenant dans le stockage
 * @param {string} studentId - L'ID de l'apprenant
 * @param {Object} progress - La progression à sauvegarder
 */
async function saveProgress(studentId, progress) {
    // Entraînement sur un chapitre corrigé (chapter/chapterEntrainement.js) : la page travaille
    // sur un clone vidé de la progression, rien ne doit s'écrire — la copie corrigée reste intacte.
    if (typeof ChapterSession !== 'undefined' && ChapterSession && ChapterSession.entrainement) return;
    // La page a ouvert la progression sans avoir pu la lire (panne) : rien ne doit s'écrire,
    // l'objet en mémoire est vide et écraserait celle du serveur (cf. chapitre.js, initProgression).
    if (typeof ChapterSession !== 'undefined' && ChapterSession && ChapterSession.ecritureBloquee) {
        console.warn('[progressManager] écriture refusée : la progression n\'a pas pu être lue à l\'ouverture');
        return;
    }
    retirerHistoriques(progress);   // plus d'historique des tentatives (19/11/2026)
    // Une sauvegarde immédiate écrit la progression la plus récente : une sauvegarde groupée en
    // attente pour cet élève n'a plus lieu d'être.
    annulerDifferee(studentId);
    // UNE SAUVEGARDE À LA FOIS PAR ÉLÈVE (19/11/2026). Chaque réponse sauvegarde : une relecture
    // (conserverCorrectionsFormateur) puis une écriture de toute la progression. Quand l'élève
    // répond vite, ces chaînes se superposaient et saturaient les connexions du navigateur, jusqu'à
    // dépasser le délai et finir en file d'attente. La suivante attend la fin de la précédente,
    // et seule la dernière progression reçue entre-temps est sauvegardée — elle contient tout.
    const unique = window.uneEcritureALaFois;
    if (typeof unique === 'function') {
        return unique('sauvegarde:' + studentId, progress, (p) => _sauvegarder(studentId, p), _sauvegardesEnVol);
    }
    return _sauvegarder(studentId, progress);
}
const _sauvegardesEnVol = new Map();

// NE PAS RÉÉCRIRE L'IDENTIQUE (19/11/2026). Appwrite n'accepte que 120 écritures par minute pour
// toute la salle (mesuré) : une progression qui n'a pas changé depuis la dernière envoyée — même
// case recochée, sauvegarde automatique sans modification — n'est pas réécrite. L'empreinte ignore
// `lastUpdated`, que chaque sauvegarde changeait.
const _empreintesEnvoyees = new Map();   // studentId → empreinte de la dernière progression envoyée
function empreinteProgression(progress) {
    try {
        return JSON.stringify(progress, (cle, valeur) => (cle === 'lastUpdated' ? undefined : valeur));
    } catch (_) {
        return null;
    }
}

function cleProgression(studentId) {
    const prefixe = (window.Parcours && Parcours.scoped && Parcours.scoped.student && Parcours.scoped.student.prefix) || '';
    return prefixe + `student_${studentId}_progress`;
}

async function _sauvegarder(studentId, progress) {
    try {
        await conserverCorrectionsFormateur(studentId, progress);

        const empreinte = empreinteProgression(progress);
        if (empreinte !== null && _empreintesEnvoyees.get(studentId) === empreinte) {
            // Rien de neuf : la copie de sécurité de la sauvegarde groupée n'a plus d'objet.
            if (window.SyncManager && typeof SyncManager.retirerDifferee === 'function') {
                SyncManager.retirerDifferee(cleProgression(studentId));
            }
            return;
        }
        progress.lastUpdated = new Date().toISOString();

        // Utiliser Parcours.scoped.student si disponible
        if (window.Parcours && Parcours.scoped && Parcours.scoped.student) {
            await Parcours.scoped.student.set(`student_${studentId}_progress`, progress);
        } else {
            // Fallback pour les pages sans Parcours
            const key = `student_${studentId}_progress`;
            await storage.set(key, progress);
        }
        // Envoyée, ou mise en file d'attente pour être rejouée : dans les deux cas elle partira.
        if (empreinte !== null) _empreintesEnvoyees.set(studentId, empreinte);
    } catch (e) {
        console.error('❌ Erreur lors de la sauvegarde de la progression:', e);
    }
}

// SAUVEGARDE GROUPÉE (19/11/2026). Chaque réponse — en Examen, chaque case cochée — écrivait toute
// la progression : en classe, la salle dépassait les 120 écritures par minute d'Appwrite. La
// progression est désormais gardée tout de suite dans le navigateur (storage.noterEnAttente :
// cache et file d'attente, qui survivent à la fermeture de la page), et envoyée
// DELAI_SAUVEGARDE_GROUPEE_MS après la DERNIÈRE réponse — une écriture pour une rafale. Les gestes
// qui engagent (rendre, recommencer, verrouiller…) gardent saveProgress, immédiat, qui annule
// l'attente. Quitter la page ou l'onglet envoie aussitôt ce qui attend.
const DELAI_SAUVEGARDE_GROUPEE_MS = 3000;
const _differees = new Map();   // studentId → { minuterie, progress }

function annulerDifferee(studentId) {
    const d = _differees.get(studentId);
    if (!d) return;
    clearTimeout(d.minuterie);
    _differees.delete(studentId);
}

async function saveProgressDiffere(studentId, progress) {
    if (typeof ChapterSession !== 'undefined' && ChapterSession && (ChapterSession.entrainement || ChapterSession.ecritureBloquee)) return;
    retirerHistoriques(progress);   // plus d'historique des tentatives (19/11/2026)
    // Écriture par la fonction serveur (pont, constaté ou choisi — 19/11/2026) : la copie gardée
    // dans le navigateur porte de quoi être rejouée PAR LE PONT si la page se ferme avant l'envoi.
    // Stockage local (Electron/SQLite) : pas de file d'attente locale, on sauvegarde comme avant.
    const cleStudent = `student_${studentId}_progress`;
    let pont = null;
    try {
        const s = window.Parcours && Parcours.scoped;
        if (s && typeof s.ecritureParPont === 'function' && await s.ecritureParPont()) {
            pont = typeof s.infoPont === 'function' ? s.infoPont(cleStudent) : null;
            if (!pont) return saveProgress(studentId, progress);
        }
    } catch (_) { pont = null; }
    const gardee = window.storage && typeof window.storage.noterEnAttente === 'function'
        && window.storage.noterEnAttente(cleProgression(studentId), progress, pont || undefined);
    if (!gardee) return saveProgress(studentId, progress);

    const d = _differees.get(studentId);
    if (d) clearTimeout(d.minuterie);
    _differees.set(studentId, {
        progress,
        minuterie: setTimeout(() => {
            _differees.delete(studentId);
            saveProgress(studentId, progress);
        }, DELAI_SAUVEGARDE_GROUPEE_MS),
    });
}

/** Envoie tout de suite les sauvegardes groupées en attente (page ou onglet quitté). */
function envoyerDifferees() {
    for (const [studentId, d] of [..._differees.entries()]) {
        clearTimeout(d.minuterie);
        _differees.delete(studentId);
        saveProgress(studentId, d.progress);
    }
}
if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('pagehide', envoyerDifferees);
    if (typeof document !== 'undefined' && document && typeof document.addEventListener === 'function') {
        document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'hidden') envoyerDifferees();
        });
    }
}

/**
 * La garde des corrections du formateur, au REJEU d'une progression restée en file d'attente
 * (storage.js, SyncManager._rejouer). Écrite au moment d'un échec, cette progression ne voyait pas
 * une correction publiée depuis : la rejouer telle quelle l'effaçait. Elle passe donc par la même
 * garde que saveProgress — mais seulement si c'est la clé que CETTE page lit (même parcours, même
 * élève) : une copie d'un autre parcours est rejouée telle quelle.
 */
window.StorageRejeu = {
    async avantRejeu(op) {
        if (!op || op.type !== 'set' || !op.value || typeof op.value !== 'object') return op && op.value;
        const m = /student_(.+)_progress$/.exec(String(op.key || ''));
        if (!m) return op.value;
        const studentId = m[1];
        const prefixe = (window.Parcours && Parcours.scoped && Parcours.scoped.student && Parcours.scoped.student.prefix) || '';
        if (op.key !== prefixe + `student_${studentId}_progress`) return op.value;
        await conserverCorrectionsFormateur(studentId, op.value);
        return op.value;
    }
};

/**
 * Initialise une nouvelle progression pour un apprenant
 * @param {string} studentId - L'ID de l'apprenant
 * @param {string} studentName - Le nom de l'apprenant
 * @param {string} contentHash - Le hash du contenu des chapitres
 * @returns {Object} La nouvelle progression
 */
function initProgress(studentId, studentName, contentHash) {
    return {
        studentId,
        studentName,
        contentHash,
        startedAt: new Date().toISOString(),
        lastUpdated: new Date().toISOString(),
        completedChapters: 0,
        totalScore: 0,
        chapters: {}
    };
}

/**
 * Date limite d'un chapitre pour UN apprenant, avant tout gel.
 *
 * La date réglée sur le chapitre (`endDate`) n'est qu'un modèle : à l'attribution d'un parcours,
 * XSpro pose pour chaque élève sa propre date dans `datesEleves` (chapter_config), qui prime.
 * Un jeton présent avec `null` veut dire « pas de date pour cet élève » — à ne pas confondre avec
 * un jeton absent, qui retombe sur la date du chapitre (élève attribué hors de XSpro).
 *
 * @param {Object} config - configuration effective du chapitre (statique + chapter_config)
 * @param {string} [jeton] - identifiant de l'apprenant (studentId de sa progression)
 * @returns {{ active: boolean, date: string|null }}
 */
function dateLimiteDuChapitre(config, jeton) {
  const propres = config && config.datesEleves;
  if (jeton && propres && Object.prototype.hasOwnProperty.call(propres, jeton)) {
    const date = propres[jeton] || null;
    return { active: !!date, date };
  }
  return { active: config?.dateLimitEnabled === true, date: config?.endDate || null };
}

/**
 * Initialise un chapitre dans la progression
 * @param {Object} chapterConfig - La configuration du chapitre depuis cours.chapters_index.json
 * @param {string} [jeton] - l'apprenant, pour figer SA date limite (dateLimiteDuChapitre)
 * @returns {Object} La structure du chapitre initialisée
 */
// ============================================================================
// TIRAGE DE x QUESTIONS PARMI y (20/10/2026)
// ============================================================================
// Réglage `nombreQuestions` (chapter_config) en Examen, Blind et Millionnaire : chaque
// apprenant reçoit x questions tirées au hasard parmi les y du chapitre, à son PREMIER
// démarrage, et la liste est figée dans son chapitre (`questionsTirees`, comme
// frozenChapterMode) : rechargements et « Recommencer » la gardent. x ≥ y, 0 ou vide, ou
// un autre mode : null = toutes les questions. Sa progression ne contient que les questions
// tirées, et TOUTES les vues (page, bilan, corrigé, correction, suivi, XPro) passent par
// questionsDuChapitre() au lieu de chapterConfig.questions. La note sur 20 porte sur les
// points des questions tirées. Les cours ne sont jamais tirés.
//
// Une question tirée puis retirée de la publication est ignorée (l'apprenant en a une de
// moins) ; une question ajoutée après le tirage n'est jamais proposée à cet apprenant.

const MODES_TIRAGE = ['exam', 'blind', 'millionnaire', 'entrainement'];

/** Une question peut-elle être tirée ? Même règle que l'affichage (isQuestionValid, core/utils.js). */
function questionTirable(q) {
    if (typeof window !== 'undefined' && typeof window.isQuestionValid === 'function') return window.isQuestionValid(q);
    if (!q || !q.questionText || !String(q.questionText).trim()) return false;
    if ((q.type === 'qcm' || q.type === 'selection') && (!Array.isArray(q.options) || q.options.length === 0)) return false;
    return true;
}

/** Entier aléatoire dans [0, max[, par crypto.getRandomValues quand il existe. */
function entierAleatoire(max) {
    try {
        const source = (typeof crypto !== 'undefined' && crypto && crypto.getRandomValues) ? crypto
            : (typeof window !== 'undefined' && window.crypto && window.crypto.getRandomValues) ? window.crypto : null;
        if (source) {
            const tableau = new Uint32Array(1);
            source.getRandomValues(tableau);
            return tableau[0] % max;
        }
    } catch (_) { /* repli ci-dessous */ }
    return Math.floor(Math.random() * max);
}

/**
 * Tire les questions d'un apprenant pour cette config EFFECTIVE (mode et nombreQuestions).
 * @returns {string[]|null} les identifiants tirés, dans l'ordre publié ; null = toutes
 */
function tirerQuestions(chapterConfig) {
    if (!chapterConfig) return null;
    const mode = chapterConfig.chapterMode || (chapterConfig.examMode ? 'exam' : 'normal');
    const nombre = Math.floor(Number(chapterConfig.nombreQuestions));
    if (!MODES_TIRAGE.includes(mode) || !(nombre > 0)) return null;
    const pool = (Array.isArray(chapterConfig.questions) ? chapterConfig.questions : []).filter(questionTirable);
    if (nombre >= pool.length) return null;
    const rangs = pool.map((_, i) => i);
    for (let i = rangs.length - 1; i > 0; i--) {          // Fisher-Yates
        const j = entierAleatoire(i + 1);
        [rangs[i], rangs[j]] = [rangs[j], rangs[i]];
    }
    return rangs.slice(0, nombre).sort((a, b) => a - b).map(i => String(pool[i].id));
}

/**
 * LES QUESTIONS DE CET APPRENANT : celles de SA version du chapitre, réduites à son tirage s'il en a
 * un. Seule source pour toutes les vues ; sans tirage, la liste complète.
 *
 * 📌 UNE COPIE COMMENCÉE VIT AVEC SA VERSION (« ce qui est fait est fait », décision de l'utilisateur du
 * 04/12/2026, remplace la règle du 01/12 « figée au rendu ») : à son premier enregistrement, la copie note la
 * version publiée du chapitre (`versionChapitre`, noterVersionPubliee) et lit ensuite toujours celle-là — en
 * cours, rendue, en reprise, corrigée (core/versionsChapitres.js). Seule une réinitialisation, ou le geste admin
 * de XPro « Relire la version publiée », la fait repartir de la version publiée. Les réglages (mode, dates…)
 * restent lus en direct. COPIE dans XPro : questionsDeLEleve (formulaireProgressionApprenant.js).
 *
 * La version doit avoir été chargée avant (VersionsChapitres.precharger / pourLaCopie) : sinon, la version
 * publiée, avec un avertissement dans la console.
 */
function questionsDuChapitre(chapterConfig, chapitre) {
    return questionsPubliees(configDeLaCopie(chapterConfig, chapitre), chapitre);
}

/** Le chapitre tel que cette copie le voit : réglages du chapitre publié, contenu de SA version (déjà chargée). */
function configDeLaCopie(chapterConfig, chapitre) {
    if (typeof window !== 'undefined' && window.VersionsChapitres) {
        return window.VersionsChapitres.configDeLaCopie(chapterConfig, chapitre);
    }
    return chapterConfig;
}

/** Les questions de ce chapitre (tel que donné) pour cet apprenant : son tirage, sinon toutes. */
function questionsPubliees(chapterConfig, chapitre) {
    const toutes = (chapterConfig && Array.isArray(chapterConfig.questions)) ? chapterConfig.questions : [];
    const tirees = chapitre && Array.isArray(chapitre.questionsTirees) ? chapitre.questionsTirees : null;
    if (!tirees) return toutes;
    const garde = new Set(tirees.map(String));
    return toutes.filter(q => garde.has(String(q.id)));
}

const STATUTS_RENDUS = ['submitted', 'late_submitted', 'validated'];

/** La date du rendu d'une copie rendue (ou validée), sinon null. */
function dateDuRendu(chapitre) {
    if (!chapitre || !STATUTS_RENDUS.includes(chapitre.submissionStatus)) return null;
    return chapitre.submittedAt || chapitre.validatedAt || null;
}

/**
 * 📌 La copie note la version publiée du chapitre (`versionChapitre`), si elle n'en a pas encore : à son premier
 * enregistrement (initChapter, gelerContexteChapitre) et, une seule fois, pour une copie commencée avant le lot 3
 * (ensureChapterInitialized). L'ancienne liste figée au rendu (`questionsAuRendu`, 01/12/2026) disparaît alors.
 * Rend true si la copie a changé. Le mode Entraînement n'écrit rien : il ne passe pas ici.
 */
function noterVersionPubliee(chapitre, chapterConfig) {
    if (!chapitre || !chapterConfig) return false;
    let change = false;
    if (!chapitre.versionChapitre && typeof chapterConfig.version === 'string' && chapterConfig.version) {
        chapitre.versionChapitre = chapterConfig.version;
        change = true;
    }
    if (chapitre.versionChapitre && 'questionsAuRendu' in chapitre) {
        delete chapitre.questionsAuRendu;
        change = true;
    }
    return change;
}

/**
 * 📌 « Relire la version publiée » (geste admin de XPro, lot 3, 04/12/2026) : la copie quitte SA version du chapitre
 * pour la version publiée. Les réponses aux questions que la version publiée n'a plus sont PERDUES (leurs entrées
 * sont retirées, le formateur en est prévenu avant) ; les questions nouvelles entrent vierges, dans la limite du
 * tirage de l'apprenant s'il en a un (questionsTirees : une question nouvelle hors tirage n'entre pas) ; les cours
 * à valider suivent la version publiée. Compteurs, avancement et points recomptés sur les entrées gardées
 * (recomputeChapterStats, comme à chaque enregistrement du site) ; dates de rendu et `updatedAt` non touchés, la
 * note publiée (`noteAttribuee`) non plus : la correction la recalcule. `chapterConfig` : le chapitre PUBLIÉ.
 * @returns {{ retirees: string[], ajoutees: string[], change: boolean }}
 */
function relireVersionPubliee(chapitre, chapterConfig) {
    const resultat = { retirees: [], ajoutees: [], change: false };
    if (!chapitre || !chapterConfig || typeof chapterConfig.version !== 'string' || !chapterConfig.version) return resultat;
    if (!chapitre.questions || typeof chapitre.questions !== 'object') chapitre.questions = {};
    const questions = questionsPubliees(chapterConfig, chapitre);
    const garde = new Set(questions.map(q => String(q.id)));
    const cours = Number(chapterConfig.courseValidationCount) || 0;
    Object.keys(chapitre.questions).forEach(id => {
        const m = /^course_(\d+)$/.exec(id);
        if (m ? Number(m[1]) >= cours : !garde.has(String(id))) {
            delete chapitre.questions[id];
            resultat.retirees.push(String(id));
        }
    });
    questions.forEach(q => {
        if (!chapitre.questions[q.id]) {
            chapitre.questions[q.id] = initQuestion(q);
            resultat.ajoutees.push(String(q.id));
        }
    });
    for (let i = 0; i < cours; i++) {
        if (!chapitre.questions['course_' + i]) {
            chapitre.questions['course_' + i] = { ...initQuestion({ questionHash: 'course_' + i }), questionHash: 'course_' + i, needsManualCorrection: false };
        }
    }
    resultat.change = chapitre.versionChapitre !== chapterConfig.version || resultat.retirees.length > 0 || resultat.ajoutees.length > 0;
    chapitre.versionChapitre = chapterConfig.version;
    delete chapitre.questionsAuRendu;
    if (chapterConfig.chapterHash) chapitre.chapterHash = chapterConfig.chapterHash;
    chapitre.questionCount = questions.length;
    chapitre.courseValidationCount = cours;
    chapitre.progressItemCount = questions.length + cours;
    chapitre.maxPoints = Array.isArray(chapitre.questionsTirees) ? totalPoints(questions) : (chapterConfig.maxPoints || totalPoints(questions));
    recomputeChapterStats(chapitre, chapterConfig);
    return resultat;
}

/** Total des points d'une liste de questions. */
function totalPoints(questions) {
    return (questions || []).reduce((somme, q) => somme + (Number(q.points) || 0), 0);
}

/**
 * Aligne une entrée de chapitre sur son tirage : retire les questions non tirées (jamais les
 * cours), et recompte questionCount, progressItemCount et maxPoints. Sans tirage, recompte
 * seulement, sur toutes les questions.
 */
function appliquerTirage(chapter, chapterConfig) {
    if (!chapter || !chapterConfig) return;
    const questions = questionsDuChapitre(chapterConfig, chapter);
    if (Array.isArray(chapter.questionsTirees) && chapter.questions) {
        const garde = new Set(questions.map(q => String(q.id)));
        Object.keys(chapter.questions).forEach(id => {
            if (!id.startsWith('course_') && !garde.has(String(id))) delete chapter.questions[id];
        });
    }
    const cours = chapter.courseValidationCount ?? chapterConfig.courseValidationCount ?? 0;
    chapter.questionCount = questions.length;
    chapter.progressItemCount = questions.length + cours;
    chapter.maxPoints = Array.isArray(chapter.questionsTirees) ? totalPoints(questions) : (chapterConfig.maxPoints || totalPoints(questions));
}

function initChapter(chapterConfig, jeton) {
  const dateLimite = dateLimiteDuChapitre(chapterConfig, jeton);
  const now = new Date().toISOString();
  const questions = {};
  // Tirage au premier démarrage (null = toutes) : seules les questions tirées entrent dans
  // la progression, et les compteurs portent sur elles.
  const questionsTirees = tirerQuestions(chapterConfig);
  const questionsApprenant = questionsDuChapitre(chapterConfig, { questionsTirees });
  const questionCount = questionsApprenant.length;
  const courseValidationCount = chapterConfig.courseValidationCount || 0;

  // Initialiser les questions
  questionsApprenant.forEach(q => {
    questions[q.id] = initQuestion(q);
  });
  
  // Initialiser les entrées pour les cours à valider (course_0, course_1, etc.)
  for (let i = 0; i < courseValidationCount; i++) {
    const courseId = `course_${i}`;
    questions[courseId] = {
      questionHash: courseId,
      answered: false,
      answer: null,
      isCorrect: null,
      score: 0,
      attempts: 0,
      attemptHistory: [],
      answeredAt: null,
      createdAt: now,
      updatedAt: now,
      needsManualCorrection: false,
      manualCorrectionStatus: 'not_needed',
      correctedBy: null,
      correctedAt: null,
      teacherComment: "",
      teacherFeedback: "",
      teacherScore: null,
      revisionRequested: false,
      revisionRequestedAt: null,
      autoScore: 0,
      manualScore: 0,
      finalScore: 0
    };
  }
  
  return {
    status: "not_started",
    score: 0,
    maxPoints: questionsTirees ? totalPoints(questionsApprenant) : (chapterConfig.maxPoints || 0),
    questionCount,
    courseValidationCount,
    progressItemCount: questionsTirees ? (questionCount + courseValidationCount)
                                       : (chapterConfig.progressItemCount || (questionCount + courseValidationCount)),
    answeredQuestions: 0,
    answeredCourses: 0,
    completionPercent: 0,
    chapterHash: chapterConfig.chapterHash || null,
    isLocked: false,
    unlockedAt: null,
    createdAt: now,
    updatedAt: now,
    completedAt: null,
    
    // Nouveaux champs - Rendu
    //
    // LES DATES FONT FOI, submissionStatus EN DÉCOULE. Il y en a trois, une par
    // transition, et recomputeSubmissionStatus() ne lit qu'elles. Ne jamais écrire
    // submissionStatus directement : passer par setSubmissionStatus().
    //
    // `approvedAt` et `returnedAt` ont été supprimés : c'étaient des doublons de
    // `validatedAt` et `revisionRequestedAt`, porteurs du même instant sous un autre
    // nom. Chacun n'était lu que par une moitié du code, et c'est précisément ce
    // dédoublement qui laissait passer des validations sans date.
    submissionStatus: "not_submitted",
    submittedAt: null,          // l'apprenant a rendu sa copie
    revisionRequestedAt: null,  // le formateur l'a renvoyée pour reprise
    // validatedAt est déclaré plus bas, dans la section Correction : le formateur a validé
    submissionDeadline: chapterConfig.submissionDeadline || null,
    
    // Feedback évaluateur
    teacherComment: "",
    teacherFeedbackSummary: "",
    
    // Nouveaux champs - Correction
    correctionStatus: "not_started",
    pendingCorrectionCount: 0,
    correctedQuestionCount: 0,
    manualCorrectionCount: 0,
    correctedAt: null,
    validatedAt: null,   // <- 3e date de rendu : lue par recomputeSubmissionStatus
    correctedBy: null,
    
    // Scores séparés
    autoScore: 0,
    manualScore: 0,
    finalScore: 0,
    
    // Suivi évaluateur
    teacherMonitoring: {
      lastViewedAt: null,
      lastTeacherActionAt: null,
      teacherId: null,
      priorityLevel: "normal",
      flags: [],
      notes: ""
    },

    // Contexte figé au premier démarrage (mode + date limite) — voir getExamContext.js.
    // Une fois posé, ne change plus pour cet élève même si la config globale du chapitre
    // change ensuite (utile avec plusieurs classes démarrant à des moments différents).
    frozenChapterMode: chapterConfig.chapterMode || (chapterConfig.examMode ? 'exam' : 'normal'),
    frozenDateLimitEnabled: dateLimite.active,
    frozenEndDate: dateLimite.date,
    // Règles des tentatives (Blind, Millionnaire) : figées elles aussi, pour qu'on ne
    // change pas le barème sous les pieds de qui a commencé — et parce que le modal de
    // correction et XSpro ne lisent pas chapter_config. null = défaut (cf. Bareme).
    frozenPenaliteTentative: chapterConfig.penaliteTentative ?? null,
    frozenNotePlancher: chapterConfig.notePlancher ?? null,
    frozenNoteRetenue: chapterConfig.noteRetenue || null,
    // 🚪 Sortie de page (chapter/chapterSortiePage.js) : figée pour que qui a commencé sans
    // être prévenu ne soit pas pris en cours de route. null = inactive.
    frozenSortiePage: chapterConfig.sortiePage === true ? true : null,
    // ⏱️ Secondes par question (chapter/chapterChrono.js). null = pas de chronomètre.
    frozenDureeQuestion: dureeAFiger(chapterConfig, jeton),
    // Questions tirées pour cet apprenant (null = toutes) : voir tirerQuestions.
    questionsTirees,
    // 📌 La version du chapitre que cette copie suivra toujours (noterVersionPubliee, lot 3, 04/12/2026).
    versionChapitre: chapterConfig.version || null,
    frozenAt: now,

    questions
  };
}

/**
 * Initialise une question dans la progression
 * @param {Object} questionConfig - La configuration de la question depuis cours.chapters_index.json
 * @returns {Object} La structure de la question initialisée
 */
function initQuestion(questionConfig) {
    const now = new Date().toISOString();
    
    // Déterminer si la question nécessite une correction manuelle
    // Types: ouverte, courte, ou correctionType semi
    const needsManual = ['ouverte', 'courte'].includes(questionConfig.type) || 
                        questionConfig.correctionType === 'semi';
    
    return {
        questionHash: questionConfig.questionHash || null,
        answered: false,
        answer: null,
        isCorrect: null,
        score: 0,
        attempts: 0,
        attemptHistory: [],
        answeredAt: null,
        createdAt: now,
        updatedAt: now,
        needsManualCorrection: needsManual,
        manualCorrectionStatus: "not_needed",
        
        // Nouveaux champs - Correction manuelle
        correctedBy: null,
        correctedAt: null,
        teacherComment: "",
        teacherFeedback: "",
        teacherScore: null,
        
        // Révision
        revisionRequested: false,
        revisionRequestedAt: null,
        
        // Scores séparés
        autoScore: 0,
        manualScore: 0,
        finalScore: 0
    };
}

/**
 * Obtient ou crée la progression d'un apprenant
 * @param {string} studentId - L'ID de l'apprenant
 * @param {string} studentName - Le nom de l'apprenant
 * @param {Object} chaptersConfig - La configuration des chapitres
 * @returns {Promise<Object>} La progression
 */
async function getOrCreateStudentProgress(studentId, studentName, chaptersConfig) {
    // Lecture STRICTE : une panne remonte à l'appelant, qui ouvre la page en lecture seule.
    // On ne crée une progression que si le service a répondu « pas de ligne ».
    let progress = await loadProgress(studentId, { strict: true });
    
    if (!progress) {
        progress = initProgress(studentId, studentName, chaptersConfig.contentHash || null);
        await saveProgress(studentId, progress);
    }
    
    // Mettre à jour le contentHash si nécessaire
    if (chaptersConfig.contentHash && progress.contentHash !== chaptersConfig.contentHash) {
        // Migration silencieuse
    }
    
    return progress;
}

/**
 * Enregistre une réponse à une question
 * @param {Object} progress - La progression de l'apprenant
 * @param {string|number} chapterId - L'ID du chapitre
 * @param {string} questionId - L'ID de la question (ex: "ch1_q1")
 * @param {any} userAnswer - La réponse de l'utilisateur
 * @param {boolean} isCorrect - Si la réponse est correcte
 * @param {number} score - Le score obtenu
 * @returns {Object} La progression mise à jour
 */
function recordAnswer(progress, chapterId, questionId, userAnswer, isCorrect, score) {
    const chapter = progress.chapters[chapterId];
    if (!chapter) {
        console.error(`❌ Chapitre ${chapterId} introuvable dans la progression`);
        return progress;
    }
    
    const question = chapter.questions[questionId];
    if (!question) {
        console.error(`❌ Question ${questionId} introuvable dans le chapitre ${chapterId}`);
        return progress;
    }
    
    const now = new Date().toISOString();
    
    // Si on n'autorise pas les tentatives multiples et que la question est déjà correcte
    if (!ALLOW_MULTIPLE_ATTEMPTS && question.isCorrect === true) {
        return progress;
    }
    
    // Plus d'historique des réponses précédentes (19/11/2026, voir retirerHistoriques) : seul
    // le compteur d'essais compte, pour le barème.
    
    // Mettre à jour la question
    question.answered = true;
    question.answer = userAnswer;
    question.isCorrect = isCorrect;
    question.score = score;
    question.attempts++;
    question.answeredAt = now;
    question.updatedAt = now;
    
    // ========================================================================
    // GESTION DES QUESTIONS SEMI-AUTOMATIQUES
    // ========================================================================
    const questionConfig = window.chaptersIndex?.chapters
        .find(ch => ch.id == chapterId)?.questions
        .find(q => q.id === questionId);
    
    // [TEST] Décommenter pour débogage détaillé
    // console.log(`[TEST] recordAnswer - questionId: ${questionId}, type: ${questionConfig?.type}, correctionType: ${questionConfig?.correctionType}, isCorrect: ${isCorrect}`);
    
    if (questionConfig?.correctionType === "semi") {
        // Pour les questions semi-auto, needsManualCorrection reste true
        // mais manualCorrectionStatus dépend de la réponse
        if (isCorrect) {
            // Réponse exacte détectée → pas besoin de correction manuelle
            question.manualCorrectionStatus = "not_needed";
            // console.log(`[TEST] Semi-auto CORRECT → manualCorrectionStatus = "not_needed"`);
        } else if (!isCorrect && userAnswer) {
            // Réponse non exacte → en attente de correction
            question.manualCorrectionStatus = "pending";
            // console.log(`[TEST] Semi-auto INCORRECT → manualCorrectionStatus = "pending"`);
        }
    } else if (isCorrect) {
        // Pour les autres types, si correct → pas de correction manuelle
        question.needsManualCorrection = false;
        question.manualCorrectionStatus = "not_needed";
        // console.log(`[TEST] Auto-correct → needsManualCorrection = false, manualCorrectionStatus = "not_needed"`);
    }
    
    // Mettre à jour les statistiques du chapitre
    recomputeChapterStats(chapter);
    
    // Mettre à jour les statistiques globales
    recomputeGlobalStats(progress);
    
    return progress;
}

/**
 * PLUS D'HISTORIQUE DES TENTATIVES (décision de l'utilisateur, 19/11/2026).
 *
 * `attemptHistory` gardait une copie entière de chaque réponse précédente. Personne ne le relisait
 * — ni le barème, ni les fenêtres de correction, ni XPro, ni la fonction serveur — et il ne peut
 * rien rendre de plus récent que la réponse elle-même. Mesuré sur une copie réelle d'Examen :
 * 3 369 copies d'une réponse de 2 500 caractères, une progression de 5 Mo renvoyée à chaque
 * sauvegarde, et des envois qui échouaient sur le réseau du lycée.
 *
 * On n'écrit donc plus rien dans l'historique (recordAnswer, chapterSession), et chaque
 * sauvegarde le vide (saveProgress, saveProgressDiffere) : une progression déjà gonflée s'allège
 * à la première sauvegarde de l'apprenant. Le champ reste, vide, pour les lecteurs qui
 * s'attendent à un tableau. Le compteur d'essais (`attempts`) est inchangé.
 *
 * @returns {number} le nombre de questions dont l'historique a été vidé
 */
function retirerHistoriques(progress) {
    let videes = 0;
    Object.values(progress?.chapters || {}).forEach(chapitre => {
        Object.values(chapitre?.questions || {}).forEach(question => {
            if (question && Array.isArray(question.attemptHistory) && question.attemptHistory.length) {
                question.attemptHistory = [];
                videes++;
            }
        });
    });
    return videes;
}

/**
 * Enregistre un BROUILLON : la saisie en cours d'une question dont la réponse
 * part chez un humain (question ouverte, ou correction manuelle).
 *
 * Pourquoi ne pas réutiliser recordAnswer() : celui-ci incrémente `attempts` et
 * empile `attemptHistory` à chaque appel. Branché sur la frappe, il compterait
 * une centaine de « tentatives » pour une réponse tapée normalement, et
 * garderait autant de copies du texte dans la progression — qui est stockée puis
 * transmise. Or compter les tentatives d'une question ouverte n'a aucun sens :
 * `attempts` n'est lu que par le barème automatique et n'est affiché que sur les
 * questions auto (correctionModal, chapterBilan, studentCorrectionModal).
 *
 * `isCorrect` reste TOUJOURS null, jamais false — y compris sous le seuil de
 * longueur minimale. Une réponse trop courte arrive chez l'évaluateur
 * « à corriger », pas « fausse » : c'est un humain qui juge ce que valent cinq
 * caractères. C'est aussi ce qui la fera basculer en manualCorrectionStatus
 * 'pending' au rendu (voir submitChapter).
 *
 * @param {Object} progress
 * @param {string|number} chapterId
 * @param {string} questionId
 * @param {any} reponse - la saisie courante, telle que QuestionEngine.extract l'a lue
 */
function enregistrerBrouillon(progress, chapterId, questionId, reponse) {
    const chapter = progress?.chapters?.[chapterId];
    if (!chapter) return progress;

    const question = chapter.questions?.[questionId];
    if (!question) return progress;

    const now = new Date().toISOString();
    const vide = reponse === null || reponse === undefined || reponse === '' ||
                 (Array.isArray(reponse) && reponse.length === 0);

    question.answer    = vide ? null : reponse;
    question.answered  = !vide;
    question.isCorrect = null;
    question.score     = 0;
    question.updatedAt = now;

    // Première saisie : on date. Les suivantes ne redatent pas — ce n'est pas un
    // nouvel envoi, c'est la même réponse qui s'écrit.
    if (!vide && !question.answeredAt) question.answeredAt = now;
    if (vide) question.answeredAt = null;

    // Intacts, volontairement : attempts, attemptHistory, et tout le bloc de
    // correction (teacherComment, teacherScore, manualCorrectionStatus…).

    recomputeChapterStats(chapter);
    recomputeGlobalStats(progress);

    return progress;
}

/**
 * ✎ La coche « Aperçu formaté » d'une réponse texte long (core/reponseFormatee.js, 27/11/2026) :
 * gardée avec la réponse, pour que le formateur la lise formatée. La réponse elle-même (answer)
 * n'est jamais touchée : elle reste la source brute. Rien d'autre ne bouge (ni date, ni verdict).
 *
 * @returns {boolean} true si l'état a changé
 */
function fixerFormatReponse(progress, chapterId, questionId, formatee) {
    const question = progress?.chapters?.[chapterId]?.questions?.[questionId];
    if (!question) return false;
    const avant = question.formatReponse === 'formate';
    if (avant === !!formatee) return false;
    if (formatee) question.formatReponse = 'formate';
    else delete question.formatReponse;
    return true;
}

/**
 * MODE EXAMEN : PAS DE PÉNALITÉ D'ESSAIS (décision du 2026-11-19).
 *
 * En Examen, l'apprenant ne voit aucun verdict avant de rendre : changer de réponse,
 * c'est changer d'avis, pas réessayer après un échec. Chaque changement passe pourtant
 * par recordAnswer, qui compte un essai, et le barème (Bareme.pointsAuto) retirait des
 * points à une réponse juste trouvée après hésitation.
 *
 * Plutôt que de toucher au barème, partagé par tous les modes, on ramène au RENDU de la
 * copie chaque compteur supérieur à 1 à 1 (chapterSubmission, branche Examen). Un
 * compteur à 0 reste à 0 : « jamais répondue » se lit sur `attempts === 0` (consignes,
 * correctionModal et XSpro). L'historique des tentatives n'est plus tenu (retirerHistoriques).
 * Les copies rendues avant cette décision ne sont pas reprises.
 *
 * @returns {number} le nombre de questions ramenées à 1
 */
function ramenerEssaisExamen(chapter) {
    let ramenees = 0;
    Object.entries(chapter?.questions || {}).forEach(([id, question]) => {
        if (id.startsWith('course_') || !question) return;
        if ((Number(question.attempts) || 0) > 1) {
            question.attempts = 1;
            ramenees++;
        }
    });
    return ramenees;
}

/**
 * Une réponse est-elle là ? C'est le critère du bilan et des badges : `answered`, ou une
 * réponse non vide. Il est volontairement plus large que le seul drapeau — une saisie
 * enregistrée par un chemin qui n'a pas posé `answered` reste une réponse, et l'apprenant
 * la voit dans son bilan. Compter plus strictement ici, ce serait afficher « 0 % » sous un
 * bilan qui montre des réponses.
 */
function aRepondu(question) {
    if (!question) return false;
    return question.answered === true ||
           (typeof question.answer === 'string' && question.answer.trim() !== '') ||
           (Array.isArray(question.answer) && question.answer.length > 0);
}

/**
 * Le mode EFFECTIF du chapitre pour cet apprenant. Même précédence que getExamContext :
 * une fois le chapitre démarré (frozenAt posé), le mode est figé et ne suit plus les
 * réglages faits après coup. Recopié ici plutôt qu'appelé — getExamContext n'est pas
 * chargé partout où ce fichier l'est, le suivi d'atelier par exemple.
 */
function modeChapitre(chapitre, config = {}) {
    if (chapitre?.frozenAt != null) return chapitre.frozenChapterMode || 'normal';
    return config?.chapterMode || (config?.examMode ? 'exam' : 'normal');
}

/**
 * LE FORMATEUR A-T-IL TRAITÉ CETTE QUESTION ? La question ne se pose que sur copie
 * papier — modes consigne et atelier AR. L'apprenant y travaille hors de l'application :
 * sa copie est sur une feuille, ou la consigne a été faite devant le formateur. La seule
 * trace de ce travail est le geste de correction, et sans lui ces chapitres restaient à
 * 0 % même entièrement corrigés.
 *
 * Ailleurs — Découverte, Examen, Blind — l'avancement reste ce que l'apprenant a fait
 * dans l'application : une question laissée vide et notée 0 ne le fait pas monter.
 */
function aUnVerdictFormateur(question, mode) {
    if (!question) return false;
    if (mode !== 'consigne' && mode !== 'atelier') return false;

    // AR validé en main propre : le travail a été montré, et accepté.
    if (question.arSaisiAt) return true;

    const traitee = question.manualCorrectionStatus === 'corrected' ||
                    question.manualCorrectionStatus === 'validated';
    if (!traitee) return false;

    // En consigne, TOUTES les lignes portent une case « Traité » (voir needsTreatedCheckbox
    // dans correctionModal.js) : cet état EST le geste du formateur, on peut s'y fier.
    // En atelier, les questions automatiques n'ont pas de case et reçoivent « corrected »
    // d'office au premier enregistrement — on n'y retient donc que celles qui attendaient
    // vraiment une correction humaine, c'est-à-dire les consignes.
    return mode === 'consigne' || question.needsManualCorrection === true;
}

/**
 * L'AVANCEMENT DANS UN CHAPITRE, CALCULÉ EN UN SEUL ENDROIT.
 *
 * Tout ce qui montre un pourcentage passe par ici : la carte de Suivi apprenants, l'onglet
 * Rendus à corriger, les Statistiques et leur export, l'anneau de l'accueil apprenant et
 * celui de la page de chapitre. Avant, chacun lisait `completionPercent`, un résumé figé au
 * dernier passage de l'apprenant, pendant que le badge d'à côté, lui, recomptait les
 * réponses : sur la même ligne, « 📤 Rendu » et « 0 % ».
 *
 * LE DÉNOMINATEUR A DES REPLIS, ET CE N'EST PAS DE LA PRUDENCE DÉCORATIVE. Une entrée de
 * chapitre créée par un geste du formateur avant que l'apprenant ne l'ouvre pouvait n'avoir
 * aucun `progressItemCount` ; il ne se posait alors JAMAIS (ensureChapterInitialized ne
 * construit que les entrées absentes), et l'avancement restait bloqué à 0 quoi que
 * l'apprenant réponde ensuite. On se rabat donc sur la config du chapitre, puis sur les
 * questions réellement présentes dans la progression.
 *
 * SUR COPIE PAPIER, C'EST LA CORRECTION QUI FAIT FOI. En consigne et en atelier AR,
 * l'apprenant ne répond pas dans l'application : une question traitée par le formateur,
 * ou une consigne dont l'AR a été validé, compte donc comme faite (voir
 * aUnVerdictFormateur). Le pourcentage y monte à mesure que la copie est corrigée.
 *
 * @param {Object} chapitre - entrée de progression du chapitre
 * @param {Object} [config] - configuration du chapitre (cours.json fusionné), si connue
 * @returns {{repondues:number, coursValides:number, faits:number, total:number, pourcentage:number}}
 */
/**
 * UN POURCENTAGE D'AVANCEMENT EST UN ENTIER : 0 VEUT DIRE « RIEN DE FAIT », 100 « TOUT EST
 * FAIT », ET TOUT LE RESTE TOMBE ENTRE 1 ET 99.
 *
 * Plafonné : un questionnaire modifié après que l'apprenant a commencé (question retirée
 * depuis) laisse dans sa progression des réponses qui ne sont plus attendues, et « 68 faits
 * sur 67 » s'affichait « 101 % ». Arrondi par défaut : l'arrondi au plus proche montrait
 * 100 % dès 99,5 %, une copie incomplète présentée comme complète. Au moins 1 dès qu'une
 * chose est faite : chapterState.js lit « > 0 » comme « commencé », et un seul élément sur
 * plus de cent donnait 0 %, donc « Non commencé ». Jamais de décimale, donc jamais de 99,9.
 * Même règle côté XSpro (pourcentageEntier, formulaireProgressionApprenant.js).
 */
function pourcentageEntier(faits, total) {
    if (!(total > 0) || !(faits > 0)) return 0;
    if (faits >= total) return 100;
    return Math.max(1, Math.floor((faits * 100) / total));
}

function compterAvancement(chapitre, config = {}) {
    const entrees = Object.entries(chapitre?.questions || {});

    // Les cours à valider portent une clé `course_N` : c'est ce qui les sépare des
    // questions. Ils ne comptent que lus ET validés — règle inchangée.
    const mode = modeChapitre(chapitre, config);
    const repondues = entrees
        .filter(([id, q]) => !id.startsWith('course_') &&
                             (aRepondu(q) || aUnVerdictFormateur(q, mode))).length;
    const coursValides = entrees
        .filter(([id, q]) => id.startsWith('course_') && q.answered && q.isCorrect === true).length;

    const attendusParConfig = (config?.questions?.length ?? config?.questionCount ?? 0) +
                              (config?.courseValidationCount ?? 0);
    const total = chapitre?.progressItemCount ||
                  config?.progressItemCount ||
                  attendusParConfig ||
                  entrees.length;

    const faits = repondues + coursValides;

    return {
        repondues,
        coursValides,
        faits,
        total,
        pourcentage: pourcentageEntier(faits, total)
    };
}

/** Le même calcul, quand seul le pourcentage intéresse l'appelant. */
function pourcentageAvancement(chapitre, config = {}) {
    return compterAvancement(chapitre, config).pourcentage;
}

/**
 * Recalcule les statistiques d'un chapitre
 * @param {Object} chapter - Le chapitre à recalculer
 * @param {Object} [chapterConfig] - sa configuration, quand l'appelant la connaît : elle
 *        sert de repli au dénominateur de l'avancement (voir compterAvancement)
 */
function recomputeChapterStats(chapter, chapterConfig = {}) {
    // Les compteurs d'avancement viennent d'un calcul unique, partagé avec l'affichage
    // (voir compterAvancement) : deux nombres qui parlent de la même chose, sur la même
    // ligne, doivent être le même nombre.
    const avancement = compterAvancement(chapter, chapterConfig);
    const totalItems = avancement.total;
    const completedItems = avancement.faits;

    chapter.answeredQuestions = avancement.repondues;
    chapter.answeredCourses = avancement.coursValides;
    chapter.completionPercent = avancement.pourcentage;
    
    // ===== NOUVEAUX: Compteurs de correction =====
    chapter.manualCorrectionCount = Object.values(chapter.questions)
        .filter(q => q.needsManualCorrection).length;
    
    chapter.pendingCorrectionCount = Object.values(chapter.questions)
        .filter(q => q.manualCorrectionStatus === "pending").length;
    
    chapter.correctedQuestionCount = Object.values(chapter.questions)
        .filter(q => ["corrected", "validated"].includes(q.manualCorrectionStatus)).length;

    // ===== NOUVEAUX: Indicateurs détaillés pour questions manuelles =====
    // Note: manualQuestionsAutoCorrectedCount inclut :
    // - Questions semi-auto avec réponse exacte (auto-corrigées comme correctes)
    // - Questions ouvertes avec réponse invalide (vide/trop courte, auto-rejetées)
    chapter.manualQuestionsTotalCount = Object.values(chapter.questions)
        .filter(q => q.needsManualCorrection).length;

    chapter.manualQuestionsAutoCorrectedCount = Object.values(chapter.questions)
        .filter(q => q.needsManualCorrection && 
                     q.manualCorrectionStatus === "not_needed" && 
                     q.answered).length;

    chapter.manualQuestionsPendingCount = Object.values(chapter.questions)
        .filter(q => q.needsManualCorrection && 
                     q.manualCorrectionStatus === "pending").length;

    chapter.manualQuestionsCorrectedCount = Object.values(chapter.questions)
        .filter(q => q.needsManualCorrection && 
                     ["corrected", "validated"].includes(q.manualCorrectionStatus)).length;

    chapter.manualQuestionsUnansweredCount = Object.values(chapter.questions)
        .filter(q => q.needsManualCorrection && !q.answered).length;
    
    // ===== NOUVEAUX: Scores séparés =====
    chapter.autoScore = Object.values(chapter.questions)
        .filter(q => !q.needsManualCorrection && q.isCorrect === true)
        .reduce((sum, q) => sum + (q.score || 0), 0);
    
    chapter.manualScore = Object.values(chapter.questions)
        .filter(q => q.needsManualCorrection)
        .reduce((sum, q) => sum + (q.teacherScore ?? 0), 0);
    
    chapter.finalScore = chapter.autoScore + chapter.manualScore;
    
    // ===== NOUVEAU: correctionStatus =====
    //
    // ON COMPARE DES QUESTIONS À CORRECTION MANUELLE, ET RIEN D'AUTRE. Les règles
    // ci-dessous confrontent toutes un compteur à `manualCorrectionCount`, qui ne compte
    // que celles-là : les compteurs GLOBAUX `pendingCorrectionCount` et
    // `correctedQuestionCount` ne peuvent donc pas servir ici, ils comptent aussi les
    // questions automatiques. On prend les variantes filtrées calculées plus haut.
    //
    // POURQUOI ÇA COMPTE. Le modal de correction marque « corrected » toute ligne
    // dépourvue de case « Traité » (voir correctionModal.js, applyTeacherInputsToChapter) :
    // hors mode consigne, c'est le cas de TOUTES les questions automatiques. Mesure du
    // 2026-09-20 sur une copie entièrement corrigée, chapitre de 56 questions dont 28
    // manuelles :
    //
    //     manualCorrectionCount   = 28
    //     correctedQuestionCount  = 56     <- les 28 automatiques comprises
    //
    // 56 ≠ 28, et `pendingCorrectionCount` étant à zéro la règle `in_progress` ne prenait
    // pas non plus : on tombait dans le dernier cas, et un chapitre rendu et corrigé
    // s'affichait « Non commencé ». Le défaut se recréait à chaque correction.
    //
    // Les deux jeux de compteurs ne diffèrent QUE lorsqu'une question automatique porte un
    // statut de correction. Partout ailleurs ce changement ne modifie rien.
    const enAttente = chapter.manualQuestionsPendingCount;
    const corrigees = chapter.manualQuestionsCorrectedCount;

    if (chapter.manualCorrectionCount === 0) {
        // Pas de questions à correction manuelle → validé automatiquement
        chapter.correctionStatus = "validated";
    } else if (enAttente === chapter.manualCorrectionCount) {
        // Toutes les questions manuelles sont en attente
        chapter.correctionStatus = "pending_review";
    } else if (enAttente > 0 && corrigees > 0) {
        // Certaines questions corrigées, d'autres en attente
        chapter.correctionStatus = "in_progress";
    } else if (corrigees === chapter.manualCorrectionCount) {
        // Toutes les questions manuelles sont corrigées
        chapter.correctionStatus = "corrected";
    } else {
        chapter.correctionStatus = "not_started";
    }
    
    // [TEST] Décommenter pour voir le résumé des stats
    // console.log(`[TEST] Chapitre ${chapterId}: correctionStatus=${chapter.correctionStatus}, scores(auto=${chapter.autoScore}, manual=${chapter.manualScore}, final=${chapter.finalScore})`);
    
    // Recalculer submissionStatus
    recomputeSubmissionStatus(chapter);
    
    // Calculer le score total (pour rétrocompatibilité)
    chapter.score = chapter.finalScore;
    
    // Mettre à jour le statut de progression
    if (completedItems === totalItems && totalItems > 0) {
        chapter.status = 'completed';
        chapter.completedAt = new Date().toISOString();
    } else if (completedItems > 0) {
        chapter.status = 'in_progress';
    }
    
    chapter.updatedAt = new Date().toISOString();
}

/**
 * Recalcule le statut de soumission d'un chapitre
 * @param {Object} chapter - Le chapitre à recalculer
 */
/**
 * Change le statut de rendu d'un chapitre. PASSER PAR ICI, TOUJOURS.
 *
 * ------------------------------------------------------------------------
 * LE CONTRAT : les dates font foi, l'étiquette en découle.
 * ------------------------------------------------------------------------
 * `submissionStatus` n'est pas une donnée, c'est un résumé. Il est reconstruit à
 * partir des trois dates par `recomputeSubmissionStatus()`, appelée à la fin de
 * chaque `recomputeChapterStats()` — c'est-à-dire à peu près à chaque action de
 * l'apprenant ou du formateur.
 *
 * Écrire l'étiquette sans poser la date, c'est donc écrire quelque chose que le
 * premier recalcul effacera. C'était le cas de la validation : la modale de
 * correction posait `submissionStatus = 'validated'` sans date. Il suffisait ensuite
 * de corriger une question — depuis Correction en salle, par exemple — pour que le
 * chapitre retombe en « rendu » : l'apprenant perdait l'accès à son corrigé tandis
 * que sa note restait affichée côté formateur, sans que rien ne signale le désaccord.
 *
 * Poser la date ne suffit pas non plus : il faut EFFACER celles qui n'ont plus cours.
 * Rouvrir une copie validée sans effacer `validatedAt` la ramène à « validé » au
 * recalcul suivant. C'est cette symétrie que la fonction centralise.
 *
 * @param {string} statut  not_submitted | submitted | late_submitted |
 *                         returned_for_revision | validated
 * @returns {string|null}  le statut effectif, ou null si le statut est inconnu
 */
function setSubmissionStatus(chapter, statut) {
    if (!chapter) return null;
    const now = new Date().toISOString();

    // Posé d'abord : recomputeSubmissionStatus ne distingue `late_submitted` de
    // `submitted` qu'en relisant l'étiquette courante.
    chapter.submissionStatus = statut;

    switch (statut) {
        case 'validated':
            chapter.validatedAt = chapter.validatedAt || now;
            chapter.revisionRequestedAt = null;
            break;

        case 'returned_for_revision':
            chapter.revisionRequestedAt = now;
            chapter.validatedAt = null;
            break;

        case 'submitted':
        case 'late_submitted':
            chapter.submittedAt = chapter.submittedAt || now;
            chapter.validatedAt = null;
            chapter.revisionRequestedAt = null;
            break;

        case 'not_submitted':
            // ⏱️ Copie rouverte par le formateur : un temps neuf, sinon elle repartirait aussitôt.
            oublierChrono(chapter);
            chapter.submittedAt = null;
            chapter.validatedAt = null;
            chapter.revisionRequestedAt = null;
            break;

        default:
            // L'étiquette a déjà été posée plus haut : on la reconstruit depuis les dates
            // pour ne laisser aucune valeur inconnue derrière soi.
            recomputeSubmissionStatus(chapter);
            console.error(`[progressManager] Statut de rendu inconnu : « ${statut} ». `
                        + `Aucun changement. Statuts admis : not_submitted, submitted, `
                        + `late_submitted, returned_for_revision, validated.`);
            return null;
    }

    // L'étiquette est toujours reconstruite depuis les dates, y compris ici : si les
    // deux divergeaient, ce sont les dates qui auraient raison.
    recomputeSubmissionStatus(chapter);
    return chapter.submissionStatus;
}

/**
 * Reconstruit `submissionStatus` à partir des dates. Ne JAMAIS l'appeler pour
 * CHANGER un statut — elle ne fait que relire ; c'est `setSubmissionStatus()` qui
 * décide. L'ordre des tests est l'ordre de priorité : une validation l'emporte sur
 * une demande de reprise, qui l'emporte sur un rendu.
 */
function recomputeSubmissionStatus(chapter) {
    if (chapter.validatedAt) {
        chapter.submissionStatus = "validated";
    } else if (chapter.revisionRequestedAt) {
        chapter.submissionStatus = "returned_for_revision";
    } else if (chapter.submittedAt) {
        // Conserver late_submitted si c'était le cas
        if (chapter.submissionStatus !== "late_submitted") {
            chapter.submissionStatus = "submitted";
        }
    } else {
        chapter.submissionStatus = "not_submitted";
    }
}

/**
 * Recalcule les statistiques globales de la progression
 * @param {Object} progress - La progression à recalculer
 */
function recomputeGlobalStats(progress) {
    progress.completedChapters = Object.values(progress.chapters).filter(c => c.status === 'completed').length;
    progress.totalScore = Object.values(progress.chapters).reduce((sum, c) => sum + (c.score || 0), 0);
    progress.lastUpdated = new Date().toISOString();
}

/**
 * Déverrouille le chapitre suivant si le chapitre courant est terminé
 * @param {Object} progress - La progression de l'apprenant
 * @param {string|number} currentChapterId - L'ID du chapitre courant
 * @param {Object} chaptersConfig - La configuration des chapitres
 */
function unlockNextChapter(progress, currentChapterId, chaptersConfig) {
    const currentChapter = progress.chapters[currentChapterId];
    if (!currentChapter || currentChapter.status !== 'completed') {
        return; // Chapitre non terminé
    }
    
    // Trouver le chapitre suivant par position dans le tableau
    const currentIndex = chaptersConfig.chapters.findIndex(ch => String(ch.id) === String(currentChapterId));
    if (currentIndex === -1) return; // Chapitre introuvable
    
    const nextChapterConfig = chaptersConfig.chapters[currentIndex + 1];
    if (!nextChapterConfig) {
        return; // Pas de chapitre suivant
    }
    
    const nextId = nextChapterConfig.id;

    // 🔁 Chapitre en mode Entraînement : aucune entrée de progression, jamais.
    if (nextChapterConfig.chapterMode === 'entrainement') return;

    // Déverrouiller le chapitre suivant
    if (!progress.chapters[nextId]) {
        progress.chapters[nextId] = initChapter(nextChapterConfig);

        // ⚠️ NE PAS FIGER ICI. nextChapterConfig vient de cours.json STATIQUE : il ignore
        // les réglages du formateur (mode, verrou, date limite) qui ne vivent que dans
        // chapter_config. Figer maintenant enfermerait l'apprenant dans le mode publié
        // alors qu'il n'a même pas ouvert le chapitre. Le gel a lieu à son vrai premier
        // démarrage, dans ensureChapterInitialized(), avec la config effective.
        degelerContexteChapitre(progress.chapters[nextId]);
    }
    progress.chapters[nextId].isLocked = false;
    progress.chapters[nextId].unlockedAt = new Date().toISOString();
}

/**
 * Fige le mode et la date limite d'un chapitre pour cet apprenant, à son premier
 * démarrage. Une fois posés, ces champs ne suivent plus les changements de config —
 * c'est voulu : plusieurs classes peuvent démarrer le même chapitre à des dates
 * différentes sans que le formateur ne casse l'expérience de ceux qui ont commencé.
 *
 * @param {Object} chapter - entrée de progression du chapitre
 * @param {Object} config  - configuration EFFECTIVE (statique + réglages formateur)
 * @param {string} [jeton] - l'apprenant, pour figer SA date limite (dateLimiteDuChapitre)
 */
function gelerContexteChapitre(chapter, config, jeton) {
    if (!chapter || !config) return;
    const dateLimite = dateLimiteDuChapitre(config, jeton);
    chapter.frozenChapterMode      = config.chapterMode || (config.examMode ? 'exam' : 'normal');
    chapter.frozenDateLimitEnabled = dateLimite.active;
    chapter.frozenEndDate          = dateLimite.date;
    chapter.frozenPenaliteTentative = config.penaliteTentative ?? null;
    chapter.frozenNotePlancher     = config.notePlancher ?? null;
    chapter.frozenNoteRetenue      = config.noteRetenue || null;
    chapter.frozenSortiePage       = config.sortiePage === true ? true : null;
    chapter.frozenDureeQuestion    = dureeAFiger(config, jeton);
    oublierChrono(chapter);
    // Le tirage se fait ici pour une entrée créée d'avance (unlockNextChapter, geste du
    // formateur) : au vrai premier accès, avec la config effective. Les questions non tirées
    // créées d'avance sont retirées, les compteurs recomptés.
    // 📌 La version du chapitre, notée au vrai premier accès avec le tirage (lot 3, 04/12/2026).
    chapter.versionChapitre        = null;
    noterVersionPubliee(chapter, config);
    chapter.questionsTirees        = tirerQuestions(config);
    appliquerTirage(chapter, config);
    chapter.frozenAt               = new Date().toISOString();
}

/** ⏱️ La durée PAR QUESTION à figer, en secondes : celle de l'apprenant (chapter_config.dureesEleves[jeton],
 *  posée par XPro ; 0 = pas de chronomètre pour lui), sinon celle du chapitre (dureeQuestion). Arrondie aux
 *  5 secondes supérieures, 3600 au plus ; null hors Examen et Millionnaire, ou sans durée. */
function dureeAFiger(config, jeton) {
    const mode = config.chapterMode || (config.examMode ? 'exam' : 'normal');
    const propres = config.dureesEleves;
    const voulue = jeton && propres && Object.prototype.hasOwnProperty.call(propres, jeton) ? propres[jeton] : config.dureeQuestion;
    const secondes = Math.min(3600, Math.ceil(Number(voulue) / 5) * 5);
    return ['exam', 'millionnaire'].includes(mode) && secondes > 0 ? secondes : null;
}

/** ⏱️ Le chronomètre repartira de zéro (instants et ordre figé, chapter/chapterChrono.js). */
function oublierChrono(chapter) {
    delete chapter.chrono;
    delete chapter.ordreQuestions;
}

/**
 * Remet un chapitre à l'état « jamais démarré ». getExamContext considère un chapitre
 * comme démarré dès que frozenAt est posé : sans ce dégel, un chapitre créé d'avance
 * par unlockNextChapter passerait pour commencé.
 */
function degelerContexteChapitre(chapter) {
    if (!chapter) return;
    chapter.frozenChapterMode      = null;
    chapter.frozenDateLimitEnabled = false;
    chapter.frozenEndDate          = null;
    chapter.frozenPenaliteTentative = null;
    chapter.frozenNotePlancher     = null;
    chapter.frozenNoteRetenue      = null;
    chapter.frozenSortiePage       = null;
    chapter.frozenDureeQuestion    = null;
    oublierChrono(chapter);
    chapter.questionsTirees        = null;   // le tirage se fera au vrai premier accès
    chapter.versionChapitre        = null;   // la version aussi (noterVersionPubliee)
    chapter.frozenAt               = null;
}

/**
 * Initialise le chapitre courant dans la progression si absent
 * @param {Object} progress - La progression de l'apprenant
 * @param {Object} chaptersConfig - La configuration des chapitres
 */
// L'apprenant de la page : progress.studentId manque dans bien des progressions, alors que
// c'est sous ce jeton que la page lit et écrit (getCurrentStudentId).
function jetonCourant() {
    const id = getCurrentStudentId();
    return id && id !== 'anonymous' ? id : null;
}

function ensureChapterInitialized(progress, chaptersConfig) {
    const chapterId = getCurrentChapterId();
    if (!chapterId) return;
    
    // S'assurer que progress.chapters existe
    if (!progress.chapters) {
        progress.chapters = {};
    }
    
    const chapterConfig = chaptersConfig.chapters.find(ch => String(ch.id) === String(chapterId));
    if (!chapterConfig) return;

    if (!progress.chapters[chapterId]) {
        // ⚠️ chapterConfig ici vient de chaptersIndex (cours.json STATIQUE) : il ne contient pas
        // les overrides formateur (mode/verrou/date limite) qui ne vivent que dans chapter_config
        // (storage). window.currentChapterConfig est déjà la fusion statique+storage pour le
        // chapitre courant (voir loadChapterConfig() dans chapitre.js) — on la préfère si dispo,
        // pour que initChapter() fige le bon mode/date limite au premier démarrage.
        const liveConfig = window.currentChapterConfig;
        const effectiveConfig = (liveConfig && String(liveConfig.id) === String(chapterId))
            ? { ...chapterConfig, ...liveConfig }
            : chapterConfig;
        progress.chapters[chapterId] = initChapter(effectiveConfig, jetonCourant());
    } else if (progress.chapters[chapterId].frozenAt == null) {
        // Le chapitre existe déjà mais n'a jamais été démarré : c'est unlockNextChapter
        // qui l'a créé quand le chapitre précédent a été terminé, sans le figer.
        // Le gel du mode a lieu ICI, au vrai premier démarrage, et avec la config
        // EFFECTIVE (statique + réglages formateur) — sinon un chapitre déverrouillé
        // d'avance serait figé sur le mode publié, en ignorant celui choisi depuis le
        // tableau de bord.
        const liveConfig = window.currentChapterConfig;
        const effectiveConfig = (liveConfig && String(liveConfig.id) === String(chapterId))
            ? { ...chapterConfig, ...liveConfig }
            : chapterConfig;
        gelerContexteChapitre(progress.chapters[chapterId], effectiveConfig, jetonCourant());
    }

    const entree = progress.chapters[chapterId];

    // 📌 Une copie commencée avant le lot 3 (04/12/2026) note ici, une seule fois, la version publiée : elle
    // la suivra désormais (noterVersionPubliee). Une copie qui en a une la garde.
    noterVersionPubliee(entree, chapterConfig);

    // Une entrée créée par un geste du formateur (statut forcé, appréciation de suivi)
    // avant le premier accès de l'apprenant peut arriver ici sans sa table de questions.
    if (!entree.questions) entree.questions = {};

    // S'assurer que toutes les questions DE CET APPRENANT sont initialisées : avec un tirage,
    // seulement les tirées (sinon elles reviendraient à chaque ouverture).
    // Les questions de SA version (questionsDuChapitre) : une question publiée depuis n'y entre pas.
    questionsDuChapitre(chapterConfig, entree).forEach(q => {
        if (!entree.questions[q.id]) {
            entree.questions[q.id] = initQuestion(q);
        }
    });

    // RATTRAPAGE DES COMPTEURS. Même origine : ces entrées-là arrivent sans
    // `progressItemCount`, et comme cette fonction ne construit que les entrées ABSENTES,
    // le trou ne se rebouchait jamais — l'avancement restait à 0 % pour toujours, y compris
    // une fois la copie rendue. On repose donc les compteurs depuis la config au premier
    // passage, et on recompte l'avancement.
    //
    // Rien d'autre n'est touché : ni les scores, ni les statuts, ni `updatedAt` — c'est une
    // réparation, pas une action de l'apprenant.
    if (!(entree.progressItemCount > 0)) {
        entree.questionCount = questionsDuChapitre(chapterConfig, entree).length || entree.questionCount || 0;
        entree.courseValidationCount = chapterConfig.courseValidationCount || entree.courseValidationCount || 0;
        entree.progressItemCount = chapterConfig.progressItemCount ||
                                   (entree.questionCount + entree.courseValidationCount);
        if (!entree.maxPoints) entree.maxPoints = chapterConfig.maxPoints || 0;

        const rattrapage = compterAvancement(entree, chapterConfig);
        entree.answeredQuestions = rattrapage.repondues;
        entree.answeredCourses = rattrapage.coursValides;
        entree.completionPercent = rattrapage.pourcentage;
    }
}

/**
 * Restaure les réponses sauvegardées au chargement de la page
 * @param {Object} progress - La progression de l'apprenant
 * @param {string|number} chapterId - L'ID du chapitre
 */
function restoreSavedAnswers(progress, chapterId) {
    const chapter = progress.chapters[chapterId];
    if (!chapter) return;

    // En Examen, aucun verdict tant que la correction n'est pas publiée (décision du
    // 2026-11-19) : les réponses sont remises dans la page, sans « ✅ Correct ».
    const sansVerdict = modeChapitre(chapter, (typeof window !== 'undefined' && window.currentChapterConfig) || {}) === 'exam'
        && chapter.submissionStatus !== 'validated';

    // ✅ Utiliser requestAnimationFrame pour ne pas bloquer le rendu
    requestAnimationFrame(() => {
        Object.entries(chapter.questions).forEach(([questionId, questionData]) => {
            if (questionData.answered) {
                restoreQuestionState(questionId, questionData, { sansVerdict });
            }
        });
    });
}

/**
 * Restaure l'état d'une question spécifique
 * @param {string} questionId - L'ID de la question
 * @param {Object} questionData - Les données de la question
 * @param {{sansVerdict?: boolean}} [options] - sansVerdict : remettre la réponse seule
 *        (Examen non corrigé), ni retour juste/faux ni champ figé
 */
function restoreQuestionState(questionId, questionData, { sansVerdict = false } = {}) {
    if (sansVerdict) questionData = { ...questionData, isCorrect: null };
    // Restaurer les inputs QCM
    if (Array.isArray(questionData.answer)) {
        // Réponse multiple (checkboxes)
        questionData.answer.forEach(value => {
            const input = document.querySelector(`input[name="qcm_${questionId}"][value="${value}"]`);
            if (input) {
                input.checked = true;
                input.disabled = !ALLOW_MULTIPLE_ATTEMPTS && questionData.isCorrect === true;
            }
        });
    } else if (typeof questionData.answer === 'number') {
        // Réponse unique (radio ou select)
        const radio = document.querySelector(`input[name="qcm_${questionId}"][value="${questionData.answer}"]`);
        if (radio) {
            radio.checked = true;
            radio.disabled = !ALLOW_MULTIPLE_ATTEMPTS && questionData.isCorrect === true;
        }
        
        const select = document.querySelector(`select#select_${questionId}`);
        if (select) {
            select.value = questionData.answer;
            select.disabled = !ALLOW_MULTIPLE_ATTEMPTS && questionData.isCorrect === true;
        }
    } else if (typeof questionData.answer === 'string') {
        // Réponse texte
        const input = document.getElementById(`short_${questionId}`);
        if (input) {
            input.value = questionData.answer;
            input.disabled = !ALLOW_MULTIPLE_ATTEMPTS && questionData.isCorrect === true;
        }
        
        const textarea = document.getElementById(`open_${questionId}`);
        if (textarea) {
            textarea.value = questionData.answer;
            textarea.disabled = !ALLOW_MULTIPLE_ATTEMPTS && questionData.isCorrect === true;
        }
    }
    
    // Afficher le feedback
    const feedback = document.getElementById(`feedback_${questionId}`);
    if (feedback && !sansVerdict) {
        if (questionData.isCorrect === true) {
            feedback.innerHTML = `<span class="success">✅ Correct</span>`;
            feedback.className = 'feedback show success';
        } else if (questionData.isCorrect === false) {
            feedback.innerHTML = `<span class="error">❌ Incorrect</span>`;
            feedback.className = 'feedback show error';
        } else  if (questionData.answer){
            feedback.innerHTML = `<span class="warning">⏳ En attente de correction</span>`;
            feedback.className = 'feedback show warning';
        }
    }
    
    // Désactiver le bouton si nécessaire
    if (!ALLOW_MULTIPLE_ATTEMPTS && questionData.isCorrect === true) {
        const button = document.querySelector(`.question-section[data-question-id="${questionId}"] .btn-check-answer`);
        if (button) {
            window.memoriserLibelleBouton?.(button);
            button.disabled = true;
            button.textContent = '✓ Validé';
        }
    }
}

// ============================================================================
// NOUVELLES FONCTIONS - GESTION DES RENDUS ET CORRECTIONS
// ============================================================================

/**
 * Soumet un chapitre pour correction
 * @param {Object} progress - La progression de l'apprenant
 * @param {string|number} chapterId - L'ID du chapitre
 * @param {string} submissionDeadline - Date limite de rendu (ISO)
 * @param {Object} [chapterConfig] - le chapitre publié (inutilisé depuis le lot 3 : la copie a sa version)
 */
function submitChapter(progress, chapterId, submissionDeadline, chapterConfig) {
    const chapter = progress.chapters[chapterId];
    if (!chapter) return;

    const now = new Date().toISOString();
    const isLate = submissionDeadline && new Date(now) > new Date(submissionDeadline);

    // Le rendu efface la demande de reprise et une éventuelle validation antérieure :
    // sans cela la dérivation remettrait aussitôt le chapitre dans son ancien état.
    // setSubmissionStatus s'en charge.
    chapter.submittedAt = now;
    setSubmissionStatus(chapter, isLate ? "late_submitted" : "submitted");
    
    // Mettre à jour manualCorrectionStatus pour questions nécessitant correction.
    // UNE QUESTION DÉJÀ CORRIGÉE PAR LE FORMATEUR LE RESTE (2026-11-06) : en atelier, l'apprenant
    // fait valider sa consigne en main propre (note + AR saisi), PUIS rend son chapitre — le
    // rendu la repassait « pending », note gardée, et le suivi des apprenants la redemandait.
    Object.values(chapter.questions).forEach(q => {
        if (q.manualCorrectionStatus === "corrected" || q.manualCorrectionStatus === "validated") return;
        if (q.needsManualCorrection && q.isCorrect === true) {
            // Réponse correcte détectée automatiquement (semi-auto avec réponse exacte)
            q.manualCorrectionStatus = "not_needed";
        } else if (q.needsManualCorrection && q.isCorrect === null && q.answered) {
            // Réponse en attente de correction manuelle
            q.manualCorrectionStatus = "pending";
        }
    });
    
    recomputeChapterStats(chapter);
}

/**
 * Rejuge le retard d'une copie rendue sur une nouvelle date limite (ISO, ou null pour « pas de
 * date »). submitChapter juge le retard une fois, sur la date de l'instant du rendu ; une date
 * corrigée après coup laissait la copie « en retard » pour toujours (constaté le 06/11/2026, une
 * date appliquée par erreur à toute une classe). Même comparaison que submitChapter, sur
 * submittedAt. Seule une copie rendue en attente du formateur est concernée : une correction
 * publiée juge son retard sur les dates (core/echeances.js), une copie renvoyée pour reprise sera
 * rejugée à son prochain rendu. Copie de rejugerRetard dans XSpro (datesLimitesParcours.js) : les
 * modifier ensemble.
 * @returns {boolean} vrai si le statut a changé
 */
function rejugerRetard(chapter, dateLimite) {
    if (!chapter || !chapter.submittedAt || isNaN(new Date(chapter.submittedAt))) return false;
    if (chapter.validatedAt || chapter.revisionRequestedAt) return false;
    if (chapter.submissionStatus !== 'submitted' && chapter.submissionStatus !== 'late_submitted') return false;
    const limite = dateLimite && !isNaN(new Date(dateLimite)) ? new Date(dateLimite) : null;
    const statut = limite && new Date(chapter.submittedAt) > limite ? 'late_submitted' : 'submitted';
    if (statut === chapter.submissionStatus) return false;
    // submittedAt est posé : setSubmissionStatus le garde, et le recalcul garde l'étiquette.
    setSubmissionStatus(chapter, statut);
    return true;
}

/**
 * L'évaluateur corrige une question
 * @param {Object} progress - La progression de l'apprenant
 * @param {string|number} chapterId - L'ID du chapitre
 * @param {string} questionId - L'ID de la question
 * @param {number} teacherScore - Score attribué
 * @param {string} teacherComment - Commentaire
 * @param {string} teacherFeedback - Feedback détaillé
 * @param {string} action - "corrected" ou "returned_for_revision"
 */
function teacherCorrectQuestion(progress, chapterId, questionId, teacherScore, teacherComment, teacherFeedback, action) {
    const chapter = progress.chapters[chapterId];
    if (!chapter || !chapter.questions[questionId]) return;
    
    const question = chapter.questions[questionId];
    const now = new Date().toISOString();
    
    if (action === "returned_for_revision") {
        question.manualCorrectionStatus = "returned_for_revision";
        question.revisionRequested = true;
        question.revisionRequestedAt = now;
        question.teacherComment = teacherComment;
        question.teacherFeedback = teacherFeedback;
    } else {
        question.teacherScore = teacherScore;
        question.teacherComment = teacherComment;
        question.teacherFeedback = teacherFeedback;
        question.manualCorrectionStatus = "corrected";
        question.correctedBy = "teacher"; // À remplacer par l'ID réel de l'évaluateur
        question.correctedAt = now;
    }
    
    recomputeChapterStats(chapter);
}

/**
 * L'évaluateur valide définitivement une question
 * @param {Object} progress - La progression de l'apprenant
 * @param {string|number} chapterId - L'ID du chapitre
 * @param {string} questionId - L'ID de la question
 */
function teacherValidateQuestion(progress, chapterId, questionId) {
    const chapter = progress.chapters[chapterId];
    if (!chapter || !chapter.questions[questionId]) return;
    
    const question = chapter.questions[questionId];
    question.manualCorrectionStatus = "validated";
    question.correctedAt = new Date().toISOString();
    
    recomputeChapterStats(chapter);
}

/**
 * L'évaluateur approuve un chapitre
 * @param {Object} progress - La progression de l'apprenant
 * @param {string|number} chapterId - L'ID du chapitre
 */
function teacherApproveChapter(progress, chapterId) {
    const chapter = progress.chapters[chapterId];
    if (!chapter) return;
    
    chapter.correctedBy = "teacher"; // À remplacer par l'ID réel
    setSubmissionStatus(chapter, "validated");

    recomputeChapterStats(chapter);
}

/**
 * L'évaluateur demande une révision du chapitre
 * @param {Object} progress - La progression de l'apprenant
 * @param {string|number} chapterId - L'ID du chapitre
 * @param {string} teacherComment - Commentaire général
 */
function teacherRequestRevision(progress, chapterId, teacherComment) {
    const chapter = progress.chapters[chapterId];
    if (!chapter) return;
    
    chapter.teacherComment = teacherComment;
    setSubmissionStatus(chapter, "returned_for_revision");

    recomputeChapterStats(chapter);
}

/**
 * Calcule les statistiques globales pour le dashboard évaluateur
 * @param {Object} progress - La progression de l'apprenant
 * @returns {Object} Statistiques globales
 */
function computeGlobalStats(progress) {
    const chapters = Object.values(progress.chapters);
    
    return {
        globalPendingCorrections: chapters.reduce((sum, ch) => sum + ch.pendingCorrectionCount, 0),
        globalSubmittedChapters: chapters.filter(ch => ch.submissionStatus !== "not_submitted").length,
        globalApprovedChapters: chapters.filter(ch => ch.submissionStatus === "validated").length,
        globalLateSubmissions: chapters.filter(ch => ch.submissionStatus === "late_submitted").length,
        globalRevisionRequests: chapters.filter(ch => ch.submissionStatus === "returned_for_revision").length
    };
}

// ============================================================================
// FONCTIONS UTILITAIRES POUR L'INTERFACE UTILISATEUR
// ============================================================================

/**
 * Calcule toutes les statistiques nécessaires à l'affichage UI d'un chapitre
 * Cette fonction centralise les calculs pour éviter la duplication entre
 * 
 * @param {Object} chapter - Les données de progression du chapitre
 * @param {Object} chapterConfig - La configuration du chapitre depuis cours.chapters_index.json
 * @param {number} [maxNote=20] - Note maximale (défaut: 20)
 * @returns {Object} Toutes les statistiques calculées pour l'UI
 */
function computeChapterUIStats(chapter, chapterConfig, maxNote = 20) {
    if (!chapter || !chapterConfig) {
        return {
            globalPercentage: 0,
            answeredQuestions: 0,
            answeredCourses: 0,
            completedItems: 0,
            totalItems: 0,
            // Stats auto-corrigés
            autoScore: 0,
            autoMaxPossible: 0,
            autoRemainingRisk: 0,
            manualCurrentScore: 0,
            manualRemainingMax: 0,
            note: 0,
            accuracy: 0,
            firstAttemptRate: 0,
            pointsObtenus: 0,
            reussite: 0,
            avctBonneReponse: 0,
            avctReponse: 0,
            totalSuccessQuestions: 0,
            answeredQuestionsAuto: 0
        };
    }

    const now = new Date().toISOString();
    
    // =========================
    // Progression globale
    // =========================
    const avancement = compterAvancement(chapter, chapterConfig);
    const totalItems = avancement.total;
    const totalQuestions = chapter.questionCount || chapterConfig.questionCount || 0;
    const totalValidatableCourses = chapter.courseValidationCount || chapterConfig.courseValidationCount || 0;

    const answeredQuestions = avancement.repondues;
    const answeredCourses = avancement.coursValides;
    const completedItems = avancement.faits;
    const globalPercentage = avancement.pourcentage;

    // =========================
    // Questions auto-corrigées
    // =========================
    const questionsApprenant = questionsDuChapitre(chapterConfig, chapter);
    const autoQuestions = questionsApprenant.filter(q => q.correctionType === 'auto');

    let autoTotalPoints = 0;
    let autoEarnedPoints = 0;
    // penaltySum sert la PRÉCISION : il compte une question jamais tentée comme ratée,
    // parce qu'il mesure la position de l'apprenant sur une échelle de qualité.
    // pointsAcquisAuto sert les POINTS : il la compte à 0, parce qu'elle n'a rien coûté
    // — c'est la règle du bilan, et les deux écrans doivent donner le même nombre.
    let penaltySum = 0;
    let pointsAcquisAuto = 0;
    let totalSuccessQuestions = 0;
    let firstAttemptSuccessCount = 0;
    let answeredQuestionsAuto = 0;
    // Blind : les points suivent la règle du bilan Blind (réponse rendue seule, erreur à 0).
    // La précision, échelle de qualité, garde le barème des essais.
    const blind = Bareme.estBlind(chapter);

    autoQuestions.forEach(q => {
        autoTotalPoints += q.points;

        const qData = chapter.questions[q.id];

        // UNE RÉPONSE VIDE VAUT 0 (décision de l'utilisateur, 20/11/2026) : remplie
        // puis effacée, elle compte comme jamais répondue — 0 point, et non −points.
        if (!qData || qData.attempts <= 0 || !aRepondu(qData)) {
            penaltySum -= q.points;
            return;                     // pointsAcquisAuto : rien, la question est intacte
        }

        answeredQuestionsAuto++;

        if (qData.isCorrect === true) {
            totalSuccessQuestions++;
            autoEarnedPoints += q.points;

            if (qData.attempts === 1) {
                firstAttemptSuccessCount++;
            }

            // Barème partagé, voir core/bareme.js
            penaltySum += Bareme.pointsAuto(q.points, qData.attempts, Bareme.nbOptions(q));
            pointsAcquisAuto += Bareme.pointsAutoJuste(q.points, qData.attempts, Bareme.nbOptions(q), blind);
        } else {
            penaltySum -= q.points;
            pointsAcquisAuto += Bareme.pointsAutoFausse(q.points, blind);
        }
    });

    const firstAttemptRate = totalSuccessQuestions > 0
        ? Math.round((firstAttemptSuccessCount / totalSuccessQuestions) * 100)
        : 0;

    let reussite = 0;
    if (autoTotalPoints > 0) {
        reussite = (penaltySum / autoTotalPoints) * 100;
        reussite = Math.max(-100, Math.min(100, reussite));
    }

    const p = reussite / 100;
    const note = maxNote * (1 + p) / 2;

    const avctBonneReponse = autoTotalPoints > 0
        ? (autoEarnedPoints / autoTotalPoints) * 100
        : 0;

    const avctReponse = autoQuestions.length > 0
        ? (answeredQuestionsAuto / autoQuestions.length) * 100
        : 0;

    const accuracy = Math.round((reussite + 100) / 2);

    // Points obtenus : la somme réelle des points auto, plancher à 0 comme dans le bilan.
    //
    // Auparavant ils dérivaient de `note`, la note centrée sur 10/20 : une question réussie
    // au 2e essai valant 0 point s'affichait « 2,5/5 » au bandeau et « 0 sur 5 » au bilan,
    // à un clic l'un de l'autre. Deux nombres de points sur le même écran doivent être le
    // même nombre. `note` et `reussite` restent l'échelle de qualité, lue par la Précision.
    const pointsObtenus = Math.round(Math.max(0, pointsAcquisAuto) * 100) / 100;

    // =========================
    // Stats pour le bilan détaillé
    // =========================
    const allQuestions = questionsApprenant;
    // Tirage ou copie rendue (questions figées au rendu, 01/12/2026) : les points de SES questions.
    const totalPossiblePoints = ((Array.isArray(chapter.questionsTirees) || dateDuRendu(chapter)) ? 0 : chapterConfig.maxPoints) ||
        totalPoints(allQuestions);

    let autoMaxPossible = 0;
    let autoRemainingRisk = 0;
    let manualCurrentScore = 0;
    let manualRemainingMax = 0;

    if (allQuestions) {
        allQuestions.forEach(q => {
            const qData = chapter.questions[q.id];
            
            if (q.correctionType === 'auto') {
                autoMaxPossible += q.points;
            }

            const wasAnswered = qData && (
                qData.answered === true ||
                (typeof qData.answer === 'string' && qData.answer.trim() !== '') ||
                (Array.isArray(qData.answer) && qData.answer.length > 0) ||
                (qData.answer !== null && qData.answer !== undefined && qData.answer !== '')
            );

            if (qData) {
                if (qData.isCorrect === true) {
                    if (q.correctionType === 'auto') {
                        // Déjà compté dans autoScore
                    } else {
                        manualCurrentScore += q.points;
                    }
                } else if (q.correctionType !== 'auto') {
                    if (wasAnswered) {
                        manualRemainingMax += q.points;
                    } else {
                        if (chapter.submissionStatus === 'not_submitted' || 
                            chapter.submissionStatus === 'returned_for_revision') {
                            manualRemainingMax += q.points;
                        }
                    }
                }
            } else {
                if (q.correctionType === 'auto') {
                    autoRemainingRisk += q.points;
                } else if (chapter.submissionStatus === 'not_submitted' || 
                           chapter.submissionStatus === 'returned_for_revision') {
                    manualRemainingMax += q.points;
                }
            }
        });
    }

    return {
        // Progression globale
        globalPercentage,
        answeredQuestions,
        answeredCourses,
        completedItems,
        totalItems,
        totalQuestions,
        totalValidatableCourses,
        
        // Stats auto-corrigés (pour affichage stats)
        autoScore: autoEarnedPoints,
        autoMaxPossible: autoTotalPoints,
        autoRemainingRisk,
        manualCurrentScore,
        manualRemainingMax,
        note: Math.round(note * 10) / 10,
        accuracy,
        firstAttemptRate,
        pointsObtenus,
        reussite: Math.round(reussite * 100) / 100,
        avctBonneReponse: Math.round(avctBonneReponse * 100) / 100,
        avctReponse: Math.round(avctReponse * 100) / 100,
        totalSuccessQuestions,
        answeredQuestionsAuto,
        penaltySum: Math.round(penaltySum * 10) / 10,
        
        // Pour le bilan détaillé
        totalPossiblePoints,
        autoTotalPoints
    };
}

// ============================================================================
// EXPORTS GLOBAUX
// ============================================================================

window.ProgressManager = {
    // Configuration
    ALLOW_MULTIPLE_ATTEMPTS,
    
    // Fonctions utilitaires
    getCurrentChapterId,
    getCurrentStudentId,
    
    // Chargement / Sauvegarde (async)
    loadProgress,
    prechargerProgression,
    versionDeLaPage,
    saveProgress,
    saveProgressDiffere,     // sauvegarde groupée (réponses), cf. DELAI_SAUVEGARDE_GROUPEE_MS
    envoyerDifferees,
    
    // Initialisation
    initProgress,
    initChapter,
    tirerQuestions,
    questionsDuChapitre,
    questionsPubliees,
    configDeLaCopie,
    noterVersionPubliee,
    relireVersionPubliee,
    dateDuRendu,
    dateLimiteDuChapitre,
    dureeAFiger,
    initQuestion,
    getOrCreateStudentProgress,
    ensureChapterInitialized,
    degelerContexteChapitre,
    
    // Enregistrement des réponses
    recordAnswer,
    enregistrerBrouillon,
    fixerFormatReponse,
    retirerHistoriques,
    aRepondu,
    ramenerEssaisExamen,

    // Avancement — le seul calcul, partagé par tous les écrans
    compterAvancement,
    pourcentageAvancement,
    pourcentageEntier,

    // Recalcul des statistiques
    recomputeChapterStats,
    setSubmissionStatus,      // le seul écrivain légitime de submissionStatus
    recomputeSubmissionStatus,
    recomputeGlobalStats,
    computeGlobalStats,
    
    // Nouvelles fonctions - Rendus et corrections
    submitChapter,
    rejugerRetard,
    teacherCorrectQuestion,
    teacherValidateQuestion,
    teacherApproveChapter,
    teacherRequestRevision,
    
    // Déverrouillage
    unlockNextChapter,
    
    // Restauration
    restoreSavedAnswers,
    restoreQuestionState,
    
    // Fonctions utilitaires pour l'UI
    computeChapterUIStats
};
