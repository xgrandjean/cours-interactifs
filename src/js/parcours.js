/**
 * parcours.js — Module partagé multi-parcours
 * ============================================
 * Charger EN PREMIER sur toutes les pages, avant storage.js et dataStorage.js.
 *
 * Responsabilités :
 *  1. Résoudre la redirection GitHub Pages (param ?r=)
 *  2. Détecter le slug du parcours depuis l'URL, quel que soit le nom du dépôt
 *     <BASE>/parcours/src/nsi-term → slug = "nsi-term"
 *  3. Lire/écrire le token élève (query param → sessionStorage)
 *  4. Exposer window.Parcours (slug, token, scopedStorage, logout…)
 *
 * PHILOSOPHIE : on ne patche RIEN dans storage.js.
 * À la place, scopedStorage(slug, token) retourne un wrapper
 * qui préfixe les clés avant d'appeler storage.get/set/remove.
 * Supabase reçoit donc des clés comme "nsi-term:STU001:course_progress"
 * et le cache localStorage suit la même convention.
 *
 * Exposition publique :
 *   window.Parcours.slug              → "nsi-term"
 *   window.Parcours.token             → "STU001" | null
 *   window.Parcours.scoped            → wrapper storage préfixé (disponible après storage.js)
 *   window.Parcours.makeScoped()      → recrée le wrapper (appelé après storage.js)
 *   window.Parcours.logout()          → efface session + redirect login
 *   window.Parcours.allSlugs()        → slugs connus depuis le cache localStorage
 *   window.Parcours.studentsForSlug() → tokens élèves d'un parcours
 */
