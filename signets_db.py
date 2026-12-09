#!/usr/bin/env python3
"""
Base de données des signets X (SQLite, un seul fichier).

  python3 signets_db.py import  x-signets-*.json      # ajoute / met à jour + télécharge les images
  python3 signets_db.py media                         # (re)télécharge les images manquantes
  python3 signets_db.py stats                         # résumé du contenu de la base
  python3 signets_db.py html    dossier_sortie        # reconstruit la page (images incluses, hors ligne)
  python3 signets_db.py json    signets.json          # reconstruit l'export JSON

Options communes : --db chemin/vers/signets.db (par défaut : signets.db à côté de ce script)
Aucune dépendance : uniquement la bibliothèque standard de Python 3.8+.
"""
import argparse
import concurrent.futures as cf
import glob
import hashlib
import json
import mimetypes
import os
import re
import sqlite3
import sys
import time
import urllib.parse
import urllib.request
from datetime import datetime, timezone

HERE = os.path.dirname(os.path.abspath(__file__))
DEFAULT_DB = os.path.join(HERE, 'signets.db')
USERSCRIPT = os.path.join(HERE, 'x-bookmarks-export.user.js')
UA = 'Mozilla/5.0 (X11; Linux x86_64) signets-db/1.0'

SCHEMA = """
PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS imports (
  id          INTEGER PRIMARY KEY,
  file        TEXT NOT NULL,
  imported_at TEXT NOT NULL,
  count       INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS authors (
  handle      TEXT PRIMARY KEY,
  name        TEXT,
  avatar_url  TEXT,
  avatar      BLOB,
  avatar_mime TEXT
);
CREATE TABLE IF NOT EXISTS tweets (
  id            TEXT PRIMARY KEY,
  url           TEXT NOT NULL,
  author_handle TEXT REFERENCES authors(handle),
  created_at    TEXT,
  text          TEXT,
  lang          TEXT,
  likes         INTEGER, retweets INTEGER, replies INTEGER, quotes INTEGER, bookmarks INTEGER, views INTEGER,
  quoted_url    TEXT, quoted_author_handle TEXT, quoted_author_name TEXT, quoted_text TEXT,
  source        TEXT,             -- 'api' (données complètes) ou 'page' (lu à l'écran)
  rank          INTEGER,          -- position dans la liste des signets lors du dernier import
  first_import  INTEGER REFERENCES imports(id),
  last_import   INTEGER REFERENCES imports(id),
  raw_json      TEXT              -- l'objet exporté tel quel, pour ne rien perdre
);
CREATE TABLE IF NOT EXISTS links (
  tweet_id TEXT REFERENCES tweets(id) ON DELETE CASCADE,
  position INTEGER,
  url      TEXT,
  PRIMARY KEY (tweet_id, position)
);
CREATE TABLE IF NOT EXISTS media (
  id         INTEGER PRIMARY KEY,
  tweet_id   TEXT REFERENCES tweets(id) ON DELETE CASCADE,
  role       TEXT NOT NULL DEFAULT 'post',   -- 'post' ou 'quote' (média du post cité)
  position   INTEGER,
  kind       TEXT,                           -- 'image' ou 'video'
  url        TEXT NOT NULL,                  -- URL d'origine sur X
  mime       TEXT,
  data       BLOB,                           -- le fichier lui-même
  size       INTEGER,
  sha256     TEXT,
  fetched_at TEXT,
  error      TEXT,
  UNIQUE (tweet_id, role, url)
);
CREATE INDEX IF NOT EXISTS tweets_created ON tweets(created_at);
CREATE INDEX IF NOT EXISTS tweets_author  ON tweets(author_handle);
"""

COUNTERS = ('likes', 'retweets', 'replies', 'quotes', 'bookmarks', 'views')


def now():
    return datetime.now(timezone.utc).isoformat(timespec='seconds')


def connect(path):
    db = sqlite3.connect(path)
    db.row_factory = sqlite3.Row
    db.executescript(SCHEMA)
    return db


def is_video(url):
    return bool(re.search(r'\.mp4(\?|$)', url or '', re.I))


