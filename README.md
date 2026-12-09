# Export des signets X (Twitter)

Récupère **tous vos signets X** et les exporte en trois formats :

- une **page HTML** moderne, lisible hors ligne, avec recherche, filtres et mode sombre ;
- un **CSV**, qui s'ouvre directement dans Excel, LibreOffice ou Google Sheets ;
- un **JSON**, pour toute autre utilisation.

Pas besoin de clé API ni de compte développeur : le script tourne dans votre navigateur, sur votre session X déjà connectée, et rien n'est envoyé ailleurs.

Aperçu de la page générée (avec de fausses données) : [`apercu-exemple.html`](apercu-exemple.html).

## Installation (recommandée) : Tampermonkey

1. Installez l'extension **Tampermonkey** (ou Violentmonkey) dans Chrome, Firefox ou Edge.
2. Ouvrez ce lien : **[installer le script](https://raw.githubusercontent.com/MrP1xel/Twitter_bookmarks_export/main/x-bookmarks-export.user.js)**. Tampermonkey propose de l'installer : cliquez **Installer**.
   Les mises à jour publiées ici seront ensuite proposées automatiquement.

## Utilisation

1. Ouvrez **https://x.com/i/history** (la page des signets).
2. Un panneau apparaît en bas à gauche. Cliquez **▶ Démarrer**.
3. Laissez faire : la page défile toute seule, un écran à la fois, jusqu'au dernier signet.
   Quand X fait une pause dans le chargement, le script attend et relance tout seul (le panneau affiche un compte à rebours). Vous n'avez rien à faire.
4. À la fin, trois fichiers se téléchargent automatiquement : `x-signets-AAAA-MM-JJ.html`, `.csv` et `.json`.

**■ Arrêter** interrompt à tout moment. Les boutons **⬇ Page HTML**, **⬇ CSV** et **⬇ JSON** exportent ce qui a déjà été récupéré. **▶ Démarrer** reprend là où le script s'était arrêté.

### Sans rien installer : console du navigateur

1. Ouvrez **https://x.com/i/history**.
2. Appuyez sur **F12**, onglet **Console** (Chrome peut demander de taper `allow pasting` avant d'autoriser le collage).
3. Collez tout le contenu de [`x-bookmarks-export.user.js`](x-bookmarks-export.user.js), appuyez sur Entrée, puis cliquez **▶ Démarrer**.

## La page HTML

Double-cliquez sur le fichier `.html` pour l'ouvrir dans votre navigateur. Le texte marche hors ligne ; les images et vidéos sont chargées depuis les serveurs de X.

- les posts **à la suite, du plus récent au plus ancien**, avec un intertitre par mois ;
- auteur, date, texte avec liens, @mentions et #hashtags cliquables, images, vidéos, post cité ;
- **recherche** instantanée (touche `/`) ;
- **filtre par auteur** et case « Avec médias » ;
- **tri** : plus récents, plus anciens, ordre des signets, plus aimés, plus vus ;
- **mode clair / sombre** ;
- clic sur une image pour l'agrandir, ↗ pour ouvrir le post sur X.

## Contenu de l'export (CSV / JSON)

| Colonne | Contenu |
|---|---|
| url | lien direct vers le post |
| author_name / author_handle | auteur |
| created_at | date de publication (ISO) |
| text | texte complet, avec les liens complets (pas les liens raccourcis t.co) |
| likes, retweets, replies, views, bookmarks | compteurs, quand X les fournit (voir plus bas) |
| links | liens externes du post |
| media | images et vidéos |
| quoted_tweet | lien du post cité, le cas échéant |

Le CSV utilise le séparateur `;` et l'UTF-8 avec BOM : il s'ouvre proprement dans Excel en français.

## Bon à savoir

- Le panneau affiche « données complètes : X / Y ». Le script lit toujours le texte, les liens, les images, l'auteur et la date. Les compteurs (likes, vues…) ne sont présents que si le script a pu capter les données envoyées par X : sur la nouvelle page `/i/history`, ce n'est pas encore le cas. Pour aider à le corriger, tapez `__xbe.debug()` dans la console pendant un export et joignez le résultat à une *issue*.
- Fonctionne aussi dans un **dossier de signets** (X Premium) : ouvrez le dossier, puis cliquez Démarrer.
- Arrivé en bas de la liste, le script fait plusieurs relances espacées avant de conclure que c'est fini : la fin d'un export peut donc prendre quelques minutes.
- Si X change son site et que le panneau n'apparaît plus ou que le compteur reste à 0, ouvrez une *issue*.
