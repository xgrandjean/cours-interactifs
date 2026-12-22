// ============================================================================
// appliXedu.js — L'accueil de l'appli XEdu du téléphone (src/html/appli.html, 08/12/2026)
// ============================================================================
// Les salles des fichiers XEdu que ce téléphone suit (sessionAgent.js), groupées par serveur, et dans chacune les
// gestes que son formateur a permis à ce téléphone :
//   - « Correction en salle » (atelier) : suiviAtelier.html, les demandes de validation et les AR ;
//   - « Scanner une question » (question) : suiviAtelier.html, directement sur la caméra ; en écriture mixte la note
//     part en proposition, validée dans XEdu ;
//   - « Copies papier » (copies) : copiesPapier.html, les photos relevées par le fichier.
// Le QR d'une salle mène ici avec #appairer=CODE : le téléphone est relié aussitôt.
// ============================================================================

const AppliXedu = (function () {
    'use strict';

    const $ = (id) => document.getElementById(id);
    const echapper = (t) => String(t == null ? '' : t).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

    function message(texte, sorte = 'info') {
        const m = $('ax-message');
        m.textContent = texte || '';
        m.className = 'ax-message ' + sorte;
        m.hidden = !texte;
    }

    const GESTES = [
        { nom: 'atelier', titre: '✍️ Correction en salle', aide: 'Les demandes de validation des apprenants, le code AR', page: 'suiviAtelier.html' },
        { nom: 'question', titre: '📷 Scanner une question', aide: 'Le QR d\'une question sur une feuille', page: 'suiviAtelier.html', plus: { scan: '1' } },
        { nom: 'copies', titre: '📄 Copies papier', aide: 'Photographier des copies, corrigées ensuite dans XEdu', page: 'copiesPapier.html' },
    ];

    function hote(api) { try { return new URL(api).host + new URL(api).pathname.replace(/api\/?$/, ''); } catch (_) { return api; } }

    function afficher() {
        const zone = $('ax-salles');
        const toutes = SessionAgent.salles();
        // « Rejoindre une salle » : dépliée sans salle, repliée (« Rejoindre une autre salle ») dès qu'il y en a une.
        $('ax-rejoindre').open = !toutes.length;
        $('ax-rejoindre-titre').textContent = toutes.length ? '＋ Rejoindre une autre salle' : 'Rejoindre une salle';
        if (!toutes.length) {
            zone.innerHTML = '<div class="ax-carte"><h2>Aucune salle</h2><p class="ax-meta">Ce téléphone ne suit encore aucun fichier XEdu.</p></div>';
            return;
        }
        const parServeur = new Map();
        toutes.forEach((x) => { if (!parServeur.has(x.api)) parServeur.set(x.api, []); parServeur.get(x.api).push(x) });
        let html = '';
        parServeur.forEach((liste, api) => {
            html += `<div class="ax-serveur">${echapper(hote(api))} — ${echapper(liste[0].agent.nom)}</div>`;
            liste.forEach(({ salle }) => {
                const gestes = GESTES.filter((g) => (salle.gestes || []).includes(g.nom))
                html += `<div class="ax-carte"><h2>${echapper(salle.nom)}</h2>
                    <p class="ax-meta">Formateur : ${echapper(salle.formateur || '?')} · ${(salle.slugs || []).length} parcours · ${salle.ecritureDirecte ? 'vos corrections sont écrites directement' : 'vos questions scannées sont validées dans XEdu'}</p>
                    ${gestes.map((g) => `<button class="ax-geste" type="button" data-page="${g.page}" data-plus='${JSON.stringify(g.plus || {})}' data-api="${echapper(api)}" data-salle="${echapper(salle.idSalle)}">${g.titre}<small>${g.aide}</small></button>`).join('')
                    || '<p class="ax-meta">Aucun geste permis : voir le formateur.</p>'}
                </div>`;
            });
        });
        zone.innerHTML = html;
        zone.querySelectorAll('[data-page]').forEach((b) => b.addEventListener('click', () => {
            window.location.href = SessionAgent.adressePage(b.dataset.page, b.dataset.api, b.dataset.salle, JSON.parse(b.dataset.plus || '{}'));
        }));
    }

    async function rejoindre(code) {
        const c = String(code || '').replace(/[\s-]/g, '').toUpperCase();
        if (!c) return;
        message('Connexion à la salle…');
        try {
            const a = await SessionAgent.appairer(c);
            message(`Ce téléphone est relié${a.salles.length ? ' : ' + a.salles.map((s) => s.nom).join(', ') : ''}.`, 'ok');
        } catch (e) {
            message(e.message || 'code refusé', 'erreur');
        }
        afficher();
    }

    // L'installation (Chrome, Edge, Android) : la carte ne paraît que si le navigateur PROPOSE l'installation
    // (beforeinstallprompt, qu'il ne lance pas quand l'appli est déjà installée) ; sur iPhone, qui ne le dit jamais,
    // le geste « Sur l'écran d'accueil ». Dans l'appli installée, rien.
    function installation() {
        const autonome = window.matchMedia && window.matchMedia('(display-mode: standalone)').matches;
        if (autonome || navigator.standalone) return;
        if (/iphone|ipad|ipod/i.test(navigator.userAgent)) {
            $('ax-installer').hidden = false;
            $('ax-installer-aide').textContent = 'Sur iPhone : bouton Partager, puis « Sur l\'écran d\'accueil ».';
        }
        window.addEventListener('beforeinstallprompt', (e) => {
            e.preventDefault();
            $('ax-installer').hidden = false;
            const bouton = $('ax-installer-bouton');
            bouton.hidden = false;
            bouton.onclick = async () => { e.prompt(); await e.userChoice.catch(() => null); $('ax-installer').hidden = true; };
        });
    }

    async function init() {
        $('ax-form-code').addEventListener('submit', (e) => { e.preventDefault(); rejoindre($('ax-code').value); $('ax-code').value = ''; });
        installation();
        afficher();
        const m = /[#&]appairer=([^&]+)/.exec(window.location.hash || '');
        if (m) {
            history.replaceState(null, '', window.location.pathname + window.location.search);
            await rejoindre(decodeURIComponent(m[1]));
        }
        const erreurs = await SessionAgent.rafraichirTout();
        afficher();
        if (erreurs.length) message('Hors ligne ou serveur injoignable : la liste peut ne pas être à jour.', 'info');
    }

    return { init };
})();

window.AppliXedu = AppliXedu;