def best_image_url(url, quality):
    """Demande à X la version 'large' (ou 'orig') d'une image au lieu de la miniature affichée."""
    if 'pbs.twimg.com/media/' not in url:
        return url
    p = urllib.parse.urlsplit(url)
    q = dict(urllib.parse.parse_qsl(p.query))
    path = p.path
    m = re.match(r'(.*)\.(jpg|jpeg|png|webp)$', path)
    if m:  # ancien format .../ID.jpg -> ?format=jpg
        path, q['format'] = m.group(1), m.group(2)
    q.setdefault('format', 'jpg')
    q['name'] = quality
    return urllib.parse.urlunsplit((p.scheme, p.netloc, path, urllib.parse.urlencode(q), ''))


# ------------------------------------------------------------------ import
def upsert_tweet(db, t, import_id, rank):
    old = db.execute('SELECT * FROM tweets WHERE id = ?', (t['id'],)).fetchone()
    old = dict(old) if old else {}
    new_src = t.get('source') or 'page'
    keep_old_text = old.get('source') == 'api' and new_src != 'api'

    def pick(field, value):
        if keep_old_text and field in ('text', 'created_at'):
            return old.get(field)
        return value if value not in (None, '') else old.get(field)

    handle = t.get('author_handle') or ''
    a = db.execute('SELECT * FROM authors WHERE handle = ?', (handle,)).fetchone()
    db.execute(
        'INSERT INTO authors(handle, name, avatar_url) VALUES (?,?,?) '
        'ON CONFLICT(handle) DO UPDATE SET name = COALESCE(NULLIF(excluded.name, ""), name), '
        'avatar_url = COALESCE(NULLIF(excluded.avatar_url, ""), avatar_url), '
        'avatar = CASE WHEN NULLIF(excluded.avatar_url, "") IS NOT NULL AND excluded.avatar_url IS NOT avatar_url '
        '              THEN NULL ELSE avatar END',
        (handle, t.get('author_name') or (a['name'] if a else ''), t.get('author_avatar') or None))

    q = t.get('quoted_tweet') or {}
    row = {
        'id': t['id'], 'url': t.get('url'), 'author_handle': handle,
        'created_at': pick('created_at', t.get('created_at')),
        'text': pick('text', t.get('text')),
        'lang': pick('lang', t.get('lang')),
        **{c: pick(c, t.get(c)) for c in COUNTERS},
        'quoted_url': pick('quoted_url', q.get('url')),
        'quoted_author_handle': pick('quoted_author_handle', q.get('author_handle')),
        'quoted_author_name': pick('quoted_author_name', q.get('author_name')),
        'quoted_text': pick('quoted_text', q.get('text')),
        'source': 'api' if 'api' in (new_src, old.get('source')) else 'page',
        'rank': rank,
        'first_import': old.get('first_import') or import_id,
        'last_import': import_id,
        'raw_json': old.get('raw_json') if keep_old_text else json.dumps(t, ensure_ascii=False),
    }
    cols = ', '.join(row)
    db.execute(f'INSERT OR REPLACE INTO tweets({cols}) VALUES ({", ".join("?" * len(row))})', list(row.values()))

    if not keep_old_text:
        if t.get('links') is not None:
            db.execute('DELETE FROM links WHERE tweet_id = ?', (t['id'],))
            db.executemany('INSERT INTO links VALUES (?,?,?)', [(t['id'], i, u) for i, u in enumerate(t['links'])])
        for role, urls in (('post', t.get('media') or []), ('quote', q.get('media') or [])):
            if not urls:
                continue
            db.execute(f'DELETE FROM media WHERE tweet_id = ? AND role = ? AND url NOT IN ({",".join("?" * len(urls))})',
                       (t['id'], role, *urls))
            for i, u in enumerate(urls):
                db.execute('INSERT INTO media(tweet_id, role, position, kind, url) VALUES (?,?,?,?,?) '
                           'ON CONFLICT(tweet_id, role, url) DO UPDATE SET position = excluded.position',
                           (t['id'], role, i, 'video' if is_video(u) else 'image', u))
    return not old


