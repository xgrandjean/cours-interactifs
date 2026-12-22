/**
 * aide.js — Les fiches d'aide du formateur
 * ============================================================================
 *
 * CE MODULE EST LA VERSION RÉDIGÉE DES RÈGLES DE BARÈME ET DE NOTATION.
 *
 * Ces règles vivent dans le code, réparties entre `core/bareme.js`,
 * `chapter/chapterBilan.js`, `correctionModal.js` et `core/getExamContext.js`. Pour les
 * comprendre il fallait jusqu'ici lire quatre implémentations et deviner laquelle fait
 * foi. Chaque fiche ci-dessous énonce une règle en français, et nomme le code qui
 * l'applique ; réciproquement, ces fonctions renvoient ici. C'est ce double renvoi qui
 * rend l'ensemble relisable — par un formateur comme par qui découvrirait ce dépôt.
 *
 * Si une règle change dans le code, la fiche correspondante doit changer avec elle.
 * Une aide qui ment est pire que pas d'aide.
 *
 * Usage dans un template : `${Aide.icone('bareme')}`, et l'icône se branche seule.
 *
 * Le module est AUTONOME : il porte son propre style et ne dépend d'aucune feuille. Il
 * peut donc être posé aussi bien dans le tableau de bord que dans `suiviAtelier.html`,
 * qui a sa propre mise en page mobile et n'a rien à faire de `teacher.css`.
 */

