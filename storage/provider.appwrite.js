// ============================================================================
// provider.appwrite.js — Client HTTP Appwrite (sans logique de cache)
// ============================================================================
// Ce fichier est un client HTTP pur vers l'API REST Appwrite (Databases).
// Il ne touche PAS à localStorage. Tout le cache est géré par storage.js.
//
// Interface attendue par storage.js :
//   async get(key)         → valeur parsée ou null
//   async set(key, value)  → upsert (lève une exception si indisponible)
//   async remove(key)      → suppression (lève une exception si indisponible)
//   async keys()           → tableau de strings (lève une exception si indisponible)
//
// Configuration :
//   config.endpoint    — ex: 'https://fra.cloud.appwrite.io/v1' (copié depuis
//                         Appwrite Console → Project Settings, région EU)
//   config.projectId   — ID du projet Appwrite
//   config.databaseId  — ID de la base Appwrite
//   config.collectionId — ID de la collection (défaut 'app_data')
//
// Modèle de données attendu dans la collection :
//   attribut "key"        (string, obligatoire)  — clé logique (ex: 'nsi-term:STU001:progress')
//   attribut "value"      (string, obligatoire)  — JSON.stringify(valeur)
//   attribut "updated_at" (string, optionnel)
// Permissions collection : read/create/update/delete pour le rôle "any",
// avec "Document Security" désactivé (les permissions de la collection
// s'appliquent à tous les documents — équivalent des policies RLS "USING (true)").
//
// L'ID de document Appwrite ne peut pas contenir ':' et doit rester court
// (36 caractères max, ne peut pas commencer par un caractère spécial). On
// dérive donc un ID déterministe à partir de la clé logique via un hash,
// et on conserve la clé d'origine dans l'attribut "key" pour keys().
// ============================================================================

function AppwriteProvider(config) {
    this._endpoint     = (config.endpoint || '').replace(/\/$/, '');
    this._project      = config.projectId;
    this._databaseId   = config.databaseId;
    this._collectionId = config.collectionId || 'app_data';
    this._timeout       = config.timeout || 10000; // 10s par défaut
    // Isolation multi-formateur (mode Web) : tant qu'aucune session n'est posée via
    // setSession(), ownerId/jwt restent null et ce provider se comporte EXACTEMENT
    // comme avant (mode personnel, une seule base) — non-régression garantie.
    this._ownerId = config.ownerId || null;
    this._jwt     = config.jwt || null;
}

/**
 * Attache une session formateur (posée après connexion GitHub, Phase 2) à ce
 * provider déjà instancié.
 * @param {string|null} jwt     — JWT de session Appwrite (`account.createJWT()`)
 * @param {string|null} ownerId — user.$id Appwrite, utilisé pour étiqueter/adresser les documents
 */
AppwriteProvider.prototype.setSession = function (jwt, ownerId) {
    this._jwt     = jwt || null;
    this._ownerId = ownerId || null;
};

/**
 * Hash déterministe (FNV-1a, 32 bits) → ID de document valide pour Appwrite.
 * Toujours préfixé par une lettre pour respecter la contrainte "ne peut pas
 * commencer par un caractère spécial".
 *
 * En mode Web (ownerId posé), l'ID intègre l'owner : sans ça, deux formateurs
 * choisissant la même `key` logique (ex. deux parcours nommés "cours.json")
 * produiraient le même ID de document et s'écraseraient mutuellement — Appwrite
 * n'a pas ici de clé composite (owner_id, key) comme la contrainte SQL de
 * Supabase, l'unicité doit donc être fabriquée dans l'ID lui-même.
 *
 * Une image des questions (`image:<empreinte>`, 32 caractères hexadécimaux, 04/12/2026) prend son
 * ID dans son empreinte : des milliers de clés de plus rendraient probable une collision des
 * 32 bits du FNV, qui écraserait un autre document sans rien dire. Hors mode Web seulement.
 * Même règle dans _appwriteDocId (XPro : ipcCoursInteractifs.js, formulaireGestionServeurBase_ipc.js).
 */
AppwriteProvider.prototype._docId = function (key) {
    const image = !this._ownerId && /^image:[0-9a-f]{32}$/.test(key);
    if (image) return 'i' + key.slice(6);
    // Une version de chapitre (lot 3, 04/12/2026) : son empreinte aussi, préfixée c.
    if (!this._ownerId && /^chapitre:[0-9a-f]{32}$/.test(key)) return 'c' + key.slice(9);
    const seed = this._ownerId ? (this._ownerId + '::' + key) : key;
    let hash = 0x811c9dc5;
    for (let i = 0; i < seed.length; i++) {
        hash ^= seed.charCodeAt(i);
        hash = Math.imul(hash, 0x01000193);
    }
    return 'k' + (hash >>> 0).toString(16);
};

