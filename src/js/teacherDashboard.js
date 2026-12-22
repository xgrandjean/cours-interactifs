/**
 * teacherDashboard.js - Contrôleur principal du tableau de bord formateur
 * Gère la navigation par onglets et l'initialisation des modules
 */

// Vérification de l'authentification formateur
if (sessionStorage.getItem('teacher_authenticated') !== 'true') {
    window.location.href = (window.BASE || '') + '/src/html/teacher-login.html';
}

// Classe principale du tableau de bord
class TeacherDashboard {
    constructor() {
        this.auth = new DataStorage();
        this.chapters = [];
        this.students = [];
        this.modules = {};
        this.currentTab = 'chapters';
        
        this.init();
    }

    async init() {    
        // Afficher le nom du formateur (attendu : sur un serveur XEdu, il vide le cache d'un autre formateur avant que
        // cette page ne le lise)
        await this.displayTeacherName();

        // Indicateur de connexion au storage
        this.updateStorageIndicator();

        // Toujours configurer la déconnexion
        this.setupLogout();

        // Configurer le changement de mot de passe
        this.setupPasswordChange();

        // Lien vers l'outil de validation Atelier AR
        this.setupSuiviAtelier();

        // ── Aucun parcours sélectionné → scanner les orphelins ──
        if (!window.currentParcoursSlug) {
            // ✅ Ne remplacer QUE le contenu #chapters-content, pas #tab-chapters (qui contient danger-zone)
            const contentDiv = document.getElementById('chapters-content');
            if (contentDiv) {
                contentDiv.innerHTML = `
                    <div style="display:flex; align-items:center; justify-content:center; min-height:200px;
                                color:#888; font-size:1.1rem; text-align:center; padding:2rem;">
                        <p>👆 Sélectionnez un parcours ci-dessus pour afficher son contenu.</p>
                    </div>`;
            }
            // Masquer le bouton "Réinitialiser tout"
            const resetBtn = document.getElementById('reset-all-progress-btn');
            if (resetBtn) resetBtn.style.display = 'none';

            // ── Faire briller la liste de choix parcours à chaque clic ──
            const parcoursSelect = document.getElementById('parcours-select');
            const glowParcoursSelect = () => {
                if (parcoursSelect) {
                    parcoursSelect.classList.remove('parcours-glow');
                    // Forcer le reflow pour relancer l'animation
                    void parcoursSelect.offsetWidth;
                    parcoursSelect.classList.add('parcours-glow');
                    // Nettoyer après la fin de l'animation (0.6s × 3 = 1.8s)
                    setTimeout(() => {
                        parcoursSelect.classList.remove('parcours-glow');
                    }, 1900);
                }
            };
            document.querySelectorAll('.tab-btn').forEach(btn => {
                btn.addEventListener('click', glowParcoursSelect);
            });
            // Également sur le contenu principal pour couvrir les clics dans la zone vide
            if (contentDiv) {
                contentDiv.addEventListener('click', glowParcoursSelect);
            }

            // Scanner les parcours orphelins (attendre le résultat avant d'afficher)
            await this.scanOrphans();
            document.body.style.opacity = '1';
            return;
        }

        // L'ouverture est une phase de chargement (voir « LECTURES PARTAGÉES ») : les chapitres,
        // puis les modules, dont plusieurs chargent leurs données dès leur construction (le
        // compteur « Rendus à corriger », le suivi, les statistiques, les utilisateurs).
        this._phasesDeChargement = (this._phasesDeChargement || 0) + 1;
        setTimeout(() => { this._phasesDeChargement--; }, TeacherDashboard.VALIDITE_LECTURE_GROUPEE_MS);

        // Charger les chapitres
        await this.loadChapters();

        // Initialiser les modules
        this.initModules();
        
        // Configurer la navigation par onglets
        this.setupTabs();
        
        // Configurer les événements globaux
        this.setupEventListeners();
        
        // ✅ Restaurer l'onglet sauvegardé ou utiliser 'chapters' par défaut
        const savedTab = sessionStorage.getItem('teacher_active_tab');
        const defaultTab = (savedTab && ['chapters', 'users', 'submissions', 'students', 'stats'].includes(savedTab)) 
            ? savedTab 
            : 'chapters';
        
        await this.switchTab(defaultTab);

        // Un parcours est sélectionné → afficher la liste des étudiants
        const orphanSection = document.getElementById('orphan-section');
        if (orphanSection) orphanSection.style.display = 'none';

        // Le tableau de bord s'affiche TOUT DE SUITE (19/11/2026) : la liste « Réinitialiser les
        // progressions » de la zone de danger se remplit ensuite, en arrière-plan — elle montre
        // déjà « Scan des progressions en cours… ». Avant, la page attendait la fin du scan.
        document.body.style.opacity = '1';
        this.scanResetStudents().catch(e => console.warn('[TeacherDashboard] scan des progressions :', e && e.message));
    }