(function () {
    'use strict';

    const FICHES = {

        // Appliquée par : core/bareme.js (pointsAuto) et le plancher du cumul, posé par
        // chapterBilan (autoMin/autoMax), correctionModal (calculateDetailedScore) et
        // showBlindBilan.
        bareme: {
            titre: '⭐ Comment les points sont comptés',
            html: `
<h4>La pénalité d'essais</h4>
<p>Elle existe pour <strong>dissuader la réponse au hasard</strong>. Sans elle, un apprenant qui
coche n'importe quoi et réessaie finit par tomber juste, et repart avec des points qu'il n'a pas
gagnés.</p>
<p>Une bonne réponse du premier coup rapporte tout le barème. Chaque tentative ratée retire une
part de ce barème, <strong>d'autant plus grande qu'il y avait peu de choix</strong> : deviner entre
deux réponses est facile, deviner entre cinq ne l'est pas.</p>
<table class="aide-table">
  <tr><th>Choix proposés</th><th>Retiré par tentative ratée</th><th>Sur une question à 5 points</th></tr>
  <tr><td>2 (vrai / faux)</td><td>2 × le barème</td><td>+5, −5, −10</td></tr>
  <tr><td>3</td><td>le barème</td><td>+5, 0, −5, −10</td></tr>
  <tr><td>4</td><td>⅔ du barème</td><td>+5, +1,67, −1,67, −5</td></tr>
  <tr><td>5</td><td>½ du barème</td><td>+5, +2,5, 0, −2,5, −5</td></tr>
</table>
<p>Ce réglage fait qu'un apprenant qui répond <strong>entièrement au hasard obtient zéro en
moyenne</strong>, quel que soit le nombre de choix. Sans lui, un QCM vrai/faux lui rapporterait la
moitié des points sans qu'il ait rien appris.</p>
<p><strong>Oui, une question peut valoir des points négatifs</strong> : c'est le prix de
l'insistance sans réflexion. Le plancher est fixé à deux fois le barème de la question.</p>
<p><strong>Une réponse vide vaut 0</strong>, même si l'apprenant avait écrit quelque chose puis
l'a effacé : ne rien rendre ne retire rien. Seule une réponse donnée et fausse coûte des points.</p>

<h4>Le garde-fou</h4>
<p><strong>Le total des questions auto-corrigées ne descend jamais sous zéro.</strong> Un mauvais
résultat sur les QCM ne vient donc pas manger les points gagnés ailleurs, sur les questions
ouvertes par exemple. Quand ce plancher joue, le bilan de l'apprenant le lui dit.</p>
<p>Les questions à texte court ou ouvertes n'ont pas de choix à deviner : elles gardent le réglage
à trois choix, et on n'y répond pas au hasard de toute façon.</p>

<h4>🥽 Pas de pénalité d'essais en Blind</h4>
<p>En Blind, l'apprenant ne sait jamais si sa réponse est juste avant de rendre : cliquer une
autre réponse, c'est changer d'avis, pas réessayer. <strong>Seule la réponse rendue compte</strong> :
juste, le barème plein ; fausse ou absente, 0. Ce qui coûte en Blind, c'est chaque nouvelle
tentative de rendu (voir la fiche des modes), et le bilan de l'apprenant le lui dit.</p>

<h4>📝 Pas de pénalité d'essais en Examen</h4>
<p>En Examen non plus, l'apprenant ne voit pas de verdict avant de rendre : changer de réponse,
c'est changer d'avis. Au rendu, chaque question compte donc <strong>un seul essai</strong> : juste,
le barème plein ; fausse, comme ailleurs. Les copies rendues avant le 19/11/2026 gardent leurs essais.</p>

<h4>La pénalité de cours</h4>
<p>Si un cours <em>obligatoire</em> n'a pas été validé, <strong>2 points sont retirés de la note
sur 20</strong> — pas des points de questions. C'est une valeur automatique : au moment de
corriger, vous pouvez la remplacer par ce que vous voulez, y compris un bonus.</p>

<h4>Ce que votre apprenant voit</h4>
<p>En tête de chapitre, <strong>⭐ Points obtenus</strong> affiche les points réellement acquis sur
les exercices auto-corrigés, pénalités comprises — <strong>le même nombre que dans son bilan</strong>.
À côté, <strong>🎯 Précision</strong> est une échelle de qualité centrée sur 50 %, pas un nombre de
points : les deux ne se lisent pas de la même façon.</p>
<p>Tant que sa copie n'est pas corrigée, son bilan lui montre une <strong>fourchette</strong> :
la note qu'il aurait si tout ce qui reste tournait au pire, et celle qu'il aurait si tout tournait
au mieux. Chaque question qu'il répond, et chaque question que vous corrigez, resserre cette
fourchette. Quand tout est corrigé, les deux bornes se rejoignent : c'est sa note.</p>
<p>La fourchette tient compte de la pénalité automatique de cours, mais <strong>jamais du bonus ou
du malus que vous ajoutez vous-même</strong>. Ce que l'apprenant peut déduire reste donc une note
théorique — votre geste vous appartient, et ne lui est annoncé qu'à la publication de la correction.</p>
<p><strong>🔁 S'entraîner</strong> — une fois la correction publiée (Découverte, Examen, Blind,
Millionnaire), l'apprenant peut refaire le chapitre à blanc (avec « Questions tirées », de nouvelles
questions tirées à chaque entraînement) et obtenir à la fin sa note sur 20 des questions
auto-corrigées avec juste/faux et la bonne réponse. <strong>Rien
n'est enregistré</strong> : sa copie corrigée et sa note ne changent pas, vous ne voyez rien de ses
entraînements.</p>
<p><strong>🔁 Mode Entraînement</strong> (mode du chapitre) — à chaque « Terminer l'entraînement »,
l'apprenant gagne des étoiles selon sa note sur 20 : ★ dès 14, ★★ dès 16, ★★★ dès 18, ★★★★ à 20.
Le chapitre n'a pas de note : <strong>seul son meilleur résultat est gardé</strong> (jamais en baisse),
affiché sur la carte du chapitre. Ses réponses ne sont pas enregistrées. Dans XPro, vous voyez ces
étoiles dans sa progression et pouvez les reporter dans le suivi, en texte, sans toucher à la note.</p>
`
        },

        // Appliquée par : core/getExamContext.js (résolution du mode et gel au premier
        // démarrage), chapter/chapterOrdre.js et chapter/chapterPagination.js. Le rendu
        // Blind : chapter/chapterBilan.js (showBlindBilan) et chapter/chapterSubmission.js
        // (_finalizeBlindSubmission, _resetBlindAttempt).
        modes: {
            titre: '🎛️ Les modes de chapitre et leurs options',
            html: `
<p>Le mode règle la <strong>diffusion</strong>, pas le contenu : un même chapitre peut se jouer
différemment d'une classe à l'autre, et se changer sans republier le parcours.</p>
<table class="aide-table">
  <tr><th>Mode</th><th>Principe</th></tr>
  <tr><td>📖 Découverte</td><td>Retour immédiat, l'apprenant peut réessayer.</td></tr>
  <tr><td>📝 Examen</td><td>Aucun retour, enregistrement en continu, tout se verrouille au rendu.</td></tr>
  <tr><td>🥽 Blind</td><td>Aucun retour. Au rendu, l'apprenant voit sa note sans savoir où il s'est trompé, puis valide ou recommence (voir plus bas).</td></tr>
  <tr><td>💰 Millionnaire</td><td>Une réponse fausse propose de recommencer (questions auto remises à zéro, manuelles conservées) ou de rendre. Pas de reprise : revenir sur le chapitre repart d'une tentative neuve, ce qu'un avertissement rappelle à l'apprenant à chaque ouverture. Chaque tentative peut coûter des points (voir plus bas).</td></tr>
  <tr><td>🧾 Atelier AR</td><td>Les questions ouvertes se valident en main propre, par échange de codes dans l'application.</td></tr>
  <tr><td>📋 Copie papier</td><td>Travail sur papier, feuille nominative à QRCodes. L'application reste consultable comme en Découverte ; vous corrigez même sans rendu.</td></tr>
  <tr><td>🔁 Entraînement</td><td>Le chapitre se rejoue à volonté, à blanc, sans retour pendant la saisie ; « Terminer » donne la note sur 20 et le corrigé. Avec « Questions tirées », de nouvelles questions à chaque fois. <strong>Rien n'est enregistré</strong> : ni progression, ni rendu, ni note — dans les suivis, le chapitre s'affiche « Entraînement ».</td></tr>
</table>
<p><strong>Le mode est figé au premier démarrage de chaque apprenant.</strong> Le changer ensuite
ne touche que ceux qui n'ont pas commencé.</p>

<h4>🥽 Le rendu en Blind</h4>
<p>Pendant le travail, comme en Examen : ni « Vérifier », ni juste / faux. Mais « Rendre »
n'envoie pas la copie : il ouvre un bilan qui donne <strong>la note sur 20, sans dire quelles
questions sont fausses</strong> — ou une <strong>fourchette</strong> s'il reste des réponses
rédigées à corriger (de « vous n'accordez rien » à « vous accordez tout »).</p>
<table class="aide-table">
  <tr><th>Bouton</th><th>Effet</th></tr>
  <tr><td>📤 Rendre définitivement</td><td>La copie vous parvient et se verrouille, comme en Examen.</td></tr>
  <tr><td>🔄 Recommencer</td><td>Les réponses auto et semi-automatiques sont effacées, les manuelles conservées. Il corrige, puis rend de nouveau.</td></tr>
</table>
<p><strong>Tentatives illimitées</strong> tant qu'il n'a pas validé — sa copie n'est rendue
qu'à ce moment. Il sait combien de points il perd, pas où : à lui de se relire.
Une erreur vaut 0, jamais de points négatifs, changer de réponse avant de rendre ne coûte rien,
et la pénalité de cours n'entre pas dans ce bilan.</p>

<h4>🔁 Ce que coûte une nouvelle tentative (Blind et Millionnaire)</h4>
<p>Trois réglages sur la carte du chapitre, figés pour chaque apprenant à son premier démarrage :</p>
<table class="aide-table">
  <tr><th>Réglage</th><th>Effet</th></tr>
  <tr><td>🔁 Pénalité par tentative</td><td>Points retirés de la note sur 20 à chaque « Recommencer » (1 par défaut, 0 pour aucune).</td></tr>
  <tr><td>🛟 Note plancher</td><td>Un filet qui se gagne (10 par défaut) : tant qu'aucune tentative n'a atteint cette note, rien n'est garanti. Dès qu'une tentative l'a atteinte, les suivantes ne peuvent plus descendre dessous, ni par la pénalité ni par un moins bon résultat. 0 : pas de filet.</td></tr>
  <tr><td>🏅 Note retenue</td><td>La dernière tentative (défaut), même plus basse ; ou la meilleure, pénalité comprise.</td></tr>
</table>
<p>Exemple, 1 point et plancher 10, note retenue « dernière » : un apprenant qui a fait 18 puis 5
garde 10 (le plancher était acquis) ; celui qui a fait 6 puis 5 garde 4 (5 moins 1 point : rien
n'était acquis). Avec une tentative ≥ 10 avant elle, 14/20 à la 7e tentative donne 10 et pas 8.
Au moment de choisir, l'apprenant voit ce qu'il garde s'il s'arrête, la meilleure
note qu'il peut encore espérer, et le moment où recommencer ne peut plus rien lui apporter. En
Millionnaire, revenir sur le chapitre après avoir commencé à répondre compte comme une tentative.</p>
<p><strong>Remettre le compteur plus bas :</strong> dans le suivi des apprenants, le menu ✏️ de la
ligne du chapitre propose <em>« 🔁 Réinitialiser le compteur d'essais »</em> dès que l'apprenant en
est à sa 2e tentative. Vous choisissez le nouveau numéro (inférieur à l'actuel) ; les tentatives
archivées de ce rang ou au-delà sont effacées. Une correction déjà publiée n'est pas recalculée.</p>
<p>À la correction, cet effet des tentatives est <strong>proposé dans la case « Bonus / Pénalité »</strong>,
comme la pénalité d'un cours non lu, avec son explication dans l'appréciation : c'est là, et
seulement là, qu'il compte. Vous pouvez le modifier.</p>

<h4>🖨️ Imprimer fiches apprenants (mode Copie papier)</h4>
<p>Le bouton <strong>« 🖨️ Imprimer fiches apprenants »</strong> de la carte imprime, par apprenant,
les énoncés, la place pour écrire et un QRCode par question, à scanner depuis
« ✍️ Correction en salle ». Chaque QRCode ne vaut que pour son apprenant, dont le nom est écrit
en vertical à côté : on sait à qui est une feuille ramassée, et on dissuade les échanges.</p>
<ul>
  <li><strong>Imprimer ouvre le suivi de correction</strong> des apprenants qui n'ont pas ouvert
      le chapitre. Sans cela, une copie faite sur papier n'apparaîtrait ni dans
      « 📬 Rendus à corriger » ni dans l'application de bureau.</li>
  <li><strong>Les QRCodes sont optionnels</strong> (case cochée par défaut). Sans eux, la feuille
      ne porte que les énoncés, et vous corrigez depuis « 📬 Rendus à corriger » ou depuis l'application de bureau.
      La page de garde reste nominative, le suivi s'ouvre pareil.</li>
</ul>

<h4>🖨️ L'apprenant imprime son chapitre</h4>
<p>En Découverte, Atelier AR et Copie papier, le bouton <strong>« 🖨️ Imprimer »</strong> de la page du
chapitre imprime le chapitre tel qu'il s'affiche (tableaux, code, images), avec ou sans
<strong>les cours</strong>, avec ou sans <strong>ses réponses</strong> — sans elles, les questions
sortent à blanc, avec la place pour répondre. Les indications et les boutons ne s'impriment pas ;
rien n'est enregistré. Le bouton n'existe pas en Examen, Blind, Millionnaire et Entraînement : un
PDF du chapitre y déferait l'Anti-IA, l'ordre tiré et le compte des sorties de page. Depuis le 👁️
d'un rendu, vous imprimez de même la copie d'un apprenant, quel que soit le mode.</p>

<h4>📖 Réduire un cours</h4>
<p>Dans tous les modes, chaque bloc de cours a une barre <strong>« ▾ Réduire / ▸ Afficher »</strong> à
son titre. Réduit, il ne montre plus que ce titre et sa coche de lecture (« J'ai lu et compris » ou
« ✓ Validé ») : réduire n'est pas lire, rien n'est enregistré dans la progression. Le choix est gardé
dans le navigateur de l'apprenant ; à l'impression, le cours sort en entier.</p>

<h4>🎲 Ordre aléatoire</h4>
<p>Examen, Blind et Millionnaire (coché d'office), sur les chapitres <strong>entièrement
auto-corrigés</strong> seulement. Les questions répondues restent en tête, dans leur ordre ; les
autres sont retirées au sort à chaque affichage. Les cours ne bougent pas, et vos vues gardent
l'ordre publié.</p>

<h4>🎯 Questions tirées</h4>
<p>Examen, Blind et Millionnaire. Chaque apprenant reçoit <strong>x questions tirées au hasard</strong>
parmi celles du chapitre, à son premier démarrage ; la liste est ensuite figée (rechargement et
« Recommencer » la gardent). 0 ou vide : toutes ; x égal ou supérieur au nombre de questions : toutes.
Les cours ne sont jamais tirés. La note sur 20 porte sur les points des questions tirées, et toutes
les vues (bilan, corrigé, correction, suivi) ne montrent que celles-là. Changer x n'affecte que les
apprenants qui n'ont pas encore commencé ; réinitialiser un chapitre refait le tirage.</p>

<h4>📄 Question par question</h4>
<p>Examen, Blind et Millionnaire. Un écran par élément, cours compris, navigation libre (sauf avec une durée ⏱️ : pas de retour en arrière). On s'ouvre
sur la première étape non faite ; la pagination disparaît une fois la copie rendue. En
Millionnaire, « Recommencer » repart de la première question, dans le nouvel ordre.</p>

<h4>⏱️ Durée par question</h4>
<p>Examen et Millionnaire. En secondes par question, arrondies aux 5 secondes supérieures ; vide ou 0 : pas de
chronomètre. Le survol du réglage dit la durée totale. Le temps restant
s'affiche en haut de la page, en orange, puis en rouge à 15 secondes de la fin et plus grand à 10 secondes. L'option 📄 décide du reste :</p>
<table class="aide-table">
  <tr><th></th><th>Tout affiché</th><th>📄 Question par question</th></tr>
  <tr><td>Temps</td><td>un seul chronomètre : durée × nombre de questions reçues (30 s pour 20 questions : 10 min)</td><td>la durée, pour chaque question</td></tr>
  <tr><td>Questions ouvertes</td><td>comprises</td><td>jamais chronométrées</td></tr>
  <tr><td>Retour en arrière</td><td>libre</td><td>impossible</td></tr>
  <tr><td>Fin du temps</td><td>la copie est rendue automatiquement, avec ce qui est saisi</td><td>Examen : la réponse saisie est gardée et la question suivante s'affiche ; après la dernière, la copie est rendue. Millionnaire : comme une mauvaise réponse, recommencer ou rendre</td></tr>
</table>
<p>La carte du chapitre annonce la durée à l'apprenant avant qu'il n'ouvre. Il est prévenu de nouveau à l'ouverture ; les questions n'apparaissent, et le temps ne part, qu'à la
fermeture de cette fenêtre. Le temps <strong>court même page fermée</strong> : en global, rouvrir le
chapitre après la fin rend la copie aussitôt. Tant que l'apprenant ne revient pas, elle reste « en
cours ». En Millionnaire, « Recommencer » remet le chronomètre à neuf, et recharger la page compte une
nouvelle tentative, même sans réponse. La durée est figée pour chaque apprenant à son premier
démarrage. Dans XPro, la fenêtre « Échéances du parcours » donne une durée différente à un apprenant. Une copie renvoyée pour reprise n'est plus chronométrée ; un chapitre rouvert repart
avec un temps neuf.</p>
<p>Avec 🤖 Anti-IA, prévoyez plus large : révéler un énoncé prend du temps. L'heure est celle de
l'appareil de l'apprenant.</p>

<h4>🤖 Anti-IA</h4>
<p>Examen, Blind et Millionnaire. Les énoncés sont masqués et ne se lisent qu'à la demande de
l'apprenant, une question à la fois ; quitter la fenêtre remasque tout. Contre les agents IA
intégrés au navigateur et les captures d'écran. Les cours ne sont jamais masqués.
<strong>Actif par défaut</strong>, en « Intitulés temporaires » : choisissez « Désactivé » sur la
carte pour afficher les énoncés normalement.</p>
<table class="aide-table">
  <tr><th>Niveau</th><th>Masque</th><th>Pour lire l'énoncé</th></tr>
  <tr><td>Intitulés persistants</td><td>toutes les questions</td><td>un clic l'affiche en place ; il se remasque au clic hors de la question</td></tr>
  <tr><td>Intitulés temporaires</td><td>toutes les questions</td><td>un court arrêt du pointeur l'affiche dans une fenêtre posée par-dessus, qui disparaît dès qu'on en sort</td></tr>
  <tr><td>Auto-corrigés persistants</td><td>questions auto et semi</td><td>comme « Intitulés persistants »</td></tr>
  <tr><td>Auto-corrigés temporaires</td><td>questions auto et semi</td><td>comme « Intitulés temporaires »</td></tr>
</table>
<p>Un énoncé masqué garde sa place, images comprises : la page ne bouge pas à la lecture. En temporaire, la fenêtre s'affiche
à cet endroit, une image plus haute que l'écran étant réduite pour y tenir, et
ne s'ouvre qu'après un court arrêt du pointeur — un balayage de la souris ne révèle rien. Sur
tablette, un toucher l'ouvre et un toucher ailleurs la ferme.</p>
<p>Un énoncé masqué est <strong>retiré de la page</strong>, pas seulement flouté : un agent ne
peut pas le lire. Le <strong>numéro de la question</strong> est retiré avec lui (le titre se lit
« Question », sans chiffre, même quand l'énoncé est affiché).</p>
<p><strong>Captures d'écran</strong> : aucune page web ne peut les empêcher, Windows prend l'image
avant que le navigateur le sache. Trois parades. L'énoncé affiché porte un <strong>filigrane au nom
de l'apprenant, avec sa classe, la date et l'heure</strong> : une capture qui circule désigne son
auteur. Le <strong>presse-papiers est écrasé</strong> par le message « contenu protégé » à chaque
affichage d'un énoncé, à Impr. écran (la capture, déjà copiée, est perdue) et au retour sur la page
quand elle a perdu le focus pendant un affichage (Win+Shift+S, Outil Capture) : ce qui est collé
ensuite dans une IA est le message. Dans un navigateur, l'écriture attend un geste de l'apprenant
(un clic ou une touche sur la page) : sans geste, le navigateur demanderait l'accès au presse-papiers,
et cette demande ferait sortir de la page. Conséquence pour l'apprenant : un texte copié ailleurs se colle
<strong>avant</strong> de relire un énoncé. Enfin tout se remasque dès que la page perd le focus, et
avant une impression.</p>
<p><strong>Hors de portée</strong> : la photo au téléphone, l'enregistrement vidéo de l'écran, le
fichier que l'Outil Capture de Windows 11 enregistre de lui-même dans Images, et les bonnes réponses,
présentes dans le code de la page. Un navigateur piloté par un automate (Selenium, Playwright)
n'affiche jamais les énoncés ; une extension IA du navigateur n'est pas détectée ainsi. La vue
formateur et la simulation ne lèvent le masquage qu'avec une session formateur ouverte : ajouter
le paramètre à l'URL ne suffit pas.</p>

<h4>🚪 Sortie de page pénalisée</h4>
<p>Examen, Blind et Millionnaire. Décoché par défaut : sortir de la page est permis, rien n'est
compté (dans XPro, colonne 🚪 : « Permise » ou « — »). Coché (« Pénalisée » dans XPro) : quitter la
page (autre onglet, autre fenêtre, autre application, fenêtre réduite) est
<strong>interdit</strong> : chaque sortie est <strong>enregistrée</strong> dans la copie, avec son
heure et sa durée. Les sorties se cumulent sur toutes les tentatives (Blind, Millionnaire).</p>
<p>L'apprenant est prévenu à l'ouverture du chapitre (un bandeau et une fenêtre), puis au retour de
chaque sortie, que c'est <strong>interdit et sanctionné</strong> — <strong>sans montant</strong>, et
la sanction n'entre pas dans les estimations de son bilan. À la correction,
<strong>3 points par sortie sont proposés par défaut</strong> dans le bonus/pénalité, que vous
modifiez à votre guise, avec une ligne 🚪 dans l'appréciation (heure et
durée de chaque sortie), à côté des lignes 📚 et 🔁 et de votre propre texte, qui n'est jamais
touché. Comme les tentatives, l'option est figée pour chaque apprenant à son premier démarrage :
l'activer en cours de route ne concerne que ceux qui n'ont pas commencé.</p>
<p>Ne compte pas comme une sortie : cliquer dans une vidéo ou une appliquette intégrée à la page,
ouvrir le sélecteur de fichier pour joindre une photo (une minute au plus), quitter le chapitre
par « Retour au menu ». <strong>Hors de portée</strong> : un second écran, un téléphone, une
fenêtre posée par-dessus sans qu'on clique dedans — la page garde alors le focus.</p>
`
        },

        // Appliquée par : correctionModal.js (calculateDetailedScore, calculateNoteSur20,
        // applyScoreToChapter).
        notation: {
            titre: '📝 Comment la note sur 20 se construit',
            html: `
<ol>
  <li>Les questions <strong>auto-corrigées</strong> sont additionnées, pénalités d'essais comprises
      (sauf en Blind, où seule la réponse rendue compte).
      Le total est ramené à 0 s'il est négatif.</li>
  <li>Les questions <strong>manuelles et semi-automatiques</strong> sont additionnées à part, avec
      les notes que vous attribuez. Même garde-fou.</li>
  <li>La somme des deux est rapportée au barème total du chapitre, puis mise sur 20.</li>
  <li><strong>Enfin seulement</strong>, le bonus ou le malus est ajouté — sur la note, pas sur les
      points — et le résultat est ramené entre 0 et 20.</li>
</ol>
<p>Tant que vous n'avez rien saisi, le bonus/malus est <strong>proposé</strong> : −2 si un cours
obligatoire n'est pas lu, plus, en Blind et en Millionnaire, l'effet des tentatives — la pénalité par
tentative, relevée au plancher si une tentative antérieure l'avait atteint, ou l'écart avec la
meilleure tentative si c'est elle qui est retenue (ce peut alors être un bonus). L'appréciation
l'explique, par exemple « 🔁 4 tentatives — retenue dernière : n°4 (1 pt par tentative, plancher
10/20) : −3 pt ». Avec l'option 🚪 Sortie de page pénalisée, chaque sortie de la page y ajoute −3 par défaut,
expliqué par une ligne « 🚪 2 sorties de la page (17/11 10:42, 38 s ; …) : −6 pt ».
Ces lignes automatiques sont groupées dans un bloc ⟦Auto : …⟧ réécrit à chaque affichage ; le
texte que vous écrivez hors du bloc n'est jamais touché. Vous modifiez l'un et l'autre
à votre guise : votre saisie fait foi. Le nombre de tentatives et leur historique (date, note,
note après pénalité, tentative retenue) restent affichés en lecture seule dans la section
Bonus / Pénalité — et au survol du badge 🔁 dans l'application de bureau —, même si l'appréciation a été effacée.</p>
<p>Une question manuelle que vous n'avez pas corrigée compte pour <strong>zéro</strong>, exactement
comme une question ratée. Les cases « traité » sont là pour que vous n'en oubliiez aucune.</p>

<h4>Le score système</h4>
<p>Sur une question auto-corrigée, la note pré-remplie est une <strong>proposition</strong> : le
barème moins les pénalités d'essais (en Blind, le barème plein si la réponse rendue est juste,
0 sinon : les essais n'y comptent pas). Dès que vous la retouchez, c'est votre valeur qui compte et la
pénalité d'essais disparaît. C'est voulu — mais sachez que vous perdez alors la trace du nombre de
tentatives dans la note.</p>
`
        },

        // Appliquée par : atelier/suiviAtelier.js (_emettre et _enregistrerDirect) et
        // atelier/atelierQuestion.js (les quatre états de consigne).
        correctionEnSalle: {
            titre: '✍️ Les deux façons de corriger ici',
            html: `
<h4>Valider et générer l'AR</h4>
<p>Réservé aux consignes d'un chapitre joué en <strong>Atelier AR</strong>. Un seul geste : la note
et l'appréciation sont <strong>enregistrées aussitôt</strong>, et vous obtenez un accusé de réception
à dicter. Quand l'apprenant le saisit, la consigne passe « validée » sur sa page : l'échange en
présence est confirmé.</p>

<h4>Enregistrer la correction</h4>
<p>Pour toutes les autres questions. La note et l'appréciation sont écrites tout de suite, exactement
comme depuis le tableau de bord après le rendu d'une copie, sans accusé de réception.</p>
<p>Un seul de ces deux boutons s'affiche, selon la question : il n'y a jamais d'enregistrement à faire
en plus.</p>

<h4>Ce que l'apprenant voit</h4>
<p><strong>Rien ne s'affiche sous ses yeux au moment où vous corrigez.</strong> Rien n'est poussé,
sa page ne se rafraîchit pas.</p>
<ul>
  <li>Hors mode Atelier : il ne verra sa note qu'à la <strong>publication de la correction</strong>. En
      attendant, seule la fourchette de son bilan se resserre.</li>
  <li>En mode Atelier : à son prochain chargement, la consigne affichera « corrigée » avec les
      points — ce mode promet un retour immédiat, on le tient.</li>
</ul>
`
        },

        // Appliquée par : sw.js (le service worker), mobile/manifest.webmanifest, et
        // atelier/suiviAtelier.js (_cameraDisponible, _couperCamera). Documentation
        // complète : mobile/CLAUDE.md.
        applicationTelephone: {
            titre: '📱 Installer et utiliser en salle',
            html: `
<h4>Installer l'outil sur le téléphone</h4>
<p>Ouvrez cette page dans le navigateur du téléphone, <strong>à l'adresse publiée</strong>. Sur
Android, Chrome propose « Installer l'application » ; à défaut, le menu du navigateur le propose.
Sur iPhone, il n'y a jamais de proposition : passez par <strong>Partager → Sur l'écran
d'accueil</strong>.</p>
<p>Une icône apparaît alors sur l'écran d'accueil, et l'outil s'ouvre en plein écran sans barre
d'adresse. C'est la même page : rien ne vient d'un magasin d'applications.</p>

<h4>⚠️ La caméra exige l'adresse publiée</h4>
<p><strong>Scanner avec la caméra ne fonctionne que depuis le site publié</strong>, en HTTPS : le
navigateur refuse la caméra sur une adresse locale du réseau (<code>http://192.168…</code>), et
l'application de bureau n'en propose pas.</p>
<p>Tout le reste marche partout, adresse locale comprise : <strong>coller le contenu d'un
QRCode</strong> scanné avec l'application photo du téléphone, le <strong>code de validation
dicté</strong>, la <strong>navigation par liste</strong> et l'<strong>AR</strong> du mode
Atelier.</p>

<h4>Quand le réseau tombe</h4>
<p>L'outil continue de s'ouvrir et de fonctionner : ses fichiers sont gardés sur le téléphone. Les
corrections que vous saisissez sont <strong>mises en attente et repartent toutes seules</strong>
dès que le réseau revient — un bandeau indique combien attendent.</p>
<p><strong>Ouvrez l'application une fois en ligne en début de séance.</strong> La liste des
apprenants doit avoir été lue au moins une fois pour qu'un QRCode puisse être rattaché à quelqu'un ;
sans cela, hors ligne, le scan ne trouvera personne.</p>

<h4>La caméra</h4>
<p>Elle s'éteint dès que vous quittez l'écran de scan, <strong>et dès que vous passez l'application
en arrière-plan</strong>. Au retour, il faut ré-appuyer sur « Démarrer la caméra » : un voyant qui
reste allumé dans une salle de classe est un problème en soi.</p>
<p>Visez le QRCode <strong>agrandi</strong> — un clic sur la vignette du bandeau de l'apprenant
l'ouvre en grand. La vignette elle-même est trop petite pour être lue, c'est voulu.</p>

<h4>Sur iPhone, une réserve</h4>
<p>L'application installée a un <strong>stockage propre, séparé de Safari</strong> : vous devrez
vous y reconnecter, et des corrections en attente dans Safari ne partiront pas depuis
l'application. Travaillez dans l'une ou dans l'autre, pas dans les deux.</p>
`
        }
    };

    const Aide = {

        FICHES,

        /**
         * À insérer dans un template. L'écouteur est délégué, posé une fois pour toutes.
         * Un « i » simple, pas le glyphe cerclé « ⓘ » : celui-ci porte déjà son cercle, et
         * dans la pastille ronde il en faisait deux, lus comme un bouton marche/arrêt.
         */
        icone(cle, libelle) {
            const titre = libelle || FICHES[cle]?.titre || 'Aide';
            return `<button type="button" class="aide-icone" data-aide="${cle}"
                            title="${titre.replace(/"/g, '&quot;')}" aria-label="${titre.replace(/"/g, '&quot;')}">i</button>`;
        },

        ouvrir(cle) {
            const fiche = FICHES[cle];
            if (!fiche) return;

            this._styler();
            this.fermer();
            const overlay = document.createElement('div');
            overlay.className = 'aide-overlay';
            overlay.innerHTML = `
                <div class="aide-contenu" role="dialog" aria-modal="true">
                    <div class="aide-entete">
                        <h3>${fiche.titre}</h3>
                        <button type="button" class="aide-fermer" data-aide-fermer>×</button>
                    </div>
                    <div class="aide-corps">${fiche.html}</div>
                </div>`;
            overlay.addEventListener('click', e => {
                if (e.target === overlay || e.target.hasAttribute('data-aide-fermer')) this.fermer();
            });
            document.body.appendChild(overlay);
            overlay.querySelector('[data-aide-fermer]').focus();
        },

        fermer() {
            document.querySelectorAll('.aide-overlay').forEach(o => o.remove());
        },

        /** Style posé une seule fois, à la première ouverture. */
        _styler() {
            if (document.getElementById('aide-style')) return;
            const style = document.createElement('style');
            style.id = 'aide-style';
            style.textContent = `
.aide-icone { display:inline-flex; align-items:center; justify-content:center;
    width:1.25rem; height:1.25rem; margin-left:0.4rem; padding:0; flex-shrink:0;
    border:none; border-radius:50%; background:#dbeafe; color:#1d4ed8;
    font:700 0.8rem/1 Georgia, 'Times New Roman', serif; font-style:normal;
    text-transform:none; letter-spacing:0; cursor:pointer; vertical-align:middle;
    transition:background .15s ease, color .15s ease; }
.aide-icone:hover, .aide-icone:focus-visible { background:#2563eb; color:#fff; outline:none; }
.aide-icone:focus-visible { box-shadow:0 0 0 2px #fff, 0 0 0 4px #2563eb; }
.aide-overlay { position:fixed; inset:0; z-index:30000; display:flex; align-items:center;
    justify-content:center; padding:1rem; background:rgba(15,23,42,.6); }
.aide-contenu { background:#fff; border-radius:12px; max-width:820px; width:100%;
    max-height:90vh; display:flex; flex-direction:column;
    box-shadow:0 20px 50px rgba(0,0,0,.35); }
.aide-entete { display:flex; align-items:center; justify-content:space-between;
    gap:1rem; padding:1rem 1.25rem; border-bottom:1px solid #e2e8f0; }
.aide-entete h3 { margin:0; font-size:1rem; color:#1b4f72; }
.aide-fermer { width:2rem; height:2rem; border:none; border-radius:50%; background:#e2e8f0;
    color:#334155; font-size:1.1rem; line-height:1; cursor:pointer; flex-shrink:0; }
.aide-fermer:hover { background:#cbd5e1; }
.aide-corps { padding:1rem 1.25rem 1.25rem; overflow-y:auto;
    font-size:0.92rem; line-height:1.55; color:#334155; }
.aide-corps h4 { margin:1.2rem 0 0.4rem; font-size:0.95rem; color:#1b4f72; }
.aide-corps h4:first-child { margin-top:0; }
.aide-corps p, .aide-corps ul, .aide-corps ol { margin:0.4rem 0; }
.aide-corps li { margin-bottom:0.25rem; }
.aide-table { width:100%; border-collapse:collapse; margin:0.6rem 0; font-size:0.85rem; }
.aide-table th, .aide-table td { border:1px solid #e2e8f0; padding:0.35rem 0.6rem; text-align:left; }
.aide-table th { background:#f1f5f9; font-weight:600; color:#334155; }
.aide-table td:first-child { white-space:nowrap; }
@media (max-width:520px) { .aide-corps { font-size:0.88rem; } .aide-table { font-size:0.78rem; }
    .aide-table td:first-child { white-space:normal; } }
`;
            document.head.appendChild(style);
        },

        /**
         * Délégation sur le document : les vues formateur se re-rendent entièrement à
         * chaque rafraîchissement, un écouteur par bouton serait perdu à chaque fois.
         */
        _brancher() {
            this._styler();
            document.addEventListener('click', e => {
                const bouton = e.target.closest?.('.aide-icone');
                if (bouton) {
                    e.preventDefault();
                    e.stopPropagation();
                    this.ouvrir(bouton.dataset.aide);
                }
            });
            document.addEventListener('keydown', e => {
                if (e.key === 'Escape') this.fermer();
            });
        }
    };

    window.Aide = Aide;
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', () => Aide._brancher());
    } else {
        Aide._brancher();
    }
})();
