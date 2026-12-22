// ============================================================================
// sessionAgent.js — Le téléphone d'un évaluateur, relié à des salles XEdu (08/12/2026)
// ============================================================================
// Une salle XEdu est celle d'UN fichier XEdu : son formateur l'ouvre dans XEdu de bureau (le 📱 de « Copies à
// corriger ») et y invite des évaluateurs — lui compris — par un QR. Le QR mène à l'appli (appli.html#appairer=CODE) ;
// le téléphone devient un AGENT de ce serveur, avec un jeton gardé ici, et la salle s'ajoute à sa liste. Un même
// téléphone suit plusieurs salles, de formateurs différents, et plusieurs serveurs (une entrée par adresse d'API).
// Voir, dans XSpro, docs/etude-xedu-web-independant.md § 10 ter et xedu/README.md (« Salles XEdu et agents »).
//
// localStorage « xedu_agents_v1 » : { "<api>": { idAgent, jeton, nom, salles: [{ idSalle, nom, formateur, gestes,
//   slugs, ecritureDirecte }] } }. Le jeton ne quitte ce téléphone que vers son serveur.
//
// Une page de l'appli nomme sa salle dans l'adresse (?salle=<id>&serveur=<api>) ; activerDepuisAdresse() pose alors
// window.XEDU_AGENT, que lit storage/provider.xedu.js.
// ============================================================================

const SessionAgent = (function () {
    'use strict';

    const CLE = 'xedu_agents_v1';

    function lire() {
        try { const t = JSON.parse(localStorage.getItem(CLE) || '{}'); return t && typeof t === 'object' ? t : {}; } catch (_) { return {}; }
    }
    function ecrire(t) { try { localStorage.setItem(CLE, JSON.stringify(t)); } catch (_) { /* stockage refusé */ } }

    /** L'API du site qui sert cette page : …/xedu/src/html/appli.html → …/xedu/api/ */
    function apiDuSite() {
        const base = (window.BASE || '').replace(/\/$/, '');
        return new URL(base + '/api/', window.location.origin).href;
    }

    async function appel(api, methode, route, { corps, agent = null } = {}) {
        const headers = { 'Accept': 'application/json', 'X-Xedu': '1' };
        if (agent) headers['X-Relais-Auth'] = 'Agent ' + agent.idAgent + ':' + agent.jeton;
        if (corps !== undefined) headers['Content-Type'] = 'application/json';
        let r;
        try {
            r = await fetch(api + route, { method: methode, headers, credentials: 'omit', cache: 'no-store', body: corps === undefined ? undefined : JSON.stringify(corps) });
        } catch (_) {
            throw Object.assign(new Error('serveur XEdu injoignable'), { injoignable: true });
        }
        const j = await r.json().catch(() => null);
        if (!r.ok || !j || !j.ok) throw Object.assign(new Error((j && j.message) || ('HTTP ' + r.status)), { status: r.status, code: j && j.code });
        return j;
    }

    /** Relie ce téléphone par le code d'un QR. Rend l'entrée du serveur. */
    async function appairer(code, api = apiDuSite()) {
        const t = lire();
        const deja = t[api] || null;
        const r = await appel(api, 'POST', 'agents/appairer', { corps: { code: String(code || '').trim() }, agent: deja });
        t[api] = { idAgent: r.idAgent, jeton: r.jeton || (deja && deja.idAgent === r.idAgent ? deja.jeton : null), nom: r.nom, salles: r.salles || [] };
        if (!t[api].jeton) throw new Error('réponse du serveur sans jeton : scanner à nouveau le QR');
        ecrire(t);
        return t[api];
    }

    /** Relit les salles d'un serveur ; un téléphone retiré du serveur (401) l'oublie. */
    async function rafraichir(api) {
        const t = lire();
        const a = t[api];
        if (!a) return null;
        try {
            const r = await appel(api, 'GET', 'agents/moi', { agent: a });
            a.nom = r.nom;
            a.salles = r.salles || [];
            ecrire(t);
            return a;
        } catch (e) {
            if (e.status === 401) { delete t[api]; ecrire(t); return null; }
            throw e;
        }
    }

    async function rafraichirTout() {
        const erreurs = [];
        for (const api of Object.keys(lire())) {
            try { await rafraichir(api); } catch (e) { erreurs.push({ api, message: e.message }); }
        }
        return erreurs;
    }

    function oublier(api) { const t = lire(); delete t[api]; ecrire(t); }

    /** Toutes les salles suivies : [{ api, agent: { idAgent, nom }, salle }]. */
    function salles() {
        const t = lire();
        const r = [];
        Object.entries(t).forEach(([api, a]) => (a.salles || []).forEach((s) => r.push({ api, agent: { idAgent: a.idAgent, nom: a.nom }, salle: s })));
        return r;
    }

    /** Pose l'agent d'une salle pour cette page (window.XEDU_AGENT) ; null si ce téléphone ne la suit pas. */
    function activer(api, idSalle) {
        const a = lire()[api];
        const s = a && (a.salles || []).find((x) => x.idSalle === idSalle);
        if (!s) { window.XEDU_AGENT = null; return null; }
        window.XEDU_AGENT = { api, idAgent: a.idAgent, jeton: a.jeton, nom: a.nom, salle: s.idSalle, nomSalle: s.nom, formateur: s.formateur,
            gestes: s.gestes || [], slugs: s.slugs || [], ecritureDirecte: !!s.ecritureDirecte };
        return window.XEDU_AGENT;
    }

    function activerDepuisAdresse() {
        const p = new URLSearchParams(window.location.search);
        const salle = p.get('salle');
        if (!salle) return null;
        return activer(p.get('serveur') || apiDuSite(), salle);
    }

    /** L'adresse d'une page de l'appli pour une salle. */
    function adressePage(page, api, idSalle, plus = {}) {
        const q = new URLSearchParams(Object.assign({ salle: idSalle, serveur: api }, plus));
        return page + '?' + q.toString();
    }

    /** Une salle du même serveur qui suit ce parcours (le QR d'une copie d'un autre fichier). */
    function sallePourSlug(api, slug) {
        const a = lire()[api];
        return a ? (a.salles || []).find((s) => (s.slugs || []).includes(slug)) || null : null;
    }

    const aLeGeste = (agent, geste) => !!(agent && (agent.gestes || []).includes(geste));

    /**
     * Vrai sur le téléphone d'une salle : une salle suivie, ou l'appli installée (ouverte en plein écran). Une page de
     * l'appli ouverte là sans salle dans son adresse (l'appli installée avant le 08/12 démarrait sur suiviAtelier.html)
     * retourne à l'accueil des salles, JAMAIS à la connexion GitHub : au téléphone, tout passe par le QR de XEdu.
     */
    function telephoneDeSalle() {
        if (salles().length) return true;
        try { if (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) return true; } catch (_) { /* rien */ }
        return window.navigator.standalone === true;
    }

    return { apiDuSite, appairer, rafraichir, rafraichirTout, oublier, salles, activer, activerDepuisAdresse, adressePage, sallePourSlug, aLeGeste, telephoneDeSalle, appel, _lire: lire };
})();

window.SessionAgent = SessionAgent;