/**
 * Requête à l'API REST Appwrite.
 * Lève une Error en cas d'échec HTTP (hors 404) ou réseau.
 * Protégée contre les erreurs DNS, timeout et refus de connexion.
 */
AppwriteProvider.prototype._fetch = async function (method, path, body) {
    const url = this._endpoint + path;
    const headers = {
        'X-Appwrite-Project': this._project,
        'Content-Type':       'application/json',
        'Accept':             'application/json'
    };
    // JWT de session (posé après connexion GitHub, Phase 2) : permet aux règles de
    // permission par document (Role.user(ownerId), Phase 3) de reconnaître
    // l'utilisateur courant. Sans JWT (mode personnel, ou avant connexion), la
    // clé de projet seule suffit, comme avant.
    if (this._jwt) headers['X-Appwrite-JWT'] = this._jwt;

    const controller = new AbortController();
    const timeoutId  = setTimeout(() => controller.abort(), this._timeout);

    // no-store : une réponse de l'API ne doit jamais venir du cache HTTP (même règle que
    // provider.supabase.js et provider.sqlite.js) — serveur d'abord, toujours.
    const options = { method, headers, signal: controller.signal, cache: 'no-store' };
    if (body !== undefined && body !== null) options.body = JSON.stringify(body);

    let response;
    try {
        response = await fetch(url, options);
    } catch (e) {
        clearTimeout(timeoutId);
        if (e.name === 'AbortError') {
            throw new Error('Appwrite ne répond pas (délai dépassé)');
        }
        if (e.message && e.message.includes('Failed to fetch')) {
            throw new Error('Appwrite injoignable');
        }
        throw new Error('Appwrite injoignable (' + e.message + ')');
    }
    clearTimeout(timeoutId);

    if (response.status === 404) {
        const err = new Error('Appwrite HTTP 404');
        err.status = 404;
        throw err;
    }

    if (!response.ok) {
        let msg = 'Appwrite HTTP ' + response.status;
        try { msg += ': ' + JSON.stringify(await response.json()); } catch { msg += ' (' + response.statusText + ')'; }
        const err = new Error(msg);
        err.status = response.status;
        throw err;
    }

    const text = await response.text();
    return text ? JSON.parse(text) : null;
};

AppwriteProvider.prototype._rowsPath = function (suffix) {
    return '/tablesdb/' + this._databaseId + '/tables/' + this._collectionId + '/rows' + (suffix || '');
};

/**
 * Récupère une valeur par sa clé.
 * Retourne null si la clé n'existe pas.
 * Lève une exception si le réseau est indisponible.
 */
AppwriteProvider.prototype.get = async function (key) {
    try {
        const doc = await this._fetch('GET', this._rowsPath('/' + this._docId(key)));
        return (doc && doc.value !== undefined) ? JSON.parse(doc.value) : null;
    } catch (e) {
        if (e.status === 404) return null;
        throw e;
    }
};

/**
 * Crée ou met à jour une entrée (upsert).
 * Stratégie : PATCH sur l'ID déterministe ; si absent (404), POST en création.
 * Lève une exception si le réseau est indisponible.
 */
AppwriteProvider.prototype.set = async function (key, value) {
    const docId = this._docId(key);
    const data = { key, value: JSON.stringify(value), updated_at: new Date().toISOString() };
    if (this._ownerId) data.owner_id = this._ownerId;

    try {
        await this._fetch('PATCH', this._rowsPath('/' + docId), { data });
    } catch (e) {
        if (e.status !== 404) throw e;
        // Permissions par document (nécessite "Document Security" activé sur la
        // collection, Phase 3) : seul ce formateur peut relire/modifier/supprimer
        // ce document — l'équivalent Appwrite de la policy RLS Supabase.
        // En mode personnel (pas de ownerId), pas de permissions posées : la
        // permission de collection existante ("any") continue de s'appliquer,
        // comportement inchangé.
        const body = { rowId: docId, data };
        if (this._ownerId) {
            body.permissions = [
                'read("user:' + this._ownerId + '")',
                'update("user:' + this._ownerId + '")',
                'delete("user:' + this._ownerId + '")'
            ];
        }
        await this._fetch('POST', this._rowsPath(), body);
    }
};

/**
 * Supprime une entrée par sa clé.
 * Lève une exception si le réseau est indisponible (une clé déjà absente
 * n'est pas considérée comme une erreur).
 */
AppwriteProvider.prototype.remove = async function (key) {
    try {
        await this._fetch('DELETE', this._rowsPath('/' + this._docId(key)));
    } catch (e) {
        if (e.status !== 404) throw e;
    }
};

/**
 * Retourne toutes les clés présentes dans la collection (celles du formateur
 * connecté seulement, si une session est posée — sans quoi deux formateurs
 * verraient les clés l'un de l'autre malgré des documents déjà bien isolés).
 * Pagine automatiquement au-delà de la limite de page Appwrite (100).
 * Lève une exception si le réseau est indisponible.
 */