    /**
     * Met à jour l'indicateur de connexion au storage
     * Affiche le provider actif (Supabase / SQLite / Electron)
     * et une pastille verte (connecté) ou rouge (hors-ligne).
     */
    async updateStorageIndicator() {
        const dot    = document.getElementById('storage-status-dot');
        const nameEl = document.getElementById('storage-provider-name');
        const textEl = document.getElementById('storage-status-text');
        if (!dot || !nameEl || !textEl) return;

        await storage.init();

        const provider = window._storageProvider;
        let providerName = 'Inconnu';
        let isFallback   = false;

        const BACKEND_LABELS = {
            supabase: 'Supabase',
            appwrite: 'Appwrite',
            xedu:     'Serveur XEdu',
            sqlite:   'SQLite',
            electron: 'Electron (local)',
        };

        if (provider) {
            if (window._storageBackend && BACKEND_LABELS[window._storageBackend]) {
                // Backend réel exposé par storage.js — reflète fidèlement le choix fait dans XSpro.
                providerName = BACKEND_LABELS[window._storageBackend];
                if (window.IS_ELECTRON && window._storageBackend !== 'electron') {
                    providerName += ' (via Electron)';
                }
            } else if (window.IS_ELECTRON) {
                // Objet IPC anonyme (pas de nodeIntegration) et backend inconnu — on sait qu'on est Electron
                providerName = 'Electron (IPC)';
            } else {
                isFallback   = true;
                providerName = await this._readConfiguredProvider();
            }
        } else {
            isFallback   = true;
            providerName = await this._readConfiguredProvider();
        }

        nameEl.textContent = providerName;

        try {
            const timeout = new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 5000));
            // Une lecture d'une clé absente suffit à prouver la connexion (19/11/2026). Avant :
            // keys(), soit TOUTES les clés de la base, page après page, à chaque ouverture.
            await Promise.race([window._storageProvider.get('__ping__'), timeout]);
            dot.style.background  = '#2ecc71';
            textEl.textContent    = 'Connecté';
            textEl.style.color    = '#27ae60';
        } catch (err) {
            dot.style.background  = '#e74c3c';
            textEl.textContent    = isFallback ? 'Hors-ligne (fallback)' : 'Hors-ligne';
            textEl.style.color    = '#e74c3c';
        }
    }
    
    async _readConfiguredProvider() {
        try {
            const configFile = window.IS_GITHUB_PAGES ? 'config.supabase.json' : 'config.json';
            const resp = await fetch((window.BASE || '') + '/storage/' + configFile);
            if (resp.ok) {
                const config = await resp.json();
                if (config.storage === 'supabase')  return 'Supabase';
                if (config.storage === 'appwrite')  return 'Appwrite';
                if (config.storage === 'sqlite')    return 'SQLite';
                if (config.storage === 'electron')  return 'Electron (local)';
                return config.storage || 'localStorage';
            }
            return 'localStorage';
        } catch {
            return 'localStorage';
        }
    }


    async displayTeacherName() {
        // Serveur XEdu : le formateur est celui de la session du serveur (son cookie fait foi). Un autre formateur a pu
        // se connecter dans ce navigateur depuis que l'onglet a posé teacher_name (poste partagé) : on reprend son nom ;
        // plus de session du tout, retour à la connexion. Les données, elles, suivent toujours le cookie.
        try { await storage.init(); } catch (_) { /* repli : le nom de l'onglet */ }
        const p = window._storageProvider;
        if (window._storageBackend === 'xedu' && p && typeof p.authMoi === 'function') {
            let moi = null;
            try { moi = await p.authMoi(); } catch (_) { moi = null; }
            if (moi && (!moi.connecte || moi.statut !== 'approuve')) {
                sessionStorage.removeItem('teacher_authenticated');
                window.location.replace((window.BASE || '') + '/src/html/teacher-login.html');
                return;
            }
            if (moi && moi.login) {
                sessionStorage.setItem('teacher_name', moi.login);
                storage.retenirProprietaireCache('xedu:' + (moi.idGithub || moi.login));
            }
        }
        const display = document.getElementById('teacher-name-display');
        if (display) {
            const teacherName = sessionStorage.getItem('teacher_name');
            const role = sessionStorage.getItem('teacher_role') || 'formateur';
            const roleLabel = role === 'admin' ? 'Super Admin' : 'Formateur';
            const name = teacherName || (role === 'admin' ? 'Admin' : 'Formateur');
            display.innerHTML = `Connecté en tant que : <strong>${name}</strong> <span style="font-size:0.8rem; color:#888;">(${roleLabel})</span>`;
        }
    }

    async loadChapters() {
        const slug = window.currentParcoursSlug;
        const data = await staticJson.get('/parcours/cours.json');
        if (!data || !Array.isArray(data.parcours)) {
            console.error(`❌ Erreur de chargement chapitres pour le parcours "${slug}"`);
            this.chapters = [];
            return;
        }
        const parcours = data.parcours.find(p => p.slug === slug);
        this.chapters = parcours ? parcours.chapitres : [];

        // ✅ Fusionner les overrides live (mode, verrou, date limite) stockés dans chapter_config —
        // sans ça, les onglets Suivi apprenants/Statistiques/Rendus à corriger n'affichent que la
        // config statique de cours.json et ne voient jamais les changements faits dans Gestion des
        // chapitres (même fusion que côté élève, voir index.js).
        if (slug && this.chapters.length > 0) {
            const configKey = `${slug}:config:chapter_config`;
            const storageConfig = await this._lirePartagee(configKey) || {};
            this.chapters.forEach(chapter => {
                if (storageConfig[chapter.id]) {
                    Object.assign(chapter, storageConfig[chapter.id]);
                }
            });
        }
    }
    
    initModules() {
        if (typeof TeacherChapters !== 'undefined') {
            this.modules.chapters = new TeacherChapters(this);
        }
        if (typeof TeacherUsers !== 'undefined') {
            this.modules.users = new TeacherUsers(this);
        }
        if (typeof TeacherSubmissions !== 'undefined') {
            this.modules.submissions = new TeacherSubmissions(this);
        }
        if (typeof TeacherStudents !== 'undefined') {
            this.modules.students = new TeacherStudents(this);
        }
        if (typeof TeacherStats !== 'undefined') {
            this.modules.stats = new TeacherStats(this);
        }
    }

    setupTabs() {
        const tabButtons = document.querySelectorAll('.tab-btn');
        tabButtons.forEach(btn => {
            btn.addEventListener('click', async () => {
                const tabId = btn.dataset.tab;
                await this.switchTab(tabId);
            });
        });
    }

    async switchTab(tabId) {
        // Sauvegarder l'onglet actif dans sessionStorage
        sessionStorage.setItem('teacher_active_tab', tabId);
        
        document.querySelectorAll('.tab-btn').forEach(btn => btn.classList.remove('active'));
        document.querySelectorAll('.tab-panel').forEach(panel => panel.classList.remove('active'));
        
        const activeBtn = document.querySelector(`.tab-btn[data-tab="${tabId}"]`);
        const activePanel = document.getElementById(`tab-${tabId}`);
        
        if (activeBtn) activeBtn.classList.add('active');
        if (activePanel) activePanel.classList.add('active');
        
        this.currentTab = tabId;

        // Recharger la config des chapitres (mode/verrou/date limite) à chaque changement
        // d'onglet, pour que les autres vues reflètent toujours les derniers réglages faits
        // dans Gestion des chapitres, sans avoir à recharger la page.
        await this.loadChapters();

        if (this.modules[tabId] && typeof this.modules[tabId].refresh === 'function') {
            // Pendant le chargement de l'onglet, les progressions se lisent d'un coup
            // (getStudentProgress) ; les gestes qui suivent relisent, eux, chaque élève à jour.
            this._phasesDeChargement = (this._phasesDeChargement || 0) + 1;
            try {
                await this.modules[tabId].refresh();
            } finally {
                this._phasesDeChargement--;
            }
        }
    }

    /*
     * LECTURE GROUPÉE DES PROGRESSIONS (19/11/2026). Mesuré dans XPro : chaque élève lu par sa
     * propre requête, et plusieurs fois — à l'ouverture, chaque module (compteur « Rendus à
     * corriger », suivi, statistiques, utilisateurs), puis l'onglet, puis la liste
     * « Réinitialiser » : 316 requêtes et 20 s pour un changement de parcours.
     *
     * Les progressions du parcours sont maintenant lues en quelques pages (storage.lister), à la
     * première demande d'une PHASE DE CHARGEMENT (ouverture, onglet, liste « Réinitialiser »). Ce
     * qui demande une progression dans les VALIDITE_LECTURE_GROUPEE_MS qui suivent reprend la
     * même lecture. Hors de là — un geste du formateur, une correction — l'élève est relu seul.
     * Une progression que cette page vient d'écrire ou n'a pas encore envoyée est toujours relue
     * par storage.get, qui rend la copie locale. Une base qui ne sait pas lister (base locale,
     * XPro antérieur) rend null : on lit alors élève par élève, comme avant.
     */
    static get VALIDITE_LECTURE_GROUPEE_MS() { return 15000; }

    /*
     * LECTURES PARTAGÉES (19/11/2026). Mesuré dans un navigateur, sur P999 (3 élèves) : 4,8 s
     * avant l'affichage, faites de petites lectures en série — les réglages des chapitres relus
     * une fois PAR CHAPITRE (Gestion des chapitres, Statistiques) et à chaque onglet, la liste
     * des élèves relue par chaque module. Pendant une phase de chargement, une même clé n'est
     * lue qu'une fois et la lecture est partagée (VALIDITE_LECTURE_GROUPEE_MS au plus). Hors
     * phase — avant d'écrire, après un geste — la lecture est neuve, et rafraîchit la mémoire.
     * Une clé que cette page vient d'écrire est relue par storage.get (sa copie locale).
     */
    async _lirePartagee(key) {
        const memoire = this._lecturesPartagees || (this._lecturesPartagees = new Map());
        const connue = memoire.get(key);
        const locale = typeof storage.aUneCopieLocaleRecente === 'function' && storage.aUneCopieLocaleRecente(key);
        const reprendre = connue && !locale && (this._phasesDeChargement || 0) > 0
            && Date.now() - connue.debut < TeacherDashboard.VALIDITE_LECTURE_GROUPEE_MS;
        let lecture;
        if (reprendre) {
            lecture = connue.lecture;
        } else {
            lecture = storage.get(key);
            memoire.set(key, { lecture, debut: Date.now() });
        }
        return TeacherDashboard._copie(await lecture);
    }

    _lectureGroupeeValide() {
        const l = this._derniereLectureGroupee;
        return !!(l && l.slug === window.currentParcoursSlug
            && Date.now() - l.debut < TeacherDashboard.VALIDITE_LECTURE_GROUPEE_MS);
    }

    _lireProgressionsGroupees() {
        const slug = window.currentParcoursSlug;
        if (!slug || typeof storage.lister !== 'function') return Promise.resolve(null);
        const lecture = storage.lister(slug + ':', { suffixe: '_progress' })
            .then(lues => {
                if (!lues) return null;
                const parEleve = new Map();
                for (const [key, value] of lues) {
                    if (!key.includes(':student_') || key.includes(':_guest:')) continue;
                    parEleve.set(key, value);
                }
                return parEleve;
            })
            .catch(() => null);
        this._derniereLectureGroupee = { slug, lecture, debut: Date.now() };
        return lecture;
    }

    static _copie(valeur) {
        if (valeur === null || valeur === undefined) return valeur;
        try { return structuredClone(valeur); } catch (e) { return JSON.parse(JSON.stringify(valeur)); }
    }
    
    setupSuiviAtelier() {
        const btn = document.getElementById('suivi-atelier-btn');
        if (!btn) return;

        // (window.BASE || '') résout déjà la racine du site quel que soit le contexte —
        // dev local, GitHub Pages, ou copie intégrée dans l'iframe Electron de XSpro
        // (config.js calcule BASE à partir de CETTE page, qu'elle soit ou non dans une
        // iframe). Même schéma que Simulation.url() pour la même raison.
        btn.addEventListener('click', () => {
            window.open((window.BASE || '') + '/src/html/suiviAtelier.html', '_blank');
        });
    }

    setupPasswordChange() {
        const changeBtn = document.getElementById('change-password-btn');
        const modal = document.getElementById('change-password-modal');
        const newPwdInput = document.getElementById('new-password-input');
        const confirmPwdInput = document.getElementById('confirm-password-input');
        const saveBtn = document.getElementById('save-password-btn');
        const cancelBtn = document.getElementById('cancel-password-btn');

        if (!changeBtn || !modal) return;

        // Ouvrir la modale
        changeBtn.addEventListener('click', () => {
            newPwdInput.value = '';
            confirmPwdInput.value = '';
            modal.style.display = 'flex';
            newPwdInput.focus();
        });

        // Annuler
        const closeModal = () => {
            modal.style.display = 'none';
            newPwdInput.value = '';
            confirmPwdInput.value = '';
        };
        cancelBtn.addEventListener('click', closeModal);
        modal.addEventListener('click', (e) => {
            if (e.target === modal) closeModal();
        });

        // Sauvegarder
        saveBtn.addEventListener('click', async () => {
            const newPassword = newPwdInput.value.trim();
            const confirmPassword = confirmPwdInput.value.trim();

            if (!newPassword) {
                alert('Veuillez entrer un nouveau mot de passe.');
                newPwdInput.focus();
                return;
            }
            if (newPassword.length < 6) {
                alert('Le mot de passe doit contenir au moins 6 caractères.');
                newPwdInput.focus();
                return;
            }
            if (newPassword !== confirmPassword) {
                alert('Les mots de passe ne correspondent pas.');
                confirmPwdInput.value = '';
                confirmPwdInput.focus();
                return;
            }

            try {
                // Stocker le mot de passe de manière globale (indépendant du parcours),
                // sous forme d'empreinte : la valeur en clair ne quitte pas la page.
                await storage.set('teacher_password', await empreinteMotDePasse(newPassword));
                alert('✅ Mot de passe modifié avec succès !\n\nUtilisez ce nouveau mot de passe pour vos prochaines connexions.');
                closeModal();
            } catch (error) {
                console.error('❌ Erreur lors du changement de mot de passe:', error);
                alert('❌ Erreur lors de la sauvegarde du mot de passe.');
            }
        });

        // Permettre l'envoi avec Entrée
        const handleKeyDown = (e) => {
            if (e.key === 'Enter') {
                saveBtn.click();
            } else if (e.key === 'Escape') {
                closeModal();
            }
        };
        newPwdInput.addEventListener('keydown', handleKeyDown);
        confirmPwdInput.addEventListener('keydown', handleKeyDown);
    }

    setupLogout() {
        const logoutBtn = document.getElementById('logout-btn-header');
        if (logoutBtn) {
            logoutBtn.addEventListener('click', () => {
                sessionStorage.removeItem('teacher_authenticated');
                sessionStorage.removeItem('teacher_active_tab'); // ✅ Nettoyer
                window.location.href = (window.BASE || '') + '/src/html/teacher-login.html';
            });
        }
    }

    setupEventListeners() {
        const resetBtn = document.getElementById('reset-all-progress-btn');
        if (resetBtn) {
            resetBtn.addEventListener('click', async () => this.resetAllProgress());
        }
    }
    
    async scanOrphans() {
        const orphanSection = document.getElementById('orphan-section');
        const orphanList = document.getElementById('orphan-list');
        const purgeBtn = document.getElementById('purge-orphans-btn');
        const dangerZone = document.getElementById('danger-zone-container');
        const subtitle = document.getElementById('danger-zone-subtitle');
        if (!orphanSection || !orphanList || !purgeBtn) return;

        // Rendre la zone de danger visible (elle est masquée au départ pour éviter le flash)
        if (dangerZone) dangerZone.style.display = 'block';

        try {
            // Charger les slugs valides depuis cours.json
            const data = await staticJson.get('/parcours/cours.json');
            const validSlugs = (data && Array.isArray(data.parcours)) ? data.parcours.map(p => p.slug) : [];

            // Scanner toutes les clés du storage
            const allKeys = await storage.keys();

            // Extraire tous les slugs utilisés dans les clés (format: slug:...)
            const usedSlugs = new Set();
            allKeys.forEach(key => {
                const parts = key.split(':');
                if (parts.length >= 2 && parts[0]) {
                    usedSlugs.add(parts[0]);
                }
            });

            // Filtrer : slugs orphelins = utilisés mais pas dans la liste valide
            const orphanSlugs = Array.from(usedSlugs).filter(slug =>
                !validSlugs.includes(slug) && slug !== '_static' && slug !== '_sync_queue'
            );

            // Appliquer le style de fond sur la zone de danger
            if (dangerZone) {
                if (orphanSlugs.length === 0) {
                    dangerZone.style.background = '#eafaf1';
                    dangerZone.style.borderLeftColor = '#27ae60';
                    dangerZone.style.padding = '1rem';
                } else {
                    dangerZone.style.background = '#fdedec';
                    dangerZone.style.borderLeftColor = '#e74c3c';
                    dangerZone.style.padding = '1rem';
                }
            }
            if (subtitle) {
                subtitle.textContent = 'Aucun parcours sélectionné. Scannez les données orphelines ci-dessous.';
            }

            if (orphanSlugs.length === 0) {
                orphanSection.style.display = 'block';
                orphanList.innerHTML = '<p style="color:#27ae60; font-weight:600;">✅ Aucun parcours orphelin détecté. Toutes les données sont propres.</p>';
                purgeBtn.style.display = 'none';
                return;
            }

            // Pour chaque orphelin, compter les clés et utilisateurs
            const orphanData = [];
            for (const slug of orphanSlugs) {
                const keys = allKeys.filter(k => k.startsWith(slug + ':'));
                const userTokens = new Set();
                keys.forEach(k => {
                    const parts = k.split(':');
                    if (parts.length >= 2 && parts[1] !== 'teacher' && parts[1] !== 'config') {
                        userTokens.add(parts[1]);
                    }
                });
                orphanData.push({ slug, keyCount: keys.length, userCount: userTokens.size });
            }

            // Afficher
            orphanSection.style.display = 'block';
            orphanList.innerHTML = `
                <p style="color:#e74c3c; font-weight:600;">⚠️ ${orphanData.length} parcours orphelin(s) trouvé(s)</p>
                ${orphanData.map(o => `
                    <label style="display:block; background:#fef9e7; padding:0.75rem 1rem; border-radius:6px; margin:0.5rem 0; cursor:pointer;">
                        <input type="checkbox" class="orphan-checkbox" data-slug="${o.slug}">
                        <strong>${o.slug}</strong> — ${o.keyCount} clé(s) de données, ${o.userCount} utilisateur(s) concerné(s)
                    </label>
                `).join('')}
            `;
            purgeBtn.style.display = 'inline-block';

            // Remplacer l'ancien listener pour éviter les doublons
            const newPurgeBtn = purgeBtn.cloneNode(true);
            purgeBtn.parentNode.replaceChild(newPurgeBtn, purgeBtn);
            newPurgeBtn.addEventListener('click', () => this.purgeOrphans());

        } catch (error) {
            console.error('❌ Erreur scan orphelins:', error);
            orphanSection.style.display = 'block';
            orphanList.innerHTML = `<p style="color:#e74c3c;">❌ Erreur lors du scan : ${error.message}</p>`;
        }
    }

    async scanResetStudents({ reutiliser = true } = {}) {
        const slug = window.currentParcoursSlug;
        if (!slug) return;

        const dangerZone = document.getElementById('danger-zone-container');
        const subtitle = document.getElementById('danger-zone-subtitle');
        const resetSection = document.getElementById('reset-section');
        const resetList = document.getElementById('reset-students-list');
        const resetBtn = document.getElementById('reset-selected-btn');
        if (!dangerZone || !resetSection || !resetList || !resetBtn) return;

        // Rendre la zone visible IMMÉDIATEMENT (avant tout await)
        dangerZone.style.display = 'block';
        dangerZone.style.background = '';
        dangerZone.style.borderLeftColor = '';
        dangerZone.style.padding = '1rem';
        resetSection.style.display = 'block';
        resetList.innerHTML = '<p style="color:#888;">🔍 Scan des progressions en cours...</p>';

        try {
            // Charger les utilisateurs pour avoir nom + classe
            const usersKey = slug + ':teacher:users_list';
            const users = await this._lirePartagee(usersKey) || [];
            const userMap = {};
            users.forEach(u => { userMap[u.id] = u; });

            const prefix = slug + ':';

            // 🔍 LOG : compter les clés du cache localStorage avant d'interroger le provider
            let cacheKeysForSlug = [];
            for (let i = 0; i < localStorage.length; i++) {
                const k = localStorage.key(i);
                if (k && k.startsWith('_cache_') && k.includes(slug)) {
                    cacheKeysForSlug.push(k.replace('_cache_', ''));
                }
            }
            console.log(`[scanResetStudents] 🔍 Cache localStorage : ${cacheKeysForSlug.length} clé(s) pour "${slug}" :`, cacheKeysForSlug);

            // La lecture groupée de l'ouverture ou de l'onglet qui vient de se charger, sinon une
            // nouvelle ; jamais la précédente juste après une réinitialisation (elle porte les
            // progressions effacées).
            const groupees = await ((reutiliser && this._lectureGroupeeValide())
                ? this._derniereLectureGroupee.lecture
                : this._lireProgressionsGroupees());

            let progressKeys;
            if (groupees) {
                progressKeys = Array.from(groupees.keys());
            } else {
                const allKeys = await storage.keys();
                console.log(`[scanResetStudents] 🔍 storage.keys() retourne ${allKeys.length} clé(s) au total`);
                // Filtrer les clés de progression (exclure _guest)
                progressKeys = allKeys.filter(k =>
                    k.startsWith(prefix) && k.includes(':student_') && k.endsWith('_progress') && !k.includes(':_guest:')
                );
            }

            console.log(`[scanResetStudents] 🔍 progressKeys filtrées : ${progressKeys.length} clé(s) :`, progressKeys);

            if (progressKeys.length === 0) {
                console.log(`[scanResetStudents] ✅ Aucune progression trouvée → affichage "aucune"`);
                subtitle.textContent = 'Gestion des progressions du parcours — aucune progression enregistrée.';
                resetList.innerHTML = '<p style="color:#27ae60; font-weight:600;">✅ Aucune progression enregistrée pour ce parcours.</p>';
                resetBtn.style.display = 'none';
                return;
            }

            subtitle.textContent = 'Gestion des progressions du parcours — sélectionnez les étudiants à réinitialiser.';

            // Construire la liste des étudiants avec stats.
            //
            // Sans lecture groupée (base locale, XPro antérieur) : LECTURES_SIMULTANEES à la fois
            // (19/11/2026 ; avant, l'une après l'autre : 222 lectures en 62 s), en reprenant ce que
            // l'onglet « Suivi apprenants » a déjà chargé — sauf juste après une réinitialisation.
            let progressions = groupees;
            if (!progressions) {
                const dejaLues = reutiliser && this.modules && this.modules.students && this.modules.students.progressCache;
                progressions = new Map();
                const LECTURES_SIMULTANEES = 6;
                let suivante = 0;
                const lecteur = async () => {
                    while (suivante < progressKeys.length) {
                        const key = progressKeys[suivante++];
                        const token = key.split(':')[1];
                        const connue = dejaLues && dejaLues.get(token);
                        progressions.set(key, connue || await storage.get(key).catch(() => null));
                    }
                };
                await Promise.all(Array.from({ length: Math.min(LECTURES_SIMULTANEES, progressKeys.length) }, lecteur));
            }

            const students = [];
            for (const key of progressKeys) {
                const parts = key.split(':');
                const token = parts[1];
                const user = userMap[token] || { name: token, class: '—' };
                const progress = progressions.get(key) || null;
                let chapterCount = 0;
                let completedCount = 0;
                let status = 'Aucun';
                if (progress && progress.chapters) {
                    const chs = Object.values(progress.chapters);
                    chapterCount = chs.length;
                    completedCount = chs.filter(c => c.completed || c.submissionStatus === 'validated').length;
                    const latest = chs.find(c => c.submissionStatus && c.submissionStatus !== 'not_started');
                    if (latest) status = latest.submissionStatus;
                }
                students.push({ token, name: user.name, class: user.class, key, chapterCount, completedCount, status });
            }

            // Afficher
            resetList.innerHTML = `
                <p style="color:#e74c3c; font-weight:600;">⚠️ ${students.length} étudiant(s) avec progression</p>
                ${students.map(s => `
                    <label style="display:block; background:#fef9e7; padding:0.75rem 1rem; border-radius:6px; margin:0.5rem 0; cursor:pointer;">
                        <input type="checkbox" class="reset-student-checkbox" data-token="${s.token}" checked>
                        <strong>${s.name}</strong> <span style="font-size:0.85rem; color:#888;">(${s.class})</span>
                        <span style="display:block; font-size:0.8rem; color:#888; margin-top:0.25rem;">
                            ${s.chapterCount} chapitre(s) (${s.completedCount} complété(s)) — statut : ${s.status}
                        </span>
                    </label>
                `).join('')}
                <label style="display:block; margin-top:0.75rem; font-size:0.9rem; cursor:pointer;">
                    <input type="checkbox" id="select-all-students" checked> Tout sélectionner / désélectionner
                </label>
            `;
            resetBtn.style.display = 'inline-block';

            // Gérer le "tout sélectionner"
            const selectAll = document.getElementById('select-all-students');
            if (selectAll) {
                selectAll.addEventListener('change', () => {
                    document.querySelectorAll('.reset-student-checkbox').forEach(cb => cb.checked = selectAll.checked);
                });
            }

            // Remplacer l'ancien listener
            const newResetBtn = resetBtn.cloneNode(true);
            resetBtn.parentNode.replaceChild(newResetBtn, resetBtn);
            newResetBtn.addEventListener('click', () => this.resetSelectedProgress());

        } catch (error) {
            console.error('❌ Erreur scan étudiants:', error);
            resetList.innerHTML = `<p style="color:#e74c3c;">❌ Erreur lors du scan : ${error.message}</p>`;
        }
    }

    async purgeOrphans() {
        const checkboxes = document.querySelectorAll('.orphan-checkbox:checked');
        if (checkboxes.length === 0) {
            alert('Veuillez sélectionner au moins un parcours à purger.');
            return;
        }

        const slugsToPurge = Array.from(checkboxes).map(cb => cb.dataset.slug);
        const msg = `⚠️ ATTENTION - Action Irréversible\n\n` +
            `Êtes-vous sûr de vouloir purger les données des ${slugsToPurge.length} parcours orphelins suivants ?\n\n` +
            slugsToPurge.map(s => `• ${s}`).join('\n') + `\n\n` +
            `Cela supprimera TOUTES les progressions, utilisateurs et configurations associés.`;

        if (!await confirm(msg)) return;
        if (!await confirm('⚠️ DEUXIÈME CONFIRMATION\n\nVoulez-vous VRAIMENT purger ces données ? Cette action est irréversible.')) return;

        try {
            const allKeys = await storage.keys();
            let totalDeleted = 0;

            for (const slug of slugsToPurge) {
                const prefix = slug + ':';
                const keysToDelete = allKeys.filter(k => k.startsWith(prefix));
                for (const key of keysToDelete) {
                    await storage.remove(key);
                    totalDeleted++;
                }
            }

            alert(`✅ Purge terminée !\n\n${totalDeleted} clé(s) supprimée(s) pour ${slugsToPurge.length} parcours orphelin(s).`);

            // Rescanner
            this.scanOrphans();

        } catch (error) {
            console.error('❌ Erreur purge:', error);
            alert('❌ Une erreur est survenue lors de la purge.');
        }
    }

    async resetSelectedProgress() {
        const checkboxes = document.querySelectorAll('.reset-student-checkbox:checked');
        if (checkboxes.length === 0) {
            alert('Veuillez sélectionner au moins un étudiant.');
            return;
        }

        const tokens = Array.from(checkboxes).map(cb => cb.dataset.token);
        const slug = window.currentParcoursSlug;
        if (!slug) return;

        // Charger les utilisateurs pour afficher nom + classe
        const usersKey = slug + ':teacher:users_list';
        const users = await storage.get(usersKey) || [];
        const userMap = {};
        users.forEach(u => { userMap[u.id] = u; });

        const studentLines = tokens.map(t => {
            const u = userMap[t];
            return u ? `• ${u.name} (${u.class})` : `• ${t}`;
        });

        const msg = `⚠️ ATTENTION - Action Irréversible\n\n` +
            `Êtes-vous sûr de vouloir réinitialiser la progression de ${tokens.length} étudiant(s) ?\n\n` +
            studentLines.join('\n') + `\n\n` +
            `Cela effacera toutes leurs réponses, scores et historiques de tentatives.`;

        if (!await confirm(msg)) return;
        if (!await confirm('⚠️ DEUXIÈME CONFIRMATION\n\nVoulez-vous VRAIMENT réinitialiser ces progressions ? Cette action est irréversible.')) return;

        try {
            const prefix = slug + ':';
            let totalDeleted = 0;

            for (const token of tokens) {
                // Supprimer la progression
                const progKey = `${prefix}${token}:student_${token}_progress`;
                await storage.remove(progKey);
                totalDeleted++;

                // Supprimer les tentatives associées
                const allKeys = await storage.keys();
                const attemptKeys = allKeys.filter(k =>
                    k.startsWith(prefix) && k.includes('question_attempts_') && k.includes(token)
                );
                for (const key of attemptKeys) {
                    await storage.remove(key);
                    totalDeleted++;
                }
            }

            console.log(`[resetSelectedProgress] ✅ ${totalDeleted} clé(s) supprimée(s) pour ${tokens.length} étudiant(s).`);
            console.log(`[resetSelectedProgress] Tokens réinitialisés :`, tokens);

            alert(`✅ Réinitialisation terminée !\n\n${totalDeleted} clé(s) supprimée(s) pour ${tokens.length} étudiant(s).`);

            // ── VIDER LE CACHE LOCALSTORAGE de TOUT ce qui touche aux progressions ──
            // storage.keys() combine backend + cache localStorage. Même si storage.remove()
            // a bien supprimé la donnée du backend SQLite, le cache localStorage peut encore
            // contenir des entrées périmées. On les vide donc complètement.
            console.log(`[resetSelectedProgress] 🔄 Vidage du cache localStorage pour "${slug}" et tokens...`);
            let cacheCleared = 0;
            for (let i = localStorage.length - 1; i >= 0; i--) {
                const k = localStorage.key(i);
                if (k && k.startsWith('_cache_')) {
                    const isForSlug = k.includes(slug);
                    const isForToken = tokens.some(t => k.includes(t));
                    if (isForSlug || isForToken) {
                        localStorage.removeItem(k);
                        cacheCleared++;
                    }
                }
            }
            console.log(`[resetSelectedProgress] ✅ Cache vidé : ${cacheCleared} entrée(s) localStorage supprimée(s)`);

            // ── DÉLAI pour laisser SQLite finaliser l'écriture (mode WAL) ──
            // SQLite en mode WAL peut avoir un léger délai avant que les données
            // supprimées soient visibles par une nouvelle requête. 300ms suffisent.
            console.log(`[resetSelectedProgress] ⏳ Pause 300ms pour laisser SQLite se stabiliser...`);
            await new Promise(r => setTimeout(r, 300));

            // Attendre le rescanner de la zone de danger
            console.log(`[resetSelectedProgress] 🔄 Début scanResetStudents()`);
            await this.scanResetStudents({ reutiliser: false });
            console.log(`[resetSelectedProgress] ✅ Fin scanResetStudents()`);

            // Rafraîchir tous les modules (y compris les onglets actuellement non visibles)
            // pour que la mise à jour soit visible immédiatement sans devoir changer d'onglet
            console.log(`[resetSelectedProgress] 🔄 Rafraîchissement de ${Object.keys(this.modules).length} module(s) :`, Object.keys(this.modules));
            const moduleNames = Object.keys(this.modules);
            const results = await Promise.all(moduleNames.map(async (name) => {
                const module = this.modules[name];
                if (typeof module.refresh === 'function') {
                    console.log(`[resetSelectedProgress]   ↳ ${name}.refresh() début`);
                    await module.refresh();
                    console.log(`[resetSelectedProgress]   ✅ ${name}.refresh() terminé`);
                    return { name, refreshed: true };
                } else {
                    console.log(`[resetSelectedProgress]   ⏭️ ${name} : pas de méthode refresh()`);
                    return { name, refreshed: false };
                }
            }));
            console.log(`[resetSelectedProgress] ✅ Tous les rafraîchissements terminés :`, results);

        } catch (error) {
            console.error('❌ Erreur réinitialisation:', error);
            alert('❌ Une erreur est survenue lors de la réinitialisation.');
        }
    }

    async resetAllProgress() {
        if (!await confirm(
            '⚠️ ATTENTION - Action Irréversible\n\n' +
            'Êtes-vous sûr de vouloir réinitialiser TOUTES les progressions de TOUS les apprenants ?\n\n' +
            'Cela effacera :\n' +
            '• Toutes les réponses aux questions\n' +
            '• Tous les scores et statistiques\n' +
            '• Tous les chapitres complétés\n' +
            '• Tout l\'historique des tentatives\n\n' +
            'Cette action ne peut pas être annulée.'
        )) return;
        
        if (!await confirm(
            '⚠️ DEUXIÈME CONFIRMATION\n\n' +
            'Voulez-vous VRAIMENT tout effacer ?\n' +
            'Cliquez sur OK pour confirmer la réinitialisation complète.'
        )) return;
        
        try {
            const slug = window.currentParcoursSlug;
            if (!slug) {
                alert('Aucun parcours sélectionné');
                return;
            }
            const prefix = `${slug}:`;
            
            const allKeys = await storage.keys();
            
            // ✅ Supprimer toutes les clés de progression des élèves (format: slug:studentId:student_..._progress)
            const progressKeys = allKeys.filter(key => 
                key.startsWith(prefix) && 
                key.includes(':student_') && 
                key.endsWith('_progress')
            );
            
            for (const key of progressKeys) {
                await storage.remove(key);
                console.log(`🗑️ Supprimé : ${key}`);
            }
            
            // ✅ (Optionnel) Supprimer également les anciennes clés sans slug (héritage)
            const legacyKeys = allKeys.filter(key => 
                key.startsWith('student_') && key.endsWith('_progress') && !key.includes(':')
            );
            for (const key of legacyKeys) {
                await storage.remove(key);
            }
            
            // ✅ Supprimer les tentatives (si elles existent sous forme de clés séparées)
            const attemptKeys = allKeys.filter(key => 
                key.startsWith(prefix) && key.includes('question_attempts_')
            );
            for (const key of attemptKeys) {
                await storage.remove(key);
            }
            
            // ✅ Supprimer les configurations spécifiques au parcours (optionnel)
            await storage.remove(prefix + 'chapter_config');
            await storage.remove(prefix + 'question_attempts');
            await storage.remove(prefix + 'userAnswers');
            await storage.remove(prefix + 'userProgress');
            await storage.remove(prefix + 'courseProgress');
            await storage.remove(prefix + 'course_progress');
            
            alert(
                `✅ Réinitialisation terminée !\n\n` +
                `${progressKeys.length} progressions apprenants ont été effacées.\n` +
                `${attemptKeys.length} historiques de tentatives ont été effacés.\n\n` +
                'Les apprenants peuvent maintenant recommencer les chapitres depuis le début.'
            );
            
            // Rafraîchir tous les modules
            Object.values(this.modules).forEach(module => {
                if (typeof module.refresh === 'function') {
                    module.refresh();
                }
            });
            
        } catch (error) {
            console.error('❌ Erreur réinitialisation:', error);
            alert('❌ Une erreur est survenue lors de la réinitialisation.');
        }
    }
    async getStudents() {
        const slug = window.currentParcoursSlug;
        if (!slug) {
            console.log('[teacherDashboard.getStudents] aucun slug de parcours courant');
            return [];
        }
        const usersKey = `${slug}:teacher:users_list`;
        const users = await this._lirePartagee(usersKey) || [];
        console.log('[teacherDashboard.getStudents] users_list chargée', {
            slug,
            key: usersKey,
            total: Array.isArray(users) ? users.length : -1,
            students: Array.isArray(users) ? users.filter(u => u.type === 'student').length : -1,
        });
        const eleves = users.filter(u => u.type === 'student');

        // 👁 L'apprenant de simulation est un apprenant ordinaire, mais il ne compte que
        // s'il a une progression : purgé, il disparaît de toutes les vues qui passent par
        // ici — liste, statistiques, rendus. Le voir signifie qu'une simulation est en
        // cours ou a été abandonnée en route, ce qui est une information, pas du bruit.
        // La règle vit maintenant dans Simulation.masquerSiVide, avec le reste du
        // mécanisme : elle était énoncée dans simulation.js et appliquée ici seulement,
        // si bien que les autres listes d'apprenants ne la connaissaient pas.
        return window.Simulation ? await Simulation.masquerSiVide(slug, eleves) : eleves;
    }

    async getStudentProgress(studentId) {
        const slug = window.currentParcoursSlug;
        if (!slug) {
            console.log('[teacherDashboard.getStudentProgress] aucun slug de parcours courant', { studentId });
            return {};
        }
        const key = `${slug}:${studentId}:student_${studentId}_progress`;
        let data;
        const localeRecente = typeof storage.aUneCopieLocaleRecente === 'function' && storage.aUneCopieLocaleRecente(key);
        if (!localeRecente && (this._phasesDeChargement || 0) > 0 && !this._lectureGroupeeValide()) {
            this._lireProgressionsGroupees();
        }
        const groupees = (!localeRecente && this._lectureGroupeeValide())
            ? await this._derniereLectureGroupee.lecture
            : null;
        // Lue d'un coup : une clé absente est un élève sans progression. Chaque module reçoit sa
        // propre copie, comme d'une lecture à part.
        if (groupees) data = TeacherDashboard._copie(groupees.get(key) || null);
        else data = await storage.get(key);
        console.log('[teacherDashboard.getStudentProgress] progression lue', {
            slug,
            studentId,
            key,
            hasData: !!data,
            chapterCount: data?.chapters ? Object.keys(data.chapters).length : 0,
        });
        // 📌 Chaque copie vit avec SA version du chapitre (lot 3, 04/12/2026) : on charge ici, une fois par
        // navigateur, celles qui ne sont pas la version publiée — toutes les vues du tableau de bord les lisent
        // ensuite sans attendre (questionsDuChapitre, core/versionsChapitres.js).
        if (data && window.VersionsChapitres && Array.isArray(this.chapters)) {
            await window.VersionsChapitres.precharger(window.VersionsChapitres.pairesDeLaProgression(this.chapters, data));
        }
        return data || {
            chapters: {},
            scores: {},
            totalCompleted: 0,
            questionAttempts: {}
        };
    }
    async getChapterConfig(chapterId) {
        const slug = window.currentParcoursSlug;
        if (!slug) return { locked: false, endDate: null, dateLimitEnabled: false, examMode: false };
        
        const configKey = `${slug}:config:chapter_config`;
        const config = await this._lirePartagee(configKey);
        if (!config) {
            return { locked: false, endDate: null, dateLimitEnabled: false, examMode: false };
        }
        return config[chapterId] || { locked: false, endDate: null, dateLimitEnabled: false, examMode: false };
    }

    async updateChapterConfig(chapterId, newConfig) {
        const slug = window.currentParcoursSlug;
        if (!slug) return;
        
        const configKey = `${slug}:config:chapter_config`;
        const currentConfig = await storage.get(configKey);
        let chapterConfig = currentConfig || {};
        chapterConfig[chapterId] = { ...chapterConfig[chapterId], ...newConfig };
        await storage.set(configKey, chapterConfig);
    }

    showStudentChapterView(studentId, chapterId) {
        if (this.modules.submissions && typeof this.modules.submissions.showStudentChapterView === 'function') {
            this.modules.submissions.showStudentChapterView(studentId, chapterId);
        }
    }

    /**
     * Symétrique de showStudentChapterView. Manquait : la page de chapitre appelle
     * window.parent.dashboard.closeStudentChapterView() quand l'apprenant prévisualisé
     * est introuvable, ce qui levait un TypeError et laissait la modale ouverte.
     */
    closeStudentChapterView() {
        if (this.modules.submissions && typeof this.modules.submissions.closeStudentChapterView === 'function') {
            this.modules.submissions.closeStudentChapterView();
        }
    }

    openCorrectionModal(studentId, chapterId) {
        if (this.modules.submissions && typeof this.modules.submissions.openCorrectionModal === 'function') {
            this.modules.submissions.openCorrectionModal(studentId, chapterId);
        }
    }

    async updateSubmissionStatus(studentId, chapterId, newStatus, { rendu = false } = {}) {
        try {
            const progress = await this.getStudentProgress(studentId);

            if (!progress.chapters[chapterId]) {
                // AVEC ses compteurs, toujours : l'entrée creuse d'avant (sans
                // `progressItemCount`) condamnait l'avancement du chapitre à 0 % — le
                // dénominateur manquait à chaque recalcul ensuite, et la carte affichait
                // « 📤 Rendu — 0 % » même une fois toutes les questions répondues.
                const chapterConfig = this.chapters.find(c => String(c.id) === String(chapterId));
                if (!chapterConfig) {
                    alert('❌ Chapitre introuvable dans ce parcours : statut non modifié.');
                    return false;
                }
                progress.chapters[chapterId] = ProgressManager.initChapter(chapterConfig);
                // Poser un statut n'est pas démarrer le chapitre : le mode et la date limite
                // restent à figer au premier accès de l'apprenant (ensureChapterInitialized).
                ProgressManager.degelerContexteChapitre(progress.chapters[chapterId]);
            }

            const chapter = progress.chapters[chapterId];

            // Mettre à jour le statut — par le setter, qui pose ET efface les dates
            // dont la dérivation se sert. Écrire l'étiquette seule ne tenait pas.
            if (ProgressManager.setSubmissionStatus(chapter, newStatus) === null) return;

            // RENDU FORCÉ EN EXAMEN (19/11/2026) : le formateur rend la copie à la place de
            // l'apprenant (connexion perdue…). C'est un rendu : les essais reviennent à 1, comme
            // quand l'apprenant rend lui-même (chapterSubmission → ramenerEssaisExamen). Sans
            // cela, chaque changement d'avis sur un QCM retirait des points. Le mode est celui
            // vécu par l'apprenant (figé au démarrage), sinon le réglage du chapitre.
            if (rendu) {
                const reglage = this.chapters.find(c => String(c.id) === String(chapterId)) || {};
                const mode = chapter.frozenAt != null
                    ? (chapter.frozenChapterMode || 'normal')
                    : (reglage.chapterMode || (reglage.examMode ? 'exam' : 'normal'));
                if (mode === 'exam' && typeof ProgressManager.ramenerEssaisExamen === 'function') {
                    ProgressManager.ramenerEssaisExamen(chapter);
                }
            }
            // ❌ NE PAS METTRE A JOUR updatedAt !
            // Cette date est réservée EXCLUSIVEMENT aux actions de l'apprenant lui-même.
            // Les actions formateur ne doivent pas modifier la date de dernière activité de l'apprenant.

            // Ajouter des métadonnées selon le statut
            // Les dates sont posées par setSubmissionStatus. Reste ce qui lui est étranger.
            if (newStatus === 'validated') {
                chapter.completed = true;
            }

            // Sauvegarder les modifications
            const slug = window.currentParcoursSlug;
            const key = slug ? `${slug}:${studentId}:student_${studentId}_progress` : `student_${studentId}_progress`;
            await storage.set(key, progress);
                        
            return true;
        } catch (error) {
            console.error('❌ Erreur lors de la mise à jour du statut:', error);
            alert('❌ Une erreur est survenue lors de la mise à jour du statut.');
            return false;
        }
    }
}

// Initialisation au chargement du DOM
document.addEventListener('DOMContentLoaded', () => {
    window.dashboard = new TeacherDashboard();
});