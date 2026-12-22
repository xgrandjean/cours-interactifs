// ============================================================================
// RÉPONSE FORMATÉE — une réponse « texte long » écrite en Markdown / HTML (27/11/2026)
// ============================================================================
// L'apprenant écrit sa réponse comme une cellule de texte Capytale (Markdown, HTML permis) et
// bascule, par la coche « Aperçu formaté », entre le texte qu'il tape et son rendu. La coche
// laissée mise est gardée avec la réponse (question.formatReponse = 'formate') : le formateur
// voit alors la réponse formatée, avec un repère qui rebascule au texte brut.
//
// RÈGLES (décisions de l'utilisateur, XSpro docs/etude-reponse-formatee.md) :
//   - `answer` reste TOUJOURS la source brute : l'IA, la longueur minimale, la retranscription de
//     la salle des copies et l'historique n'en savent rien ;
//   - le brut est le défaut partout : en NSI une balise est souvent la réponse elle-même ;
//   - la coche est offerte sur toutes les questions « texte long », Examen compris ;
//   - AUCUNE image (ni en ligne, ni data:) : traçage du lecteur, progressions trop lourdes ;
//   - les formules LaTeX $…$ (tableaux faits par une IA) sont rendues en texte : exposants,
//     indices, symboles (cf. FORMULES, 1/12/2026).
//
// SÉCURITÉ. Le HTML vient de l'apprenant : il est rendu par marked puis NETTOYÉ par une liste
// blanche (balises, attributs, adresses), sur un document inerte (DOMParser : rien ne s'y exécute,
// rien ne s'y charge). Chaque lecteur refait le rendu à partir de la source brute : on ne transmet
// jamais du HTML déjà rendu. XPro (fenêtres avec Node) passe en plus par sanitize-html, avec les
// mêmes listes (formulaireProgressionApprenant.js).
//
// Utilisable dans le navigateur (window.ReponseFormatee) et sous Node (module.exports), où les
// fonctions qui touchent au DOM demandent un DOMParser en option.
// ============================================================================
(function (racine, fabrique) {
    const module_ = fabrique(racine);
    if (typeof module === 'object' && module.exports) module.exports = module_;
    if (racine && typeof racine === 'object') racine.ReponseFormatee = module_;
}(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this), function (racine) {
    'use strict';

    const FORMATE = 'formate';

    // Gardées telles quelles (sans attribut, sauf ATTRIBUTS_PERMIS).
    const BALISES_PERMISES = [
        'p', 'br', 'hr', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
        'strong', 'b', 'em', 'i', 'u', 's', 'del', 'ins', 'mark', 'sub', 'sup', 'small',
        'code', 'pre', 'kbd', 'samp', 'var', 'blockquote', 'abbr', 'span', 'div',
        'ul', 'ol', 'li', 'dl', 'dt', 'dd',
        'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td', 'caption',
        'details', 'summary', 'a',
    ];

    const ATTRIBUTS_PERMIS = {
        a: ['href', 'title'],
        abbr: ['title'],
        code: ['class'],
        ol: ['start'],
        th: ['align', 'colspan', 'rowspan'],
        td: ['align', 'colspan', 'rowspan'],
    };

    // Retirées AVEC leur contenu : exécutable, chargement extérieur, formulaire, image, espaces de
    // noms (svg, math) où naissent les détournements du HTML. Une balise qui n'est ni permise ni
    // ici est « déballée » : son texte reste, la balise part.
    const BALISES_RETIREES = [
        'script', 'style', 'iframe', 'frame', 'frameset', 'object', 'embed', 'applet', 'param',
        'svg', 'math', 'template', 'noscript', 'noembed', 'noframes', 'xmp', 'plaintext', 'listing',
        'form', 'textarea', 'select', 'option', 'optgroup', 'button', 'input', 'label', 'fieldset',
        'img', 'picture', 'source', 'video', 'audio', 'track', 'canvas', 'map', 'area',
        'link', 'meta', 'base', 'title', 'head', 'portal', 'dialog', 'slot', 'marquee',
    ];

    const CLASSE_CODE = /^language-[A-Za-z0-9_+-]{1,30}$/;
    const ADRESSE_PERMISE = /^(https?:|mailto:|#)/i;

    const TEXTES = {
        coche: 'Aperçu formaté',
        aideCoche: "Écris ta réponse en Markdown (comme une cellule de texte Capytale) ou en HTML, puis coche pour voir le rendu. " +
            'Formules entre $ : $2^7$, $10_{(2)}$, $\\times$, $\\Rightarrow$. ' +
            'Décoche (ou double-clique sur le rendu) pour revenir au texte. Si tu laisses la coche, ton formateur lira ta réponse formatée.',
        repere: '✎ formaté',
        aideRepere: 'Réponse rédigée en Markdown / HTML, affichée formatée. Cliquer pour voir le texte brut.',
        repereBrut: '✎ texte brut',
        aideRepereBrut: 'Texte tel que l\'apprenant l\'a tapé. Cliquer pour revoir la réponse formatée.',
    };

    /** La réponse de cette question est-elle à montrer formatée ? */
    function estFormatee(question) {
        return !!question && question.formatReponse === FORMATE && typeof question.answer === 'string';
    }

    function echapper(texte) {
        return String(texte ?? '')
            .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    }

    /**
     * Markdown → HTML brut (non nettoyé). marked est window.marked (src/js/vendor/marked.umd.js).
     * Les formules $…$ sont mises de côté AVANT marked (un « | » y couperait une cellule de
     * tableau, un « _ » y ouvrirait un italique) et remises ensuite, converties (cf. FORMULES).
     */
    function markdownVersHtml(source, marked) {
        const m = marked || racine?.marked;
        const parse = m && (typeof m.parse === 'function' ? m.parse : (typeof m.marked === 'function' ? m.marked : null));
        if (!parse) return null;
        try {
            const { texte, formules } = extraireFormules(String(source ?? ''));
            const html = parse(texte, { gfm: true, breaks: true, async: false });
            return html.replace(/(\d+)/g, (tout, n) => formules[n] ?? '');
        } catch (e) {
            return null;
        }
    }

    // ------------------------------------------------------------------------
    // FORMULES (1/12/2026). Une IA qui fabrique un tableau « prêt à copier » écrit ses
    // formules en LaTeX ($2^7$, $\times$, $\Rightarrow$) : marked ne connaît pas les maths, les
    // « $ » restaient dans les cellules. Pas de moteur de rendu (pas de CDN, et KaTeX produit
    // classes et styles que la liste blanche retire) : la formule devient du TEXTE — exposants
    // et indices en <sup>/<sub>, commandes en symboles Unicode, \text{…} tel quel. Une commande
    // inconnue reste écrite (\foo), pour ne rien perdre.
    //
    // Délimiteurs, règle de Pandoc : « $ » ouvrant suivi d'un non-blanc, « $ » fermant précédé
    // d'un non-blanc et non suivi d'un chiffre, sur la même ligne ; « $$…$$ » sur une ligne ou
    // en bloc (lignes « $$ » seules). Jamais dans le code (`…`, blocs ```), jamais « \$ ». En
    // NSI le « $ » est souvent du shell ou du PHP ($EDITOR_CONTENT, $ ls, $a = $b) : ces cas ne
    // forment pas de paire et restent intacts.
    // ------------------------------------------------------------------------

    const SYMBOLES = {
        alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ε', varepsilon: 'ε', zeta: 'ζ', eta: 'η',
        theta: 'θ', vartheta: 'ϑ', iota: 'ι', kappa: 'κ', lambda: 'λ', mu: 'μ', nu: 'ν', xi: 'ξ', pi: 'π',
        varpi: 'ϖ', rho: 'ρ', varrho: 'ϱ', sigma: 'σ', varsigma: 'ς', tau: 'τ', upsilon: 'υ', phi: 'φ',
        varphi: 'φ', chi: 'χ', psi: 'ψ', omega: 'ω',
        Gamma: 'Γ', Delta: 'Δ', Theta: 'Θ', Lambda: 'Λ', Xi: 'Ξ', Pi: 'Π', Sigma: 'Σ', Upsilon: 'Υ',
        Phi: 'Φ', Psi: 'Ψ', Omega: 'Ω',
        times: '×', cdot: '·', div: '÷', pm: '±', mp: '∓', ast: '∗', star: '⋆', circ: '∘', bullet: '•',
        le: '≤', leq: '≤', leqslant: '≤', ge: '≥', geq: '≥', geqslant: '≥', neq: '≠', ne: '≠',
        approx: '≈', simeq: '≃', sim: '∼', equiv: '≡', cong: '≅', propto: '∝', ll: '≪', gg: '≫',
        to: '→', rightarrow: '→', leftarrow: '←', gets: '←', leftrightarrow: '↔', longrightarrow: '⟶',
        longleftarrow: '⟵', Rightarrow: '⇒', Leftarrow: '⇐', Leftrightarrow: '⇔', Longrightarrow: '⟹',
        Longleftrightarrow: '⟺', implies: '⇒', impliedby: '⇐', iff: '⇔', mapsto: '↦', uparrow: '↑',
        downarrow: '↓', updownarrow: '↕',
        in: '∈', notin: '∉', ni: '∋', subset: '⊂', subseteq: '⊆', supset: '⊃', supseteq: '⊇',
        cup: '∪', cap: '∩', setminus: '∖', emptyset: '∅', varnothing: '∅',
        forall: '∀', exists: '∃', nexists: '∄', neg: '¬', lnot: '¬', land: '∧', wedge: '∧', lor: '∨',
        vee: '∨', oplus: '⊕', otimes: '⊗', top: '⊤', bot: '⊥', vdash: '⊢', models: '⊨',
        infty: '∞', sum: '∑', prod: '∏', int: '∫', oint: '∮', partial: '∂', nabla: '∇', prime: '′',
        ldots: '…', dots: '…', cdots: '⋯', vdots: '⋮', ddots: '⋱', degree: '°', angle: '∠',
        perp: '⊥', parallel: '∥', mid: '∣', checkmark: '✓', triangle: '△', square: '□',
        lfloor: '⌊', rfloor: '⌋', lceil: '⌈', rceil: '⌉', langle: '⟨', rangle: '⟩',
        lbrace: '{', rbrace: '}', vert: '|', Vert: '‖', backslash: '\\', hbar: 'ℏ', ell: 'ℓ',
        aleph: 'ℵ', Re: 'ℜ', Im: 'ℑ', wp: '℘',
        quad: ' ', qquad: '  ', ',': ' ', ';': ' ', ':': ' ', '>': ' ',
        '!': '', ' ': ' ',
        '{': '{', '}': '}', '%': '%', '$': '$', '_': '_', '&': '&amp;', '#': '#', '|': '‖',
    };

    // Écrites en toutes lettres, droites : \log_2 n → log₂ n.
    const FONCTIONS = ['log', 'ln', 'lg', 'exp', 'sin', 'cos', 'tan', 'cot', 'sec', 'csc', 'arcsin',
        'arccos', 'arctan', 'sinh', 'cosh', 'tanh', 'max', 'min', 'sup', 'inf', 'lim', 'limsup',
        'liminf', 'det', 'dim', 'ker', 'deg', 'gcd', 'pgcd', 'arg', 'mod', 'bmod', 'Pr'];

    // Commandes à un argument, et la balise qui l'habille ('' : le contenu seul).
    const HABILLAGES = {
        text: '', textrm: '', textnormal: '', mathrm: '', operatorname: '', mbox: '', textup: '',
        mathsf: '', textsf: '', mathcal: '', mathscr: '', mathfrak: '', displaystyle: null,
        textbf: 'strong', mathbf: 'strong', boldsymbol: 'strong', bm: 'strong',
        textit: 'em', mathit: 'em', emph: 'em',
        texttt: 'code', mathtt: 'code', underline: 'u',
        overline: '', bar: '', hat: '', widehat: '', tilde: '', widetilde: '', dot: '', ddot: '',
        boxed: '', fbox: '', overbrace: '', underbrace: '', cancel: '', phantom: '',
    };
    const TEXTE_BRUT = ['text', 'textrm', 'textnormal', 'mbox', 'textup', 'textsf', 'textbf', 'textit', 'texttt', 'emph', 'fbox'];
    const ENSEMBLES = { N: 'ℕ', Z: 'ℤ', Q: 'ℚ', R: 'ℝ', C: 'ℂ', P: 'ℙ' };
    const TAILLES = ['left', 'right', 'middle', 'big', 'Big', 'bigg', 'Bigg', 'bigl', 'bigr', 'Bigl',
        'Bigr', 'biggl', 'biggr', 'Biggl', 'Biggr', 'limits', 'nolimits', 'displaystyle', 'textstyle',
        'scriptstyle', 'nonumber', 'notag'];

    /** Une formule LaTeX → HTML (texte échappé, <sup>, <sub>, <strong>, <em>, <code>, <u>, <br>). */
    function formuleVersHtml(latex) {
        const s = String(latex ?? '');
        let i = 0;

        const sauterBlancs = () => { while (i < s.length && /\s/.test(s[i])) i++; };

        // Le contenu d'un {…} tel quel (texte), accolades équilibrées.
        function groupeBrut() {
            sauterBlancs();
            if (s[i] !== '{') return atome();
            let niveau = 0, debut = ++i;
            for (; i < s.length; i++) {
                if (s[i] === '\\') { i++; continue; }
                if (s[i] === '{') niveau++;
                else if (s[i] === '}') { if (niveau === 0) break; niveau--; }
            }
            const brut = s.slice(debut, i);
            i++;
            return echapper(brut.replace(/\\([{}%$_&#])/g, '$1'));
        }

        function atome() {
            sauterBlancs();
            if (i >= s.length) return '';
            if (s[i] === '{') { i++; const h = suite('}'); i++; return h; }
            if (s[i] === '\\') return commande();
            return echapper(s[i++]);
        }

        // Un opérande sans opérateur s'écrit sans parenthèses : \frac{n}{2} → n/2, \frac{n+1}{2} → (n+1)/2.
        const simple = (html) => /^[\p{L}\p{N}.,′]+$/u.test(html.replace(/<[^>]+>/g, ''));

        function commande() {
            i++; // la barre oblique
            let nom;
            if (/[A-Za-z]/.test(s[i] || '')) {
                const debut = i;
                while (i < s.length && /[A-Za-z]/.test(s[i])) i++;
                nom = s.slice(debut, i);
            } else {
                nom = s[i++] ?? '';
            }
            if (nom === '\\') return '<br>';
            if (Object.prototype.hasOwnProperty.call(SYMBOLES, nom)) return SYMBOLES[nom];
            if (FONCTIONS.includes(nom)) return nom === 'bmod' ? ' mod ' : nom;
            if (TAILLES.includes(nom)) {
                if (s[i] === '.') i++;   // \left. : délimiteur vide
                return '';
            }
            if (nom === 'frac' || nom === 'dfrac' || nom === 'tfrac' || nom === 'cfrac') {
                const haut = atome(), bas = atome();
                return `${simple(haut) ? haut : `(${haut})`}/${simple(bas) ? bas : `(${bas})`}`;
            }
            if (nom === 'binom') { const n = atome(), k = atome(); return `C(${n}, ${k})`; }
            if (nom === 'sqrt') {
                let indice = '';
                sauterBlancs();
                if (s[i] === '[') { const fin = s.indexOf(']', i); indice = `<sup>${formuleVersHtml(s.slice(i + 1, fin))}</sup>`; i = fin + 1; }
                const x = atome();
                return `${indice}√${simple(x) ? x : `(${x})`}`;
            }
            if (nom === 'mathbb') { const x = groupeBrut(); return x.replace(/[NZQRCP]/g, c => ENSEMBLES[c]); }
            if (nom === 'vec' || nom === 'overrightarrow') return `${atome()}⃗`;
            if (nom === 'overline' || nom === 'bar') {
                // Le NON de la logique (\overline{A + B}) : une barre combinante sur chaque caractère.
                const x = atome();
                return /</.test(x) ? `¬(${x})` : x.replace(/\s+/g, '').replace(/&[a-z]+;|./gu, c => c + '̅');
            }
            if (nom === 'begin' || nom === 'end') { groupeBrut(); return ''; }
            if (nom === 'color' || nom === 'textcolor') { groupeBrut(); return nom === 'color' ? '' : atome(); }
            if (Object.prototype.hasOwnProperty.call(HABILLAGES, nom)) {
                const balise = HABILLAGES[nom];
                if (balise === null) return '';
                const x = TEXTE_BRUT.includes(nom) ? groupeBrut() : atome();
                return balise ? `<${balise}>${x}</${balise}>` : x;
            }
            return echapper('\\' + nom);   // inconnue : écrite telle quelle
        }

        function suite(fin) {
            let html = '';
            while (i < s.length && s[i] !== fin) {
                const c = s[i];
                if (c === '^' || c === '_') {
                    i++;
                    const x = atome();
                    html += c === '^' ? `<sup>${x}</sup>` : `<sub>${x}</sub>`;
                } else if (c === '{') {
                    i++; html += suite('}'); i++;
                } else if (c === '}') {
                    i++;   // accolade orpheline
                } else if (c === '\\') {
                    html += commande();
                } else if (c === '&') {
                    i++; html += ' ';
                } else if (c === '~') {
                    i++; html += ' ';
                } else if (/\s/.test(c)) {
                    sauterBlancs(); html += ' ';
                } else {
                    i++; html += echapper(c);
                }
            }
            return html;
        }

        return suite(null).replace(/ {2,}/g, ' ').trim();
    }

    /**
     * Met de côté les formules d'une source Markdown, hors code : chacune devient un repère
     * n (caractères privés, que marked laisse passer), et son rendu va dans formules[n].
     */
    function extraireFormules(source) {
        const formules = [];
        const garder = (latex) => { formules.push(formuleVersHtml(latex)); return `${formules.length - 1}`; };
        const lignes = source.split('\n');
        const sortie = [];
        let cloture = null;          // bloc de code ouvert : sa clôture (``` ou ~~~)
        let bloc = null;             // bloc $$ … $$ ouvert : ses lignes

        for (const ligne of lignes) {
            if (cloture) {
                sortie.push(ligne);
                if (ligne.trim().startsWith(cloture)) cloture = null;
                continue;
            }
            if (bloc) {
                if (ligne.trim() === '$$') { sortie.push(garder(bloc.join('\n'))); bloc = null; }
                else bloc.push(ligne);
                continue;
            }
            const barriere = ligne.match(/^\s{0,3}(`{3,}|~{3,})/);
            if (barriere) { cloture = barriere[1]; sortie.push(ligne); continue; }
            if (ligne.trim() === '$$') { bloc = []; continue; }
            sortie.push(formulesDeLaLigne(ligne, garder));
        }
        if (bloc) sortie.push('$$', ...bloc);   // bloc jamais fermé : rendu tel quel
        return { texte: sortie.join('\n'), formules };
    }

    function formulesDeLaLigne(ligne, garder) {
        let out = '';
        let i = 0;
        while (i < ligne.length) {
            const c = ligne[i];
            if (c === '\\') { out += ligne.slice(i, i + 2); i += 2; continue; }
            if (c === '`') {
                // Code en ligne : jusqu'à une suite de ` de même longueur, recopié tel quel.
                let n = 0; while (ligne[i + n] === '`') n++;
                const marque = '`'.repeat(n);
                let j = ligne.indexOf(marque, i + n);
                while (j !== -1 && ligne[j + n] === '`') j = ligne.indexOf(marque, j + n + 1);
                const fin = j === -1 ? i + n : j + n;
                out += ligne.slice(i, fin); i = fin; continue;
            }
            if (c === '$' && ligne[i + 1] === '$') {
                const j = ligne.indexOf('$$', i + 2);
                if (j > i + 2) { out += garder(ligne.slice(i + 2, j)); i = j + 2; continue; }
                out += '$$'; i += 2; continue;
            }
            if (c === '$' && ligne[i + 1] && !/\s/.test(ligne[i + 1])) {
                // La formule s'arrête au PREMIER « $ » : s'il ne peut pas la fermer, ce n'en est
                // pas une (« $EDITOR_CONTENT, $ ls, 10$ » reste du texte).
                let j = i + 1;
                while (j < ligne.length && ligne[j] !== '$') j += ligne[j] === '\\' ? 2 : 1;
                // Avec une espace, il faut aussi un signe de maths : « $b; prix 10$ » n'en est pas une.
                const contenu = ligne.slice(i + 1, j);
                const vraisemblable = !/\s/.test(contenu) || /[\\^_{}=+\-*/<>()|]/.test(contenu);
                if (j < ligne.length && vraisemblable && !/\s/.test(ligne[j - 1]) && !/[\p{L}\p{N}]/u.test(ligne[j + 1] || '')) {
                    out += garder(ligne.slice(i + 1, j)); i = j + 1; continue;
                }
            }
            out += c; i++;
        }
        return out;
    }

    function nettoyerElement(el, doc) {
        // Les enfants d'abord, sur une copie de la liste : on remplace et retire en marchant.
        [...el.childNodes].forEach(enfant => nettoyerNoeud(enfant, doc));
    }

    function nettoyerNoeud(noeud, doc) {
        if (noeud.nodeType === 3) return;                       // texte
        if (noeud.nodeType !== 1) { noeud.remove(); return; }   // commentaire, instruction…

        const balise = noeud.localName ? noeud.localName.toLowerCase() : '';

        // La case d'une liste de tâches (« - [ ] … », marked la rend en <input type=checkbox>) :
        // un caractère, pas un champ — un champ dans la question serait lu comme une réponse.
        if (balise === 'input' && String(noeud.getAttribute('type') || '').toLowerCase() === 'checkbox') {
            // marked laisse une espace après la case : on ne la double pas.
            const suivant = noeud.nextSibling;
            if (suivant && suivant.nodeType === 3) suivant.nodeValue = suivant.nodeValue.replace(/^\s+/, '');
            noeud.replaceWith(doc.createTextNode(noeud.hasAttribute('checked') ? '☑ ' : '☐ '));
            return;
        }
        if (BALISES_RETIREES.includes(balise) || noeud.namespaceURI && noeud.namespaceURI !== 'http://www.w3.org/1999/xhtml') {
            noeud.remove();
            return;
        }
        if (!BALISES_PERMISES.includes(balise)) {
            nettoyerElement(noeud, doc);
            noeud.replaceWith(...noeud.childNodes);
            return;
        }

        const permis = ATTRIBUTS_PERMIS[balise] || [];
        [...noeud.attributes].forEach(attr => {
            const nom = attr.name.toLowerCase();
            const valeur = String(attr.value || '').trim();
            let garder = permis.includes(nom);
            if (garder && nom === 'href') garder = ADRESSE_PERMISE.test(valeur.replace(/[\u0000- ]/g, ''));
            if (garder && nom === 'class') garder = CLASSE_CODE.test(valeur);
            if (garder && (nom === 'colspan' || nom === 'rowspan' || nom === 'start')) garder = /^\d{1,3}$/.test(valeur);
            if (garder && nom === 'align') garder = /^(left|right|center)$/i.test(valeur);
            if (!garder) noeud.removeAttribute(attr.name);
        });
        if (balise === 'a' && noeud.hasAttribute('href') && !/^#/.test(noeud.getAttribute('href'))) {
            noeud.setAttribute('target', '_blank');
            noeud.setAttribute('rel', 'noopener noreferrer nofollow');
        }
        nettoyerElement(noeud, doc);
    }

    /**
     * HTML quelconque → HTML de la liste blanche. Le document est INERTE (DOMParser) : ni script,
     * ni chargement d'image pendant le nettoyage.
     * @param {string} html
     * @param {{ DOMParser?: Function }} [options] - sous Node, un DOMParser (jsdom, Electron…)
     */
    function nettoyer(html, options = {}) {
        const Analyseur = options.DOMParser || racine?.DOMParser;
        if (!Analyseur) throw new Error('ReponseFormatee.nettoyer : aucun DOMParser');
        const doc = new Analyseur().parseFromString(`<!doctype html><html><body>${String(html ?? '')}</body></html>`, 'text/html');
        nettoyerElement(doc.body, doc);
        return doc.body.innerHTML;
    }

    /** Source de l'apprenant → HTML nettoyé, prêt à insérer. Repli : le texte échappé, tel quel. */
    function rendre(source, options = {}) {
        const html = markdownVersHtml(source, options.marked);
        if (html === null) return `<div class="reponse-formatee-brut">${echapper(source)}</div>`;
        return nettoyer(html, options);
    }

    /**
     * Affichage d'une réponse dans une vue de LECTURE (formateur, copie corrigée) : le texte brut
     * échappé si l'apprenant n'a pas laissé la coche, sinon le rendu et un repère qui bascule.
     * @param {string} source - la réponse brute
     * @param {boolean} formatee
     */
    function afficherReponse(source, formatee, options = {}) {
        if (!formatee || typeof source !== 'string') return echapper(source);
        let rendu;
        // options.rendre : XPro passe le sien (double nettoyage, liens neutralisés).
        try { rendu = options.rendre ? options.rendre(source) : rendre(source, options); } catch (e) { return echapper(source); }
        return `<div class="reponse-formatee-lecture">`
            + `<button type="button" class="reponse-formatee-repere" title="${echapper(TEXTES.aideRepere)}" data-reponse-formatee-bascule>${echapper(TEXTES.repere)}</button>`
            + `<div class="reponse-formatee-rendu">${rendu}</div>`
            + `<div class="reponse-formatee-brut" hidden>${echapper(source)}</div>`
            + `</div>`;
    }

    // ------------------------------------------------------------------------
    // Navigateur : la bascule des vues de lecture, et la coche de l'apprenant
    // ------------------------------------------------------------------------

    function basculerLecture(bouton) {
        const bloc = bouton.closest('.reponse-formatee-lecture');
        if (!bloc) return;
        const rendu = bloc.querySelector('.reponse-formatee-rendu');
        const brut = bloc.querySelector('.reponse-formatee-brut');
        const versBrut = !rendu.hidden;
        rendu.hidden = versBrut;
        brut.hidden = !versBrut;
        bouton.textContent = versBrut ? TEXTES.repereBrut : TEXTES.repere;
        bouton.title = versBrut ? TEXTES.aideRepereBrut : TEXTES.aideRepere;
    }

    if (racine && racine.document && racine.document.addEventListener) {
        // Délégué une fois pour toutes : les vues de lecture insèrent leur HTML en chaîne.
        racine.document.addEventListener('click', (e) => {
            const bouton = e.target?.closest?.('[data-reponse-formatee-bascule]');
            if (!bouton) return;
            e.preventDefault();
            basculerLecture(bouton);
        });
    }

    function questionDeLaProgression(questionId) {
        const session = racine?.ChapterSession;
        return session?.progress?.chapters?.[session.chapterId]?.questions?.[questionId] || null;
    }

    /**
     * Pose la coche « Aperçu formaté » sous chaque zone « texte long » de la page du chapitre.
     * À appeler APRÈS la restauration des réponses (chapterUI.restoreAllAnswers). Sans effet sur
     * une question déjà équipée.
     * @param {{ lectureSeule?: boolean }} [options] - vue formateur : bascule d'affichage seulement
     */
    function equiperPage(options = {}) {
        const doc = racine?.document;
        if (!doc) return;
        doc.querySelectorAll('.question-section').forEach(section => {
            const champ = section.querySelector('.answer-area textarea');
            if (!champ || champ.dataset.reponseFormatee === '1') return;
            equiperChamp(section, champ, options);
        });
    }

    function equiperChamp(section, champ, options) {
        const doc = racine.document;
        const questionId = section.dataset.questionId || champ.id;
        champ.dataset.reponseFormatee = '1';

        // Une étiquette et non une case à cocher : la page lit TOUTE case cochée d'une question
        // comme une réponse de QCM (QuestionEngine.extract), et le verrouillage d'un chapitre
        // rendu désactive les input/button — l'affichage doit rester basculable.
        const coche = doc.createElement('span');
        coche.className = 'reponse-formatee-coche';
        coche.setAttribute('role', 'switch');
        coche.setAttribute('tabindex', '0');
        coche.title = TEXTES.aideCoche;

        const apercu = doc.createElement('div');
        apercu.className = 'reponse-formatee-apercu';
        apercu.hidden = true;
        apercu.title = 'Double-clic : revenir au texte';

        const barre = doc.createElement('div');
        barre.className = 'reponse-formatee-barre';
        barre.appendChild(coche);

        champ.insertAdjacentElement('afterend', apercu);
        apercu.insertAdjacentElement('afterend', barre);

        let formatee = false;
        const appliquer = (valeur) => {
            formatee = valeur;
            // style et non hidden : la feuille du chapitre pose display sur les textarea.
            champ.style.display = valeur ? 'none' : '';
            apercu.hidden = !valeur;
            if (valeur) {
                try { apercu.innerHTML = rendre(champ.value); } catch (e) { apercu.textContent = champ.value; }
            } else {
                apercu.innerHTML = '';
            }
            coche.setAttribute('aria-checked', valeur ? 'true' : 'false');
            coche.textContent = (valeur ? '☑ ' : '☐ ') + TEXTES.coche;
            section.classList.toggle('reponse-formatee-active', valeur);
        };

        const basculer = () => {
            const valeur = !formatee;
            appliquer(valeur);
            if (!valeur) champ.focus?.();
            // Gardée avec la réponse, sauf en lecture seule et sur un champ figé (rendu, verrou) :
            // le formateur doit voir ce que l'apprenant a rendu.
            if (options.lectureSeule || champ.disabled || champ.readOnly) return;
            racine.enregistrerFormatReponse?.(questionId, valeur);
        };

        coche.addEventListener('click', basculer);
        coche.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); basculer(); }
        });
        apercu.addEventListener('dblclick', () => { if (formatee) basculer(); });

        appliquer(questionDeLaProgression(questionId)?.formatReponse === FORMATE);
    }

    return {
        FORMATE, BALISES_PERMISES, ATTRIBUTS_PERMIS, BALISES_RETIREES, ADRESSE_PERMISE, CLASSE_CODE, TEXTES,
        estFormatee, echapper, markdownVersHtml, formuleVersHtml, nettoyer, rendre, afficherReponse, equiperPage,
    };
}));