AppwriteProvider.prototype.keys = async function () {
    const pageSize = 100;
    const result = [];
    let cursor = null;

    while (true) {
        const queries = [
            JSON.stringify({ method: 'limit', values: [pageSize] }),
            JSON.stringify({ method: 'select', values: ['key'] })
        ];
        // L'attribut a son propre champ : le glisser dans `values` vaut un 400
        // (« Attribute not found in schema »). La faute dormait ici sans se voir,
        // ce filtre ne s'appliquant qu'en multi-formateur, ou _ownerId est pose —
        // jamais en mode personnel. Constatee en la recopiant dans la fonction
        // serveur, ou elle s'executait, elle, a chaque connexion.
        //
        // Ce filtre ne s'executera de toute facon pas ici : le multi-formateur
        // n'existe QUE dans la configuration Web, ou les bases Appwrite et
        // Supabase individuelles sont desactivees. Une base Appwrite propre est
        // donc toujours mono-formateur, `owner_id` y reste null, et la colonne
        // n'est d'ailleurs pas creee (« Verifier et preparer » n'en cree que
        // trois : key, value, updated_at). Le format est corrige pour qu'il soit
        // juste le jour ou ce chemin servira, pas parce qu'il manque quelque
        // chose aujourd'hui.
        if (this._ownerId) {
            queries.push(JSON.stringify({ method: 'equal', attribute: 'owner_id', values: [this._ownerId] }));
        }
        if (cursor) queries.push(JSON.stringify({ method: 'cursorAfter', values: [cursor] }));

        const qs = queries.map(q => 'queries[]=' + encodeURIComponent(q)).join('&');
        const data = await this._fetch('GET', this._rowsPath('?' + qs));
        const docs = (data && Array.isArray(data.rows)) ? data.rows : [];

        for (const doc of docs) result.push(doc.key);

        if (docs.length < pageSize) break;
        cursor = docs[docs.length - 1].$id;
    }

    return result;
};

/**
 * Les lignes dont la clé commence par `prefixe` (et finit par `suffixe`, s'il est donné), avec
 * leur valeur : [{ key, value }], par pages de 10 — une progression pèse jusqu'à 600 Ko, images
 * des réponses comprises, et _fetch coupe une requête au bout de 10 s en tout (19/11/2026). Le tableau de bord formateur y lit d'un coup les progressions d'un
 * parcours au lieu d'une requête par élève (voir storage.lister). Même requête que le miroir
 * des copies de XPro (src/assist/coursMiroir.js). Lève une exception si le réseau est
 * indisponible ; une table introuvable aussi, jamais une liste vide.
 *
 * `{ valeurs: false }` (20/11/2026) : les seules dates, [{ key, jeton }] — le jeton est la date
 * que la base pose elle-même ($updatedAt), qui change à chaque écriture. Quelques centaines
 * d'octets : de quoi savoir si cours.json (6,8 Mo) a changé sans le télécharger (staticJson).
 */
AppwriteProvider.prototype.lister = async function (prefixe, { suffixe = null, valeurs = true } = {}) {
    const pageSize = valeurs ? 10 : 100;
    const result = [];
    let cursor = null;

    while (true) {
        const queries = [
            JSON.stringify({ method: 'startsWith', attribute: 'key', values: [prefixe] }),
            JSON.stringify({ method: 'limit', values: [pageSize] })
        ];
        if (suffixe) queries.push(JSON.stringify({ method: 'endsWith', attribute: 'key', values: [suffixe] }));
        if (!valeurs) queries.push(JSON.stringify({ method: 'select', values: ['key', 'updated_at'] }));
        if (this._ownerId) {
            queries.push(JSON.stringify({ method: 'equal', attribute: 'owner_id', values: [this._ownerId] }));
        }
        if (cursor) queries.push(JSON.stringify({ method: 'cursorAfter', values: [cursor] }));

        const qs = queries.map(q => 'queries[]=' + encodeURIComponent(q)).join('&');
        const data = await this._fetch('GET', this._rowsPath('?' + qs));
        const docs = (data && Array.isArray(data.rows)) ? data.rows : [];

        for (const doc of docs) {
            if (typeof doc.key !== 'string' || !doc.key.startsWith(prefixe)) continue;
            if (suffixe && !doc.key.endsWith(suffixe)) continue;
            if (!valeurs) {
                result.push({ key: doc.key, jeton: doc.$updatedAt || doc.updated_at || null });
                continue;
            }
            let value = null;
            try { value = (doc.value !== undefined && doc.value !== null) ? JSON.parse(doc.value) : null; }
            catch (e) { value = doc.value; }
            result.push({ key: doc.key, value });
        }

        if (docs.length < pageSize) break;
        cursor = docs[docs.length - 1].$id;
    }

    return result;
};

// Export global
window.AppwriteProvider = AppwriteProvider;