(function () {
  'use strict';

  // ── 1. RÉSOLUTION GITHUB PAGES ──────────────────────────────
  // 404.html encode l'URL dans ?r= et redirige vers la racine.
  // On restaure l'URL propre ici avant toute détection de slug.
  (function resolveGitHubRedirect() {
    var params = new URLSearchParams(window.location.search);
    var r = params.get('r');
    if (!r) return;
    var decoded = decodeURIComponent(r);
    // decoded = "cours-interactifs/parcours/nsi-term?token=STU001"
    var newUrl = window.location.protocol + '//' + window.location.host + '/' + decoded;
    window.history.replaceState(null, '', newUrl);
  })();

  // ── 2. DÉTECTION DU SLUG ─────────────────────────────────────
  // Structure attendue, une fois le préfixe du site retiré :
  //   parcours/src/{slug}[/...]  →  ["parcours", "src", "nsi-term", ...]
  var SUBFOLDER = 'parcours';

  /**
   * Le chemin de la page, débarrassé du préfixe du site.
   *
   * window.BASE est déduit par config.js de l'emplacement réel du script :
   * '/cours-interactifs' sur un dépôt de projet, '' à la racine d'un domaine ou
   * en local. Le nom du dépôt était ici écrit en dur, ce qui condamnait le site
   * à ce seul nom : publié sous un autre (un second déploiement, le site
   * partagé, un fork renommé), il ne reconnaissait plus ses propres adresses de
   * parcours et retombait sur la session — vide au premier clic sur un lien
   * envoyé à un élève, donc aucun parcours affiché, sans rien pour l'expliquer.
   */
  function cheminSousLaBase() {
      var chemin = window.location.pathname;
      var base   = (typeof window.BASE === 'string') ? window.BASE : '';
      if (base && chemin.indexOf(base) === 0) chemin = chemin.slice(base.length);
      return chemin.replace(/^\//, '');
  }


  function detectSlug() {
      // ✅ Priorité 1 : query param ?parcours=
      var urlSlug = new URLSearchParams(window.location.search).get('parcours');
      if (urlSlug) return urlSlug;

      var parts = cheminSousLaBase().split('/');

      // ✅ Servi par le web, quel que soit le nom du dépôt : une seule règle
      //    couvre le dépôt de projet (/<depot>/parcours/src/{slug}/...), la page
      //    d'utilisateur ou le domaine personnalisé (/parcours/src/{slug}/...)
      //    et le serveur local, puisque le préfixe a déjà été retiré.
      if (parts[0] === SUBFOLDER && parts[1] === 'src' && parts[2]) {
          return parts[2];
      }

      // ✅ Electron (file: ou protocole custom) : pathname = /chemin/absolu/parcours/src/{slug}/...
      //    On cherche le segment "src" précédé de SUBFOLDER, indépendamment du préfixe
      if (!window.location.hostname || window.location.protocol === 'file:') {
          var srcIdx = parts.indexOf('src');
          if (srcIdx > 0 && parts[srcIdx - 1] === SUBFOLDER && parts[srcIdx + 1]) {
              return parts[srcIdx + 1];
          }
      }

      // ✅ Fallback : slug stocké en session
      var sessionSlug = sessionStorage.getItem('parcours:current:slug');
      if (sessionSlug) return sessionSlug;
      return '';
  }
  // ── 3. LECTURE DU TOKEN ─────────────────────────────────────
  /**
   * Une session formateur est-elle ouverte dans cet onglet ? Le drapeau est posé par
   * teacher-login.html ; la vue formateur d'une copie s'ouvre en iframe depuis
   * teacher.html, même onglet, même origine : elle le voit.
   */
  function estSessionFormateur() {
    try { return sessionStorage.getItem('teacher_authenticated') === 'true'; }
    catch (_) { return false; }
  }

  /**
   * Vue formateur (teacher_view=true) — SEULEMENT avec une session formateur. Le
   * paramètre seul désactivait l'anti-IA, le blocage copier-coller et l'ordre
   * aléatoire : un élève qui l'ajoutait à l'URL avec son propre jeton obtenait sa
   * copie en clair (19/10/2026). Sans session, le paramètre est ignoré et la page se
   * comporte en élève. Seul juge : chapterInit.js, chapitre.js, chapterAntiIA.js,
   * choixOrdre.js, qrQuestion.js et progressManager.js passent par ici.
   */
  function estVueFormateur(params) {
    params = params || new URLSearchParams(window.location.search);
    return params.get('teacher_view') === 'true' && estSessionFormateur();
  }

  /** Simulation (simulation=true) — même garde : elle inscrit un apprenant dans users_list. */
  function estSimulationFormateur(params) {
    params = params || new URLSearchParams(window.location.search);
    return params.get('simulation') === 'true' && estSessionFormateur();
  }

  /**
   * L'identité de la page est-elle imposée par l'URL plutôt que par la session ?
   * Vrai pour l'aperçu formateur (teacher_view) et pour la simulation, avec session
   * formateur dans les deux cas.
   */
  function identiteParUrl(params) {
    return estVueFormateur(params) || estSimulationFormateur(params);
  }

  function readToken(slug) {
    if (!slug) return null;
    var params  = new URLSearchParams(window.location.search);

    // Identité portée par l'URL, indépendamment de toute session élève active dans
    // cet onglet : aperçu formateur (apprenant réel prévisualisé) ou simulation
    // (apprenant de simulation). Dans les deux cas on ne touche pas à la session,
    // voir plus bas — sinon ouvrir un aperçu depuis le tableau de bord y installerait
    // une identité d'élève.
    if (identiteParUrl(params) && params.has('student_id')) {
      return params.get('student_id');
    }

    var fromUrl = params.get('token');
    var ssKey   = 'parcours:' + slug + ':token';

    if (fromUrl) {
      sessionStorage.setItem(ssKey, fromUrl);
      // Nettoie le token de la barre d'adresse (ne pas exposer le token)
      params.delete('token');
      var clean = window.location.pathname +
        (params.toString() ? '?' + params.toString() : '');
      window.history.replaceState(null, '', clean);
      return fromUrl;
    }
    return sessionStorage.getItem(ssKey) || null;
  }

  // ── 4. SCOPED STORAGE (WRAPPER PRÉFIXÉ) ─────────────────────
  // Ne patche pas storage.js. Retourne un objet avec les mêmes
  // méthodes que `storage` mais qui préfixe toutes les clés avec
  // "[slug]:[token]:" avant d'appeler storage.get/set/remove.
  //
  // Les clés Supabase ressembleront à :
  //   "nsi-term:STU001:course_progress"
  //   "nsi-term:teacher:users_list"
  //   "nsi-term:config:chapter_config"
  //
  // Le cache localStorage (géré par storage.js) sera :
  //   "_cache_nsi-term:STU001:course_progress"

  // Chemin des données de l'élève, constaté une fois par page (cf. accesDirect ci-dessous).
  var _accesDirectPromesse = null;
  var _cheminDonnees = null;   // 'direct' | 'pont' | null tant qu'on ne sait pas

  function makeScopedStorage(slug, token) {
    var studentPrefix = slug + ':' + (token || '_guest') + ':';
    var teacherPrefix = slug + ':teacher:';
    var configPrefix  = slug + ':config:';

    // ── Pont vers la fonction serveur "student-progress" (Phase 3 du plan
    // multi-formateur) ────────────────────────────────────────────────────
    // Une fois la RLS fermée en mode Web (backend cloud), un élève anonyme
    // (aucune session formateur posée sur le provider, cf. Phase 2 —
    // storage.setOwnerSession) ne peut plus jamais lire/écrire app_data en
    // direct : owner_id = auth.uid() échoue toujours pour un appel anonyme.
    // Seule la donnée élève (studentPrefix) a besoin de ce détour — les
    // données formateur/config restent volontairement en accès direct,
    // protégées par la RLS elle-même (un élève n'a pas à les toucher).
    //
    // ⚠️ Le pont lui-même (studentProgressBridge.js) n'a jamais tourné contre
    // une fonction serveur réelle — à valider dès qu'un projet de test existe.
    // ── Direct ou pont : une capacité CONSTATÉE, pas un réglage (19/10/2026) ──
    // Le pont (fonction serveur) coûte 5 s à froid et 0,6 s à chaud, et une page de chapitre
    // l'appelait sept fois. Il n'est indispensable qu'en Web multi-formateur, où les lignes
    // portent un owner_id et sont fermées aux anonymes. Comment le savoir sans réglage : si la
    // page a pu lire la ligne cours.json de parcours_data sans session (staticJson, source
    // « provider »), les autres lignes du même projet se lisent et s'écrivent de même (mêmes
    // permissions de table) : mono-formateur, accès direct, 0,1 à 0,4 s par lecture, et la
    // progression profite de storage.js (serveur d'abord, file hors ligne, bandeau). Si cette
    // lecture a échoué (repli sur le fichier statique, ou rien), on passe par le pont comme avant.
    //   personnel (local, ou session formateur sur le provider) → direct
    //   web, cours.json lu dans parcours_data                   → direct
    //   web, cours.json refusé                                  → pont
    function accesDirect() {
      if (_accesDirectPromesse) return _accesDirectPromesse;
      _accesDirectPromesse = (async function() {
        await attendrePretPourPont();
        var direct = deciderCheminDonnees(
          window._storageBackend,
          !!(window._storageProvider && window._storageProvider._ownerId),
          await sourceCoursJson()
        ) === 'direct';
        _cheminDonnees = direct ? 'direct' : 'pont';
        console.log('[Parcours] chemin des données :', _cheminDonnees);
        try { document.dispatchEvent(new CustomEvent('parcours:cheminDonnees', { detail: _cheminDonnees })); } catch (e) {}
        return direct;
      })();
      return _accesDirectPromesse;
    }

    async function sourceCoursJson() {
      if (!window.staticJson || typeof window.staticJson.getWithInfo !== 'function') return null;
      try {
        var info = await window.staticJson.getWithInfo('/parcours/cours.json');
        return info ? info.source : null;
      } catch (e) {
        return null;
      }
    }

    /** La progression de l'élève passe-t-elle par le pont serveur ? (async : attend le constat) */
    async function utiliserPont() {
      var backend = window._storageBackend;
      var p = window._storageProvider;
      if ((backend !== 'supabase' && backend !== 'appwrite')   // mode local : jamais de pont
          || (p && p._ownerId)) {                               // session formateur active : direct, la RLS s'en charge
        if (!_cheminDonnees) _cheminDonnees = 'direct';
        return false;
      }
      return !(await accesDirect());
    }

    // Un appel très précoce (juste après DOMContentLoaded, avant que storage.js
    // n'ait fini de poser window._storageBackend/_storageProvider) faisait
    // répondre shouldUseProgressBridge() "false" par pur timing — jamais par
    // backend réel — et retombait sur l'écriture directe, refusée par la RLS
    // (constaté : premier "Vérifier" d'une session, réponse mise en file
    // d'attente hors-ligne puis rejouée telle quelle, jamais via le pont).
    async function attendrePretPourPont() {
      if (window._storageProvider) return;
      if (window.storage && typeof window.storage.init === 'function') {
        try { await window.storage.init(); } catch (e) {}
      }
    }

    // Le pont passe à côté de storage.js, donc de son cache localStorage : sans ce relais,
    // la copie en cache restait celle de la première lecture, et la page d'accueil — qui lit
    // le cache d'abord — montrait « Non commencé » sur des chapitres rendus (constaté le
    // 2026-10-15 avec un jeton élève, sans session formateur). On l'aligne après chaque
    // échange réussi avec le pont, même format que Cache.set (storage.js).
    function majCachePont(prefix, key, value) {
      if (window.storage && window.storage._noCache) return;
      try { localStorage.setItem('_cache_' + prefix + key, JSON.stringify(value)); } catch (e) {}
    }

    function wrap(prefix, isStudentScope) {
      return {
        // options.strict : une panne lève au lieu de rendre cache ou null (storage.get).
        get: async function(key, options) {
          if (isStudentScope) {
            if (await utiliserPont()) {
              // Une panne du pont REMONTE (comme pour whoami) : la rendre en null ferait
              // croire « pas de progression », et la page en créerait une vide par-dessus
              // celle du serveur. null ne veut dire que « pas de ligne ».
              var lecture = await window.StudentProgressBridge.lire(slug, token, key);
              if (!lecture.ok) {
                var panne = new Error(lecture.erreur || 'service injoignable');
                panne.serviceIndisponible = true;
                throw panne;
              }
              var lu = lecture.value;
              if (lu !== null && lu !== undefined) majCachePont(prefix, key, lu);
              return lu;
            }
          }
          // storage est défini par storage.js, chargé juste après
          return window.storage ? window.storage.get(prefix + key, options) : Promise.resolve(null);
        },
        set: async function(key, value) {
          if (isStudentScope) {
            if (await ecrirePar_Pont()) {
              // Ce qui a été mis en file AVANT ce point (copie de sécurité d'une sauvegarde
              // groupée, échec précédent) est rendu caduc par cette écriture si elle passe.
              var sync = window.SyncManager;
              var seqDepart = sync ? sync._seq : 0;
              var ecriture = await window.StudentProgressBridge.ecrire(slug, token, key, value);
              if (!ecriture.ok) {
                // Un échec du pont rejoint la file d'attente, avec la relance étalée, au lieu
                // d'être perdu jusqu'à la sauvegarde suivante (19/11/2026). Il sera rejoué par
                // le pont (SyncManager._rejouer, op.pont).
                if (window.storage && typeof window.storage.mettreEnFilePont === 'function') {
                  window.storage.mettreEnFilePont(prefix + key, value, { slug: slug, token: token, key: key }, ecriture.erreur);
                  return undefined;
                }
                var echec = new Error(ecriture.erreur || 'service injoignable');
                echec.serviceIndisponible = true;
                throw echec;
              }
              if (sync && typeof sync.retirerAnciennes === 'function' && sync.hasPendingFor(prefix + key)) {
                sync.retirerAnciennes(prefix + key, seqDepart);
              }
              majCachePont(prefix, key, value);
              return ecriture.value;
            }
          }
          return window.storage ? window.storage.set(prefix + key, value) : Promise.resolve();
        },
        remove: function(key) {
          // Pas de détour pont ici : la suppression de progression élève reste
          // une action formateur (réinitialisation), toujours faite en session
          // authentifiée — cf. Phase 3 du plan.
          return window.storage ? window.storage.remove(prefix + key) : Promise.resolve();
        },
        // Préfixe brut, utile pour les clés legacy (DataStorage)
        prefix: prefix
      };
    }

    // ÉCRITURES PAR LE PONT, CHOISIES (19/11/2026). En plus du cas constaté ci-dessus (Web
    // multi-formateur), le formateur peut cocher « Écritures des élèves par la fonction serveur »
    // (fenêtre des paramètres de la base de XPro, publié dans storage/config.json →
    // window._ecrituresParPont). Seules les ÉCRITURES de la progression de l'élève passent alors
    // par la fonction : elle écrit avec la clé du projet, qui échappe à la limite de 120 écritures
    // par minute de la salle (mesuré). Les lectures restent directes, plus rapides et non limitées.
    async function ecrirePar_Pont() {
      if (window._ecrituresParPont === true && window.StudentProgressBridge && token) return true;
      return utiliserPont();
    }

    // La fonction serveur met 4 à 5 s à démarrer à froid : quand les écritures passent par elle,
    // on la réveille dès l'ouverture d'une page, sans attendre, pour que la première réponse de
    // l'élève ne paie pas ce démarrage. Une fois par page.
    var _reveilEnvoye = false;
    function reveillerPont() {
      if (_reveilEnvoye || window._ecrituresParPont !== true || !token || !window.StudentProgressBridge) return;
      _reveilEnvoye = true;
      try {
        var p = window.StudentProgressBridge.whoami(slug, token);
        if (p && typeof p.catch === 'function') p.catch(function () {});
      } catch (e) { /* un réveil manqué ne coûte que le démarrage à froid */ }
    }

    return {
      // Chemin des données de l'élève (cf. accesDirect)
      utiliserPont: utiliserPont,
      accesDirect:  accesDirect,
      // Les écritures de la progression passent-elles par le pont (constaté ou choisi) ?
      ecritureParPont: ecrirePar_Pont,
      reveillerPont: reveillerPont,
      // Ce que le pont demande pour rejouer une écriture de la progression (file d'attente).
      infoPont: function (key) { return { slug: slug, token: token, key: key }; },
      // Données de l'élève courant
      student: wrap(studentPrefix, true),
      // Données formateur (users_list, teacher_name…)
      teacher: wrap(teacherPrefix, false),
      // Config du parcours (chapter_config, locks, examMode…)
      config:  wrap(configPrefix, false),

      // Préfixe élève brut — utilisé par DataStorage pour les clés comme
      // "student_{token}_progress" → devient "nsi-term:STU001:student_STU001_progress"
      studentPrefix: studentPrefix,
      teacherPrefix: teacherPrefix,
      configPrefix:  configPrefix,
    };
  }

  // ── 5. NAVIGATION ────────────────────────────────────────────
  // Utilise window.BASE depuis config.js (env-aware : "" en local, "/cours-interactifs" sur GitHub Pages)
  var BASE = (window.BASE || '') + '/';

  function parcoursBase(slug) {
    return BASE + SUBFOLDER + '/src/' + slug + '/';
  }

  function loginUrl(slug) {
    return BASE + 'src/html/login.html?parcours=' + slug;
  }

  // ── 6. LISTE DES PARCOURS / ÉLÈVES (depuis cache localStorage)
  // Le cache de storage.js utilise le préfixe "_cache_".
  // On scanne ces clés pour découvrir les slugs et tokens existants.

  function allSlugs() {
    var slugs = new Set();
    for (var i = 0; i < localStorage.length; i++) {
      var k = localStorage.key(i);
      // Clés de cache : "_cache_nsi-term:STU001:..."
      if (k && k.startsWith('_cache_')) {
        var parts = k.slice('_cache_'.length).split(':');
        if (parts.length >= 2) slugs.add(parts[0]);
      }
    }
    return Array.from(slugs);
  }

  function studentsForSlug(slug) {
    var tokens = new Set();
    var cachePrefix = '_cache_' + slug + ':';
    for (var i = 0; i < localStorage.length; i++) {
      var k = localStorage.key(i);
      if (k && k.startsWith(cachePrefix)) {
        var rest  = k.slice(cachePrefix.length);
        var token = rest.split(':')[0];
        if (token && token !== 'teacher' && token !== 'config') {
          tokens.add(token);
        }
      }
    }
    return Array.from(tokens);
  }

  // Ordre d'affichage des parcours : alphabétique sur le libellé montré (« P001 Les bases »…), les
  // nombres comparés comme des nombres (P2 avant P10), sans tenir compte des accents ni de la casse.
  // cours.json garde l'ordre de publication ; seules les listes à l'écran sont triées (demande de
  // l'utilisateur, 21/10/2026). Rend une copie triée ; `libelle(p)` dit le texte affiché.
  function trierParcours(liste, libelle) {
    var lib = libelle || function (p) { return p.label || p.slug || ''; };
    return (liste || []).slice().sort(function (a, b) {
      return String(lib(a) || '').localeCompare(String(lib(b) || ''), 'fr', { numeric: true, sensitivity: 'base' });
    });
  }

  // 📦 Parcours archivé par le formateur (XPro, « Archiver sur le site » : `archive: true` dans
  // cours.json). Il reste publié, ses données restent ; il n'est plus proposé aux élèves ni à la
  // correction en salle, et le tableau de bord le range dans « Archivés » (21/10/2026).
  function estArchive(p) { return !!(p && p.archive); }
  function parcoursEnLigne(liste) { return (liste || []).filter(function (p) { return !estArchive(p); }); }
  function parcoursArchives(liste) { return (liste || []).filter(estArchive); }

  // La décision, pure : backend, session formateur sur le provider, source de cours.json
  // ('provider' | 'static' | null). Rend 'direct' ou 'pont'. Voir accesDirect().
  function deciderCheminDonnees(backend, sessionFormateur, sourceCoursJson) {
    if (backend !== 'supabase' && backend !== 'appwrite') return 'direct';
    if (sessionFormateur) return 'direct';
    return sourceCoursJson === 'provider' ? 'direct' : 'pont';
  }

  // ── 7. ASSEMBLAGE ────────────────────────────────────────────
  var slug  = detectSlug();
  var token = readToken(slug);
  var identitePortéeParUrl = identiteParUrl(new URLSearchParams(window.location.search));

  // Compatibilité avec le code existant qui lit sessionStorage directement.
  // On n'écrit PAS la session quand l'identité vient de l'URL : ni l'apprenant
  // prévisualisé par le formateur, ni l'apprenant de simulation ne doivent
  // s'installer dans la session de l'onglet.
  if (token && !identitePortéeParUrl) {
    sessionStorage.setItem('current_student_token', token);
  }

  // scoped est null au moment de l'exécution de ce script
  // (storage.js n'est pas encore chargé).
  // Il faut appeler Parcours.makeScoped() après storage.js,
  // ou utiliser Parcours.scoped qui est un Proxy lazy.
  var _scoped = null;

  function makeScoped() {
    _scoped = makeScopedStorage(slug, token);
    return _scoped;
  }

  // Proxy lazy : _scoped est initialisé à la première utilisation
  // si makeScoped() n'a pas encore été appelé
  var scopedProxy = new Proxy({}, {
    get: function(_, prop) {
      if (!_scoped) makeScoped();
      return _scoped[prop];
    }
  });

  window.Parcours = Object.freeze({
    slug:  slug,
    token: token,

    // Wrapper storage préfixé — disponible après storage.js
    // Utilisation : await Parcours.scoped.student.get('course_progress')
    get scoped() { return scopedProxy; },

    // Recrée le wrapper (à appeler explicitement si besoin)
    makeScoped: makeScoped,

    // Vue formateur / simulation / identité par l'URL : voir plus haut, le paramètre
    // d'URL ne vaut qu'avec une session formateur.
    estSessionFormateur: function() { return estSessionFormateur(); },
    estVueFormateur:     function() { return estVueFormateur(); },
    identiteParUrl:      function() { return identiteParUrl(new URLSearchParams(window.location.search)); },

    // Chemin des données de l'élève : 'direct' ou 'pont', constaté une fois par page
    // (accesDirect, dans makeScopedStorage). utiliserPont() est le seul juge : dataStorage.js,
    // chapterRepository.js et user.html l'appellent, plus de copie de la règle.
    utiliserPont:         function() { return scopedProxy.utiliserPont(); },
    accesDirect:          function() { return scopedProxy.accesDirect(); },
    cheminDonnees:        function() { return _cheminDonnees; },
    deciderCheminDonnees: deciderCheminDonnees,

    // URL helpers
    homeUrl:  parcoursBase(slug),
    loginUrl: loginUrl(slug),
    // URL de la page d'accueil du parcours (liste des chapitres)
    // → /src/html/user.html?parcours=math-Term
    userHomeUrl: BASE + 'src/html/user.html?parcours=' + slug,

    // Redirection
    redirectToLogin: function() {
      window.location.href = loginUrl(slug);
    },

    logout: function() {
      sessionStorage.removeItem('parcours:' + slug + ':token');
      sessionStorage.removeItem('parcours:' + slug + ':identite');   // mémo d'identité (dataStorage.js)
      sessionStorage.removeItem('current_student_token');
      window.location.href = loginUrl(slug);
    },

    // Découverte (depuis cache localStorage)
    allSlugs:         allSlugs,
    studentsForSlug:  studentsForSlug,

    // Listes de parcours à l'écran, dans l'ordre alphabétique (connexion, tableau de bord, atelier)
    trierParcours:    trierParcours,
    // Parcours archivés (📦) : retirés des listes des élèves, à part au tableau de bord
    estArchive:       estArchive,
    parcoursEnLigne:  parcoursEnLigne,
    parcoursArchives: parcoursArchives,

    // Infos de débogage. `repoName` a disparu avec la constante qu'il exposait :
    // personne ne le lisait, et il annonçait un nom de dépôt qui n'était pas
    // celui servant la page. `base` est déduit, donc toujours exact.
    base:       (typeof window.BASE === 'string') ? window.BASE : '',
    subFolder:  SUBFOLDER,
  });

  // if (slug || token) console.log('[Parcours] slug=' + slug + ' token=' + (token ? token : 'null'));

})();