def cmd_import(db, args):
    # (Windows ne développe pas les * : on le fait ici)
    paths = {os.path.abspath(p) for f in args.files for p in (glob.glob(os.path.expanduser(f)) or [f])}
    missing = [p for p in paths if not os.path.exists(p)]
    if missing:
        sys.exit('Fichier introuvable : ' + ', '.join(missing))
    files = sorted(paths, key=os.path.getmtime)  # du plus ancien au plus récent
    for f in files:
        with open(f, encoding='utf-8') as fh:
            items = json.load(fh)
        if not isinstance(items, list):
            print(f'  ! {f} : ce n\'est pas un export de signets, ignoré'); continue
        cur = db.execute('INSERT INTO imports(file, imported_at, count) VALUES (?,?,?)',
                         (os.path.abspath(f), now(), len(items)))
        added = sum(upsert_tweet(db, t, cur.lastrowid, i) for i, t in enumerate(items) if t.get('id'))
        db.commit()
        print(f'  {os.path.basename(f)} : {len(items)} signets lus, {added} nouveaux')
    total = db.execute('SELECT COUNT(*) FROM tweets').fetchone()[0]
    print(f'Base : {total} signets au total.')
    if not args.no_media:
        cmd_media(db, args)


# ------------------------------------------------------------------ téléchargement des médias
def fetch(url, tries=3):
    for k in range(tries):
        try:
            req = urllib.request.Request(url, headers={'User-Agent': UA})
            with urllib.request.urlopen(req, timeout=60) as r:
                return r.read(), (r.headers.get('Content-Type') or '').split(';')[0] or None
        except urllib.error.HTTPError as e:
            if e.code in (403, 404, 410):
                raise
            err = e
        except Exception as e:  # réseau
            err = e
        time.sleep(1.5 * (k + 1))
    raise err


def cmd_media(db, args):
    quality = 'orig' if getattr(args, 'orig', False) else 'large'
    where = 'data IS NULL' + ('' if getattr(args, 'retry', False) else ' AND error IS NULL')
    if not getattr(args, 'videos', False):
        where += " AND kind = 'image'"
    todo = db.execute(f'SELECT id, url, kind FROM media WHERE {where}').fetchall()
    avatars = db.execute("SELECT handle, avatar_url FROM authors WHERE avatar IS NULL AND avatar_url IS NOT NULL AND avatar_url != ''").fetchall()
    if not todo and not avatars:
        print('Médias : tout est déjà en base.'); return
    print(f'Téléchargement de {len(todo)} médias et {len(avatars)} avatars…')

    def job(row):
        url = best_image_url(row['url'], quality) if row['kind'] == 'image' else row['url']
        try:
            data, mime = fetch(url)
            return row['id'], data, mime, None
        except Exception as e:
            # la version 'large' n'existe pas toujours : on retente avec l'URL d'origine
            if url != row['url']:
                try:
                    data, mime = fetch(row['url'])
                    return row['id'], data, mime, None
                except Exception as e2:
                    e = e2
            return row['id'], None, None, f'{type(e).__name__}: {e}'

    done = errors = 0
    with cf.ThreadPoolExecutor(max_workers=6) as pool:
        for mid, data, mime, error in pool.map(job, todo):
            if data:
                db.execute('UPDATE media SET data=?, mime=?, size=?, sha256=?, fetched_at=?, error=NULL WHERE id=?',
                           (data, mime, len(data), hashlib.sha256(data).hexdigest(), now(), mid))
                done += 1
            else:
                db.execute('UPDATE media SET error=?, fetched_at=? WHERE id=?', (error, now(), mid))
                errors += 1
            if (done + errors) % 25 == 0:
                db.commit(); print(f'  {done + errors}/{len(todo)}')
        for a in avatars:
            try:
                data, mime = fetch(a['avatar_url'].replace('_normal', '_bigger'))
                db.execute('UPDATE authors SET avatar=?, avatar_mime=? WHERE handle=?', (data, mime, a['handle']))
            except Exception:
                pass
    db.commit()
    print(f'Médias : {done} enregistrés' + (f', {errors} en échec (relancer avec : media --retry)' if errors else '') + '.')


