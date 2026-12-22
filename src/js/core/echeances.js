// echeances.js — La date limite et la date de rendu d'un chapitre pour un élève, et la phrase
// qui les dit. Une seule source pour l'accueil de l'élève (core/chapterRenderer.js) et les vues
// du formateur (Suivi apprenants, Statistiques, Rendus à corriger, modale de correction) : les
// deux côtés emploient les mêmes mots, et XPro (formulaireProgressionApprenant) les reprend.
//
// Règles (les mêmes que progressManager.dateLimiteDuChapitre et que le journal de XPro) :
//   - date limite : figée dans la progression dès que le chapitre est ouvert (frozenEndDate),
//     sinon la date propre de l'élève (chapter_config.datesEleves[jeton]), sinon celle du
//     chapitre (endDate si dateLimitEnabled) ;
//   - date de rendu : submittedAt (ou validatedAt) d'une copie rendue, en retard ou corrigée ;
//   - en retard : le statut late_submitted fait foi, sinon le rendu après la date limite ;
//   - la date limite ne verrouille rien (getExamContext.js) : passée, elle prévient que le rendu
//     sera en retard.
// Script classique : window.Echeances. À charger après progressManager.js.
(function () {
    const RENDUS = new Set(['submitted', 'late_submitted', 'validated']);
    const valide = d => !!d && !isNaN(new Date(d));

    function dateLimite(pc, config, jeton) {
        if (pc && pc.frozenAt != null) {
            return pc.frozenDateLimitEnabled === true && pc.frozenEndDate ? pc.frozenEndDate : null;
        }
        const d = window.ProgressManager && typeof window.ProgressManager.dateLimiteDuChapitre === 'function'
            ? window.ProgressManager.dateLimiteDuChapitre(config || {}, jeton)
            : { active: !!(config && config.dateLimitEnabled === true), date: (config && config.endDate) || null };
        return d.active && d.date ? d.date : null;
    }

    function estRendu(pc) {
        return !!(pc && RENDUS.has(pc.submissionStatus));
    }

    function dateRendu(pc) {
        return estRendu(pc) ? (pc.submittedAt || pc.validatedAt || null) : null;
    }

    function formaterJour(iso) {
        if (!valide(iso)) return '';
        return new Date(iso).toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' });
    }

    function formaterJourHeure(iso) {
        if (!valide(iso)) return '';
        const d = new Date(iso);
        return formaterJour(iso) + ' à ' + d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
    }


    /**
     * La phrase à afficher sous le badge, ou null s'il n'y a rien à dire.
     * @param {object} pc - la progression du chapitre pour cet élève (peut être vide)
     * @param {object} config - le chapitre, fusionné avec chapter_config (dashboard.chapters)
     * @param {string} jeton - l'identifiant de l'élève
     * @param {{ masquerSiRendu?: boolean }} [options] - l'accueil de l'élève ne dit rien une fois rendu
     * @returns {null | { texte, classe, limite, rendu, estRendu, enRetard, depassee, aujourdhui, proximite }}
     *   proximite : null une fois rendu, sinon 'loin' | 'proche' | 'bientot' | 'demain' | 'aujourdhui' | 'depassee'.
     *   texte : la phrase entière — sur l'accueil de l'élève, et au survol du badge côté formateur.
     */
    function decrire(pc, config, jeton, options) {
        const opts = options || {};
        // 🔁 Entraînement : rien à rendre, donc ni date limite ni retard — sauf pour qui avait commencé
        // le chapitre dans un autre mode, qui le garde (rétrocompatibilité).
        const figeAutrement = !!(pc && pc.frozenAt != null && pc.frozenChapterMode && pc.frozenChapterMode !== 'entrainement');
        if (config && config.chapterMode === 'entrainement' && !figeAutrement) return null;
        const limite = dateLimite(pc, config, jeton);
        const rendu = dateRendu(pc);
        const rendue = estRendu(pc);
        // 📚 Non suivi (getExamContext.js, nonSuiviPourEleve) : pas encore à rendre, donc rien à dire
        // de l'échéance tant que rien n'est rendu.
        if (!rendue && typeof window.nonSuiviPourEleve === 'function' && window.nonSuiviPourEleve(config, jeton)) return null;
        if (rendue && opts.masquerSiRendu) return null;
        const ou = (texte) => texte || '—';
        let texte, classe, enRetard = false, depassee = false, aujourdhui = false, proximite = null;
        if (rendue) {
            enRetard = pc.submissionStatus === 'late_submitted'
                || (valide(limite) && valide(rendu) && new Date(rendu) > new Date(limite));
            if (enRetard) {
                texte = '⚠️ Rendu en retard le ' + ou(formaterJourHeure(rendu)) + ' (limite le ' + ou(formaterJour(limite)) + ')';
                classe = 'echeance retard';
            } else {
                texte = '📤 Rendu le ' + ou(formaterJourHeure(rendu)) + (valide(limite) ? ' (limite le ' + formaterJour(limite) + ')' : '');
                classe = 'echeance rendue';
            }
        } else if (valide(limite)) {
            const fin = new Date(limite);
            const heure = fin.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
            depassee = Date.now() > fin.getTime();
            // Jours calendaires (heure locale) jusqu'à la date limite : 0 aujourd'hui, 1 demain…
            const minuit = d => { const m = new Date(d); m.setHours(0, 0, 0, 0); return m.getTime(); };
            const jours = Math.round((minuit(fin) - minuit(Date.now())) / 86400000);
            aujourdhui = !depassee && jours === 0;
            // La proximité donne la teinte de la pastille sur l'accueil de l'apprenant (index.css) :
            // loin (au-delà de 15 jours), proche (8 à 15 jours), bientot (2 à 7 jours), demain,
            // aujourdhui, depassee.
            proximite = depassee ? 'depassee' : aujourdhui ? 'aujourdhui'
                : jours === 1 ? 'demain' : jours <= 7 ? 'bientot' : jours <= 15 ? 'proche' : 'loin';
            texte = {
                depassee:   '⏰ Date limite dépassée (' + formaterJour(limite) + ') : le rendu sera en retard',
                aujourdhui: "📅 À rendre aujourd'hui avant " + heure,
                demain:     '📅 À rendre demain avant ' + heure,
                bientot:    '📅 À rendre dans ' + jours + ' jours (' + formaterJour(limite) + ')',
                proche:     '📅 À rendre dans ' + jours + ' jours (' + formaterJour(limite) + ')',
                loin:       '📅 À rendre avant le ' + formaterJourHeure(limite),
            }[proximite];
            classe = proximite === 'loin' ? 'echeance' : 'echeance ' + proximite;
        } else {
            return null;
        }
        return { texte, classe, limite, rendu, estRendu: rendue, enRetard, depassee, aujourdhui, proximite };
    }

    window.Echeances = { dateLimite, dateRendu, estRendu, formaterJour, formaterJourHeure, decrire };
})();
