# Export des signets X (Twitter)

Récupère **tous vos signets X** et les exporte en trois formats :

- une **page HTML** moderne, lisible hors ligne, avec recherche, filtres et mode sombre ;
- un **CSV**, qui s'ouvre directement dans Excel, LibreOffice ou Google Sheets ;
- un **JSON**, pour toute autre utilisation.

Pas besoin de clé API ni de compte développeur : le script tourne dans votre navigateur, sur votre session X déjà connectée, et rien n'est envoyé ailleurs.

Aperçu de la page générée (avec de fausses données) : [`apercu-exemple.html`](apercu-exemple.html).

## Tuto : récupérer tous ses signets, pas à pas

### Étape 1 : installer le script (une seule fois)

1. Installez l'extension **Tampermonkey** dans votre navigateur (Chrome, Firefox ou Edge), depuis la boutique d'extensions.
2. Cliquez sur **[installer le script](https://raw.githubusercontent.com/MrP1xel/Twitter_bookmarks_export/main/x-bookmarks-export.user.js)**, puis sur **Installer** (ou **Mettre à jour**) dans la page que Tampermonkey ouvre.
3. Sur Chrome et Edge uniquement : dans `chrome://extensions`, ouvrez les **Détails** de Tampermonkey et activez **Autoriser les scripts utilisateur** (ou le **mode développeur**). Sans ça, le script ne se lance pas.

### Étape 2 : récupérer l'outil de base de données (une seule fois)

Téléchargez ce dépôt : bouton vert **Code** → **Download ZIP**, puis décompressez-le. Ou, en ligne de commande :

```bash
git clone https://github.com/MrP1xel/Twitter_bookmarks_export.git
```

Vous obtenez un dossier `Twitter_bookmarks_export` qui contient `signets_db.py`.

### Étape 3 : exporter les signets depuis X

1. Connectez-vous à X, puis ouvrez **https://x.com/i/history**.
2. Dans le panneau en bas à gauche, cliquez **▶ Démarrer**.
3. **Laissez l'onglet ouvert, de préférence au premier plan, et ne touchez à rien.** La page défile toute seule.
   - Si X fait une pause ou affiche « Un problème est survenu », le script réessaie tout seul.
   - Si X impose sa **limite de chargement** (fréquent si vous avez fait plusieurs exports dans la journée), le panneau affiche « Limite de X atteinte… Reprise automatique à 15:42 » : le script attend l'heure indiquée, jusqu'à 15 minutes, puis repart tout seul.
4. Quand le panneau affiche **« Terminé ✔ »**, trois fichiers sont dans vos téléchargements : `x-signets-AAAA-MM-JJ.json`, `.csv` et `.html`. Arrivé en bas de la liste, le script fait encore plusieurs relances avant de conclure : comptez quelques minutes de plus.

> 💡 Les signets déjà récupérés sont **mémorisés dans le navigateur** : si vous fermez ou rechargez la page, rouvrez https://x.com/i/history et cliquez **▶ Démarrer**, le script complète la liste au lieu de repartir de zéro. Le lien **↺ Repartir de zéro** du panneau efface cette mémoire.

> 💡 **Pour être sûr de ne rien rater, faites deux ou trois exports à quelques minutes d'intervalle.** X ne renvoie pas toujours exactement la même liste ; la base de données (étape 4) fusionne tous les exports sans créer de doublons.

### Étape 4 : tout ranger dans la base (avec les images)

Ouvrez un terminal dans le dossier `Twitter_bookmarks_export`, puis lancez :

```bash
python3 signets_db.py import ~/Téléchargements/x-signets-*.json
```

(Remplacez `~/Téléchargements` par votre dossier de téléchargements, par exemple `~/Downloads`. Sous Windows, utilisez `python` au lieu de `python3`.)

Le script importe tous les exports, fusionne les doublons, télécharge les images et affiche le total. Vos signets et leurs images sont maintenant dans le fichier `signets.db`.

### Étape 5 : consulter vos signets

```bash
python3 signets_db.py html ma-page
```

Ouvrez `ma-page/index.html` dans votre navigateur : tous vos signets, du plus récent au plus ancien, avec les images, même sans connexion.

### Les fois suivantes

Refaites seulement les étapes **3, 4 et 5**. Les nouveaux signets s'ajoutent à la base ; ceux que vous avez retirés de X y restent.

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

## Base de données (SQLite) : tout garder, images comprises

`signets_db.py` range vos exports dans une base **SQLite** (un seul fichier `signets.db`), avec toutes les informations et **les images elles-mêmes**. Vous pouvez ensuite reconstruire la liste à tout moment, même si les posts disparaissent de X.

Il faut seulement Python 3 (déjà présent sur Linux et macOS), sans rien installer d'autre.

```bash
# 1. importer un ou plusieurs exports (les doublons sont fusionnés) + télécharger les images
python3 signets_db.py import ~/Téléchargements/x-signets-*.json

# 2. reconstruire la page, avec les images, lisible entièrement hors ligne
python3 signets_db.py html ma-page        # puis ouvrir ma-page/index.html

# 3. reconstruire l'export JSON
python3 signets_db.py json signets.json

# résumé du contenu de la base
python3 signets_db.py stats
```

Réimporter un nouvel export ne crée pas de doublons : les nouveaux signets sont ajoutés, les autres mis à jour, et les signets retirés entre-temps restent dans la base.

Options utiles :

| Option | Effet |
|---|---|
| `--db chemin/signets.db` | choisir le fichier de base (par défaut : `signets.db` à côté du script) |
| `import --videos` / `media --videos` | télécharger aussi les vidéos (volumineux) |
| `import --orig` | images en taille originale au lieu de « large » (jusqu'à 2048 px) |
| `import --no-media` | ne pas télécharger les images |
| `media --retry` | retenter les images qui avaient échoué |

Tables de la base :

| Table | Contenu |
|---|---|
| `tweets` | un signet par ligne : texte, date, auteur, compteurs, post cité, ordre dans la liste, export d'origine complet (`raw_json`) |
| `authors` | nom, identifiant @ et avatar (image) des auteurs |
| `media` | images et vidéos : URL d'origine, type, **fichier en binaire** (`data`), taille, empreinte SHA-256 |
| `links` | liens externes de chaque post |
| `imports` | historique des imports (fichier, date, nombre) |

La base s'ouvre aussi avec n'importe quel outil SQLite, par exemple [DB Browser for SQLite](https://sqlitebrowser.org/).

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
| media | images et vidéos (aperçu des vidéos quand le post est lu à l'écran) |
| quoted_tweet | lien du post cité, le cas échéant |

Le CSV utilise le séparateur `;` et l'UTF-8 avec BOM : il s'ouvre proprement dans Excel en français.

## Bon à savoir

- Le panneau affiche « données complètes : X / Y ». Le script lit toujours le texte, les liens, les images, l'auteur et la date. Les compteurs (likes, vues…) ne sont présents que si le script a pu capter les données envoyées par X : sur la nouvelle page `/i/history`, ce n'est pas encore le cas. Pour aider à le corriger, tapez `__xbe.debug()` dans la console pendant un export et joignez le résultat à une *issue*.
- Fonctionne aussi dans un **dossier de signets** (X Premium) : ouvrez le dossier, puis cliquez Démarrer.
- Arrivé en bas de la liste, le script fait plusieurs relances espacées avant de conclure que c'est fini : la fin d'un export peut donc prendre quelques minutes.
- Si X change son site et que le panneau n'apparaît plus ou que le compteur reste à 0, ouvrez une *issue*.