# ------------------------------------------------------------------ reconstruction
def load_items(db, media_path=None):
    """Reconstruit la liste des signets au format de l'export du navigateur.
    media_path(row) -> chemin local à utiliser à la place de l'URL d'origine (export HTML)."""
    out = []
    rows = db.execute('SELECT t.*, a.name AS author_name, a.avatar_url, a.avatar IS NOT NULL AS has_avatar '
                      'FROM tweets t LEFT JOIN authors a ON a.handle = t.author_handle '
                      'ORDER BY t.last_import DESC, t.rank ASC').fetchall()
    for r in rows:
        media = {'post': [], 'quote': []}
        for m in db.execute('SELECT id, role, url, kind, mime, sha256, data IS NOT NULL AS ok FROM media '
                            'WHERE tweet_id = ? ORDER BY role, position', (r['id'],)):
            media[m['role']].append(media_path(m) if (media_path and m['ok']) else m['url'])
        links = [l['url'] for l in db.execute('SELECT url FROM links WHERE tweet_id = ? ORDER BY position', (r['id'],))]
        item = {
            'id': r['id'], 'url': r['url'],
            'author_name': r['author_name'] or '', 'author_handle': r['author_handle'] or '',
            'author_avatar': (media_path({'avatar': r['author_handle']}) if (media_path and r['has_avatar']) else r['avatar_url']) or '',
            'created_at': r['created_at'] or '', 'text': r['text'] or '', 'lang': r['lang'] or '',
            **{c: r[c] for c in COUNTERS},
            'links': links, 'media': media['post'],
            'quoted_tweet': {'url': r['quoted_url'], 'author_name': r['quoted_author_name'],
                             'author_handle': r['quoted_author_handle'], 'text': r['quoted_text'],
                             'media': media['quote']} if r['quoted_url'] else None,
            'source': r['source'],
        }
        out.append(item)
    return out


def cmd_json(db, args):
    items = load_items(db)
    with open(args.out, 'w', encoding='utf-8') as fh:
        json.dump(items, fh, ensure_ascii=False, indent=2)
    print(f'{len(items)} signets écrits dans {args.out}')


def viewer_parts():
    """Récupère le code de la page (CSS + JS) dans le script navigateur, pour avoir exactement la même page."""
    src = open(USERSCRIPT, encoding='utf-8').read()
    css = re.search(r'const VIEWER_CSS = `(.*?)`;', src, re.S).group(1)
    js = re.search(r'(  function viewerApp\(\) \{.*?\n  \})\n', src, re.S).group(1)
    return css, js


def ext_for(mime, default):
    ext = mimetypes.guess_extension(mime or '') or default
    return '.jpg' if ext in ('.jpe', '.jpeg') else ext


def cmd_html(db, args):
    out = args.out
    os.makedirs(os.path.join(out, 'media'), exist_ok=True)
    written = {}

    def media_path(m):
        if 'avatar' in m:  # avatar d'un auteur
            a = db.execute('SELECT avatar, avatar_mime FROM authors WHERE handle = ?', (m['avatar'],)).fetchone()
            name = 'avatar-' + re.sub(r'\W', '_', m['avatar']) + ext_for(a['avatar_mime'], '.jpg')
            data = a['avatar']
        else:
            name = m['sha256'][:20] + ext_for(m['mime'], '.mp4' if m['kind'] == 'video' else '.jpg')
            data = None if name in written else db.execute('SELECT data FROM media WHERE id = ?', (m['id'],)).fetchone()[0]
        if name not in written:
            with open(os.path.join(out, 'media', name), 'wb') as fh:
                fh.write(data)
            written[name] = True
        return 'media/' + name

    items = load_items(db, media_path)
    css, js = viewer_parts()
    data = json.dumps(items, ensure_ascii=False).replace('<', '\\u003c')
    date = datetime.now().strftime('%d/%m/%Y')
    html = (
        '<!DOCTYPE html>\n<html lang="fr"><head><meta charset="utf-8">'
        '<meta name="viewport" content="width=device-width,initial-scale=1">'
        f'<title>Mes signets X — {date}</title><style>{css}</style></head><body>'
        '<div class="top"><div class="wrap">'
        '<div class="head"><div class="logo">🔖</div><div><h1>Mes signets X</h1><div id="summary"></div></div>'
        '<button id="theme" title="Changer de thème"></button></div>'
        '<div class="tools"><input id="q" type="search" placeholder="Rechercher dans le texte, un auteur…  ( / )">'
        '<select id="author"><option value="">Tous les auteurs</option></select>'
        '<select id="sort"><option value="recent" selected>Plus récents d\'abord</option><option value="old">Plus anciens d\'abord</option>'
        '<option value="saved">Ordre des signets</option><option value="likes">Plus aimés</option><option value="views">Plus vus</option></select>'
        '<label class="chk"><input id="media" type="checkbox"> Avec médias</label><span id="count"></span></div>'
        '</div></div>'
        '<main class="wrap"><div id="grid"></div><div id="empty" hidden>Aucun signet ne correspond.</div><div id="sentinel"></div></main>'
        '<div id="lightbox" hidden><img alt=""></div>'
        f'<script type="application/json" id="data">{data}</script>'
        f'<script>({js.strip()})();</script></body></html>')
    with open(os.path.join(out, 'index.html'), 'w', encoding='utf-8') as fh:
        fh.write(html)
    print(f'{len(items)} signets et {len(written)} fichiers médias écrits dans {out}/ (ouvrez index.html)')


def cmd_stats(db, args):
    one = lambda sql: db.execute(sql).fetchone()[0]
    api = one("SELECT COUNT(*) FROM tweets WHERE source = 'api'")
    print(f"Signets          : {one('SELECT COUNT(*) FROM tweets')}  (données complètes : {api})")
    print(f"Auteurs          : {one('SELECT COUNT(*) FROM authors')}")
    print(f"Période          : {one('SELECT MIN(created_at) FROM tweets')[:10]} → {one('SELECT MAX(created_at) FROM tweets')[:10]}")
    print(f"Médias           : {one('SELECT COUNT(*) FROM media')} "
          f"(en base : {one('SELECT COUNT(*) FROM media WHERE data IS NOT NULL')}, "
          f"échecs : {one('SELECT COUNT(*) FROM media WHERE error IS NOT NULL AND data IS NULL')}, "
          f"{(one('SELECT COALESCE(SUM(size),0) FROM media') or 0) / 1e6:.1f} Mo)")
    print(f"Imports          : {one('SELECT COUNT(*) FROM imports')}")


def main():
    p = argparse.ArgumentParser(description='Base de données SQLite des signets X')
    p.add_argument('--db', default=DEFAULT_DB, help='fichier de base (défaut : signets.db à côté du script)')
    sub = p.add_subparsers(dest='cmd', required=True)
    s = sub.add_parser('import', help='importer un ou plusieurs exports JSON')
    s.add_argument('files', nargs='+')
    s.add_argument('--no-media', action='store_true', help='ne pas télécharger les images')
    s.add_argument('--videos', action='store_true', help='télécharger aussi les vidéos (volumineux)')
    s.add_argument('--orig', action='store_true', help='images en taille originale (plus lourd)')
    s = sub.add_parser('media', help='télécharger les médias manquants')
    s.add_argument('--videos', action='store_true')
    s.add_argument('--orig', action='store_true')
    s.add_argument('--retry', action='store_true', help='retenter les médias en échec')
    s = sub.add_parser('html', help='reconstruire la page HTML (avec les images) dans un dossier')
    s.add_argument('out')
    s = sub.add_parser('json', help='reconstruire l\'export JSON')
    s.add_argument('out')
    sub.add_parser('stats', help='résumé de la base')
    args = p.parse_args()
    db = connect(args.db)
    {'import': cmd_import, 'media': cmd_media, 'html': cmd_html, 'json': cmd_json, 'stats': cmd_stats}[args.cmd](db, args)


if __name__ == '__main__':
    sys.exit(main())
