// ==UserScript==
// @name         X Bookmarks Exporter
// @namespace    local.x-bookmarks-exporter
// @version      1.5
// @description  Exporte tous vos signets X/Twitter en page HTML, CSV et JSON (défilement automatique)
// @match        https://x.com/*
// @match        https://twitter.com/*
// @run-at       document-start
// @grant        none
// @sandbox      raw
// @inject-into  page
// @homepageURL  https://github.com/MrP1xel/Twitter_bookmarks_export
// @updateURL    https://raw.githubusercontent.com/MrP1xel/Twitter_bookmarks_export/main/x-bookmarks-export.user.js
// @downloadURL  https://raw.githubusercontent.com/MrP1xel/Twitter_bookmarks_export/main/x-bookmarks-export.user.js
// ==/UserScript==

/*
 * Deux façons de l'utiliser :
 *  1) Tampermonkey / Violentmonkey : installer ce fichier, ouvrir https://x.com/i/history,
 *     cliquer « Démarrer » dans le panneau en bas à gauche.
 *  2) Console du navigateur (F12) : ouvrir https://x.com/i/history, coller tout ce fichier
 *     dans l'onglet Console, Entrée, puis cliquer « Démarrer ».
 *
 * Rien n'est envoyé nulle part : le script lit les réponses que X envoie déjà à votre
 * navigateur pendant que la page défile, puis génère les fichiers localement.
 */
(function () {
  'use strict';

  if (window.__xbe) { window.__xbe.show(); return; }

  const startedEarly = document.readyState === 'loading'; // true = userscript au chargement
  const store = new Map(); // id -> tweet (ordre = ordre des signets)

  // Mémorisation dans le navigateur : un rechargement de la page ne fait rien perdre,
  // et « Démarrer » complète la liste déjà récupérée.
  const SAVE_KEY = 'xbe-signets-v1';
  let dirty = false;
  const storeSet = store.set.bind(store);
  store.set = (k, v) => { dirty = true; return storeSet(k, v); };
  try {
    const saved = JSON.parse(localStorage.getItem(SAVE_KEY) || '[]');
    saved.forEach((t) => t && t.id && storeSet(t.id, t));
  } catch (e) { /* rien de sauvegardé */ }
  function persist(force) {
    if (!dirty && !force) return;
    dirty = false;
    try { localStorage.setItem(SAVE_KEY, JSON.stringify([...store.values()])); } catch (e) { /* stockage plein : tant pis */ }
  }
  addEventListener('beforeunload', () => persist());
  const stats = { ops: new Set() }; // diagnostic
  const state = { running: false, stopReq: false, status: 'Prêt', forceShow: !startedEarly };
  if (store.size) state.status = 'Signets mémorisés. Cliquez Démarrer pour compléter la liste.';
  // Page des signets : x.com/i/history (nouvelle adresse) ou x.com/i/bookmarks (ancienne)
  const BOOKMARK_PAGE = /^\/i\/(history|bookmarks)/;
  const BOOKMARK_API = /\/graphql\/[^/?]+\/Bookmark/i; // Bookmarks, BookmarkFolderTimeline, BookmarkSearchTimeline
  const onBookmarkPage = () => BOOKMARK_PAGE.test(location.pathname);
  // Si X renomme sa requête, on capte quand même toute réponse GraphQL reçue sur la page des signets
  // Sur la page des signets, on examine toute réponse JSON (la détection des posts est générique)
  const isBookmarkRequest = (url) => BOOKMARK_API.test(url) || (onBookmarkPage() && !/\.(js|css|png|jpe?g|gif|webp|svg|mp4|woff2?)(\?|$)/i.test(url));
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  // ---------------------------------------------------------------- Parsing API
  function walk(o, fn) {
    if (!o || typeof o !== 'object') return;
    if (fn(o) === false) return;
    for (const k in o) walk(o[k], fn);
  }

  function parseTweet(r) {
    if (!r) return null;
    if (r.tweet && (r.__typename === 'TweetWithVisibilityResults' || !r.legacy)) r = r.tweet;
    if (!r.legacy) return null; // tweet supprimé / indisponible
    const L = r.legacy;
    const u = (r.core && r.core.user_results && r.core.user_results.result) || {};
    const handle = (u.core && u.core.screen_name) || (u.legacy && u.legacy.screen_name) || '';
    const name = (u.core && u.core.name) || (u.legacy && u.legacy.name) || '';
    const id = r.rest_id || L.id_str;

    const note = r.note_tweet && r.note_tweet.note_tweet_results && r.note_tweet.note_tweet_results.result;
    let text = (note && note.text) || L.full_text || '';
    const urlEntities = ((note && note.entity_set && note.entity_set.urls) || []).concat((L.entities && L.entities.urls) || []);
    for (const e of urlEntities) if (e.url && e.expanded_url) text = text.split(e.url).join(e.expanded_url);

    const mediaList = (L.extended_entities && L.extended_entities.media) || (L.entities && L.entities.media) || [];
    for (const m of mediaList) if (m.url) text = text.split(m.url).join('').trim();
    const media = mediaList.map((m) => {
      if (m.type === 'photo') return m.media_url_https + '?name=orig';
      const best = ((m.video_info && m.video_info.variants) || [])
        .filter((v) => v.content_type === 'video/mp4')
        .sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0))[0];
      return best ? best.url : m.media_url_https;
    });

    const links = [...new Set(urlEntities.map((e) => e.expanded_url).filter(Boolean))];
    const q = parseTweet(r.quoted_status_result && r.quoted_status_result.result);

    return {
      id,
      url: `https://x.com/${handle || 'i/web'}/status/${id}`,
      author_name: name,
      author_handle: handle,
      author_avatar: (u.avatar && u.avatar.image_url) || (u.legacy && u.legacy.profile_image_url_https) || '',
      created_at: L.created_at ? new Date(L.created_at).toISOString() : '',
      text,
      lang: L.lang || '',
      likes: L.favorite_count ?? null,
      retweets: L.retweet_count ?? null,
      replies: L.reply_count ?? null,
      quotes: L.quote_count ?? null,
      bookmarks: L.bookmark_count ?? null,
      views: r.views && r.views.count ? Number(r.views.count) : null,
      links,
      media,
      quoted_tweet: q ? { url: q.url, author_name: q.author_name, author_handle: q.author_handle, text: q.text, media: q.media } : null,
      source: 'api',
    };
  }

  function handlePayload(json) {
    let added = 0;
    walk(json, (node) => {
      // pubs
      if (node.promotedMetadata || (typeof node.entryId === 'string' && /^promoted/i.test(node.entryId))) return false;
      // tout objet qui ressemble à un post, quel que soit le format de la réponse
      const looksLikeTweet = node.rest_id && node.legacy && (node.legacy.full_text != null || node.legacy.created_at);
      const wrapped = node.__typename === 'TweetWithVisibilityResults' && node.tweet;
      if (looksLikeTweet || wrapped) {
        const t = parseTweet(node);
        if (t && t.id) {
          if (!store.has(t.id)) added++;
          store.set(t.id, Object.assign({}, store.get(t.id), t));
        }
        return false; // ne pas compter le post cité comme un signet
      }
      return true;
    });
    if (added) updateUI();
  }

  // ---------------------------------------------------------------- Interception réseau
  // Limite de chargement de X : quand elle est atteinte, X renvoie une erreur 429
  // et indique l'heure de levée dans l'en-tête x-rate-limit-reset.
  const rateLimit = { until: 0 };
  function checkLimit(url, status, header) {
    if (!/\/graphql\/|\/i\/api\//.test(String(url))) return;
    const reset = Number(header('x-rate-limit-reset')) * 1000;
    const remaining = header('x-rate-limit-remaining');
    if (status === 429 || remaining === '0') {
      rateLimit.until = Math.max(rateLimit.until, reset > Date.now() ? reset + 5000 : Date.now() + 15 * 60000);
    }
  }
  const XO = XMLHttpRequest.prototype.open;
  const XS = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (method, url) {
    this.__xbeUrl = String(url);
    return XO.apply(this, arguments);
  };
  XMLHttpRequest.prototype.send = function () {
    if (isBookmarkRequest(this.__xbeUrl || '')) {
      this.addEventListener('load', function () {
        try { checkLimit(this.__xbeUrl, this.status, (h) => this.getResponseHeader(h)); } catch (e) { /* ignore */ }
        try {
          onApiJson(this.__xbeUrl, this.responseType === 'json' ? this.response : JSON.parse(this.responseText));
        } catch (e) { /* ignore */ }
      });
    }
    return XS.apply(this, arguments);
  };
  const opName = (url) => { const m = String(url).match(/\/graphql\/[^/?]+\/([^/?]+)/); return m ? m[1] : ''; };
  function onApiJson(url, json) {
    if (!isBookmarkRequest(url)) return;
    if (stats.ops.size < 40) stats.ops.add(opName(url) || String(url).split('?')[0].slice(-60));
    try { handlePayload(json); } catch (e) { /* ignore */ }
  }
  const RJ = Response.prototype.json;
  Response.prototype.json = function () {
    const url = this.url;
    try { checkLimit(url, this.status, (h) => this.headers.get(h)); } catch (e) { /* ignore */ }
    return RJ.apply(this, arguments).then((j) => { if (!this.__xbeSeen) { this.__xbeSeen = 1; onApiJson(url, j); } return j; });
  };
  const RT = Response.prototype.text;
  Response.prototype.text = function () {
    const url = this.url;
    return RT.apply(this, arguments).then((txt) => {
      if (!this.__xbeSeen && isBookmarkRequest(url) && /^\s*[[{]/.test(txt)) { this.__xbeSeen = 1; try { onApiJson(url, JSON.parse(txt)); } catch (e) { /* ignore */ } }
      return txt;
    });
  };
  const F = window.fetch;
  window.fetch = function (input) {
    const p = F.apply(window, arguments);
    try {
      const url = typeof input === 'string' ? input : (input && input.url) || String(input);
      if (isBookmarkRequest(url)) {
        p.then((res) => {
          checkLimit(url, res.status, (h) => res.headers.get(h));
          if (!/json/i.test(res.headers.get('content-type') || '')) return;
          return RT.call(res.clone()).then((txt) => { if (!res.__xbeSeen) onApiJson(url, JSON.parse(txt)); });
        }).catch(() => {});
      }
    } catch (e) { /* ignore */ }
    return p;
  };

  // ---------------------------------------------------------------- Secours : lecture de la page
  // X découpe les liens en morceaux (dont certains masqués) : on reconstruit le texte proprement
  function readText(root) {
    let out = '';
    const links = [];
    (function visit(n) {
      for (const c of n.childNodes) {
        if (c.nodeType === 3) out += c.nodeValue;
        else if (c.nodeName === 'IMG') out += c.alt || '';
        else if (c.nodeName === 'BR') out += '\n';
        else if (c.nodeName === 'A') {
          const t = (c.textContent || '').replace(/\s+/g, '');
          if (/^https?:\/\//i.test(t)) { const u = t.replace(/…$/, ''); out += u; links.push(u); }
          else visit(c);
        } else visit(c);
      }
    })(root);
    return { text: out, links };
  }

  function scrapeDOM() {
    let added = 0;
    document.querySelectorAll('article[data-testid="tweet"]').forEach((a) => {
      const timeEl = a.querySelector('time');
      const link = timeEl && timeEl.closest('a[href*="/status/"]');
      const m = link && link.getAttribute('href').match(/\/([^/]+)\/status\/(\d+)/);
      if (!m || store.has(m[2])) return;
      const textEl = a.querySelector('[data-testid="tweetText"]');
      const body = textEl ? readText(textEl) : { text: '', links: [] };
      const nameEl = a.querySelector('[data-testid="User-Name"] span');
      const avatarEl = a.querySelector('[data-testid="Tweet-User-Avatar"] img, img[src*="profile_images"]');
      // images du post (hors post cité) + aperçu des vidéos
      const quoteBox = [...a.querySelectorAll('[role="link"]')].find((el) => el.querySelector('time') && el !== link);
      const inQuote = (el) => quoteBox && quoteBox.contains(el);
      const imgs = [...a.querySelectorAll('img[src*="pbs.twimg.com/media"]')].filter((i) => !inQuote(i)).map((i) => i.src);
      const posters = [...a.querySelectorAll('video[poster]')].filter((v) => !inQuote(v)).map((v) => v.poster);
      store.set(m[2], {
        id: m[2],
        url: `https://x.com/${m[1]}/status/${m[2]}`,
        author_name: nameEl ? nameEl.innerText : '',
        author_handle: m[1],
        author_avatar: avatarEl ? avatarEl.src : '',
        created_at: timeEl.getAttribute('datetime') || '',
        text: body.text,
        links: body.links,
        media: imgs.concat(posters),
        source: 'page',
      });
      added++;
    });
    if (added) updateUI();
  }

  function hasErrorMessage() {
    const col = document.querySelector('[data-testid="primaryColumn"]') || document.body;
    return /Something went wrong|Un problème est survenu|Une erreur s'est produite|Try reloading|Essayez de recharger|rate limit/i
      .test(col.innerText || '') || hasRetryButton();
  }

  function hasRetryButton() {
    return [...document.querySelectorAll('[role="button"], button')].some((b) => /^(Retry|Réessayer|Recommencer)$/i.test((b.innerText || '').trim()));
  }

  function clickRetryIfAny() {
    for (const b of document.querySelectorAll('[role="button"], button')) {
      if (/^(Retry|Réessayer|Recommencer)$/i.test((b.innerText || '').trim())) { b.click(); return true; }
    }
    return false;
  }

  // ---------------------------------------------------------------- Défilement auto
  async function run() {
    if (state.running) return;
    if (!onBookmarkPage()) {
      state.status = 'Ouvrez d\'abord x.com/i/history';
      updateUI();
      return;
    }
    state.running = true; state.stopReq = false;
    state.status = 'Défilement en cours…'; updateUI();

    // Première fois : on part du haut. Ensuite « Démarrer » reprend là où on s'était arrêté.
    if (!store.size) { window.scrollTo(0, 0); await sleep(800); }
    scrapeDOM();

    // Défilement progressif, un écran à la fois : X n'affiche que les posts proches de l'écran,
    // un saut direct en bas de page en ferait rater certains.
    // Quand X arrête de charger, ce n'est souvent qu'une pause : le script relance alors tout seul,
    // avec des attentes de plus en plus longues, et ne s'arrête que si rien ne vient après toutes les relances.
    const SCALE = window.__xbeTimeScale || 1;               // (tests uniquement)
    const MAX_IDLE = 8;                                     // ~20 s sans rien en bas de page => relance
    const RELAUNCH_WAITS = [10, 20, 40, 60, 90, 120, 180];  // secondes, ~9 min au total
    const MAX_PAUSES = 25;                                  // erreur affichée par X : jusqu'à ~25 min d'attente
    const MAX_LIMIT_WAITS = 4;                              // limite officielle de X (429) : jusqu'à 4 fenêtres de 15 min
    const hhmm = (t) => new Date(t).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
    const mmss = (s) => Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
    const atBottom = () => window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 80;
    const progress = () => { last = store.size; idle = 0; round = 0; pauses = 0; };
    // basé sur l'heure réelle : un onglet en arrière-plan ralentit les minuteries, pas l'horloge
    async function countdown(sec, label) {
      const end = Date.now() + sec * 1000;
      while (!state.stopReq && Date.now() < end) {
        state.status = label(Math.ceil((end - Date.now()) / 1000)); updateUI();
        await sleep(Math.min(1000, end - Date.now()));
      }
    }
    async function nudge() {
      // remonte de quelques écrans puis redescend : X relance alors le chargement de la suite
      for (let i = 0; i < 4 && !state.stopReq; i++) { window.scrollBy(0, -window.innerHeight); await sleep(250); }
      scrapeDOM(); await sleep(800);
      while (!atBottom() && !state.stopReq) { window.scrollBy(0, window.innerHeight); await sleep(250); scrapeDOM(); }
      clickRetryIfAny();
    }

    let idle = 0; let round = 0; let pauses = 0; let limitWaits = 0; let last = store.size; let blocked = false;
    while (!state.stopReq) {
      if (!atBottom()) {
        window.scrollBy(0, Math.round(window.innerHeight * 0.6));
        await sleep(350 + Math.random() * 250);
        scrapeDOM();
        if (store.size > last) progress();
        state.status = 'Défilement en cours…'; updateUI();
        continue;
      }
      // En bas de page : on laisse X charger la suite
      const h = document.documentElement.scrollHeight;
      await sleep(idle > 3 ? 2500 : 1500);
      scrapeDOM();
      if (document.documentElement.scrollHeight > h || store.size > last) { progress(); continue; }
      idle++;

      if (rateLimit.until > Date.now()) {
        // X a atteint sa limite : on attend l'heure de levée qu'il indique, puis on reprend tout seul
        if (++limitWaits > MAX_LIMIT_WAITS) { blocked = true; break; }
        const until = rateLimit.until;
        await countdown((until - Date.now()) / 1000,
          (s) => `Limite de X atteinte (${store.size} récupérés). Reprise automatique à ${hhmm(until)} (dans ${mmss(s)})`);
        rateLimit.until = 0; await nudge(); idle = 0; round = 0; continue;
      }

      if (hasErrorMessage()) {
        // X affiche une erreur dans la liste : c'est presque toujours sa limite, on attend puis on réessaie
        if (++pauses > MAX_PAUSES) { blocked = true; break; }
        await countdown(60 * SCALE, (s) => `X a mis le chargement en pause (${store.size} récupérés). Nouvel essai dans ${s} s (${pauses}/${MAX_PAUSES})`);
        clickRetryIfAny(); await nudge(); idle = 0; continue;
      }

      if (idle < MAX_IDLE) {
        window.scrollBy(0, -800); await sleep(400); scrapeDOM();
        window.scrollTo(0, document.documentElement.scrollHeight);
        state.status = `Chargement de la suite… (${idle}/${MAX_IDLE})`; updateUI();
        continue;
      }

      // Plus rien depuis un moment : relance automatique (c'est ce que faisait « Démarrer » à la main)
      if (round >= RELAUNCH_WAITS.length) break; // vraiment la fin de la liste
      const wait = RELAUNCH_WAITS[round++];
      await countdown(wait * SCALE, (s) => `X fait une pause. Relance automatique ${round}/${RELAUNCH_WAITS.length} dans ${s} s`);
      await nudge();
      idle = 0;
    }

    state.running = false;
    if (state.stopReq) {
      state.status = 'Arrêté. Vous pouvez exporter.';
    } else {
      state.status = blocked
        ? `X bloque toujours le chargement : ${store.size} signets exportés. Ils restent mémorisés : rechargez la page plus tard et recliquez Démarrer pour compléter.`
        : `Terminé ✔ ${store.size} signets. Export automatique…`;
      persist(true);
      if (store.size) { exportHTML(); exportCSV(); exportJSON(); }
    }
    updateUI();
  }

  // ---------------------------------------------------------------- Export
  function download(name, content, type) {
    const blob = new Blob([content], { type });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }
  const stamp = () => new Date().toISOString().slice(0, 10);
  const all = () => [...store.values()];
  const apiCount = () => all().filter((t) => t.source === 'api').length;

  function exportJSON() {
    download(`x-signets-${stamp()}.json`, JSON.stringify(all(), null, 2), 'application/json');
  }

  function exportCSV() {
    const cols = ['url', 'author_name', 'author_handle', 'created_at', 'text', 'likes', 'retweets',
      'replies', 'views', 'bookmarks', 'links', 'media', 'quoted_tweet'];
    const cell = (v) => {
      if (v == null) v = '';
      else if (Array.isArray(v)) v = v.join(' ');
      else if (typeof v === 'object') v = v.url || '';
      v = String(v);
      return /[";\n\r]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v;
    };
    const rows = [cols.join(';')].concat(all().map((t) => cols.map((c) => cell(t[c])).join(';')));
    // BOM + « ; » => s'ouvre directement et proprement dans Excel FR / Google Sheets / LibreOffice
    download(`x-signets-${stamp()}.csv`, '﻿' + rows.join('\r\n'), 'text/csv;charset=utf-8');
  }

  // ---------------------------------------------------------------- Export page HTML
  // Ce code tourne dans la page HTML générée (pas sur x.com).
  function viewerApp() {
    const data = JSON.parse(document.getElementById('data').textContent);
    data.forEach((t, i) => { t._i = i; t._ts = t.created_at ? Date.parse(t.created_at) : 0; });
    const $ = (s) => document.querySelector(s);
    const nf = new Intl.NumberFormat('fr-FR', { notation: 'compact', maximumFractionDigits: 1 });
    const df = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' });
    const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const isVideo = (u) => /\.mp4(\?|$)/i.test(u);

    function rich(text) {
      return esc(text)
        .replace(/https?:\/\/[^\s<]+/g, (u) => {
          const label = u.replace(/^https?:\/\/(www\.)?/, '');
          return '<a href="' + u + '" target="_blank" rel="noopener">' + (label.length > 42 ? label.slice(0, 42) + '…' : label) + '</a>';
        })
        .replace(/(^|[^\w&/])@(\w{1,15})/g, '$1<a href="https://x.com/$2" target="_blank" rel="noopener">@$2</a>')
        .replace(/(^|[^\w&/])#([\p{L}\p{N}_]+)/gu, '$1<a href="https://x.com/hashtag/$2" target="_blank" rel="noopener">#$2</a>')
        .replace(/\n/g, '<br>');
    }
    function hue(s) { let h = 0; for (const c of String(s)) h = (h * 31 + c.charCodeAt(0)) % 360; return h; }
    function avatar(t) {
      if (t.author_avatar) return '<img class="av" loading="lazy" src="' + esc(t.author_avatar.replace('_normal', '_bigger')) + '" alt="">';
      const n = (t.author_name || t.author_handle || '?').trim()[0] || '?';
      return '<div class="av" style="background:hsl(' + hue(t.author_handle) + ' 60% 45%)">' + esc(n.toUpperCase()) + '</div>';
    }
    function media(list) {
      if (!list || !list.length) return '';
      return '<div class="media n' + Math.min(list.length, 4) + '">' + list.slice(0, 4).map((u) => isVideo(u)
        ? '<video controls preload="none" src="' + esc(u) + '"></video>'
        : '<img loading="lazy" src="' + esc(u) + '" alt="" data-zoom>').join('') + '</div>';
    }
    function card(t) {
      const q = t.quoted_tweet;
      const stats = [['💬', t.replies], ['🔁', t.retweets], ['❤️', t.likes], ['👁', t.views]]
        .filter((s) => s[1] != null).map((s) => '<span>' + s[0] + ' ' + nf.format(s[1]) + '</span>').join('');
      return '<article class="card">'
        + '<header>' + avatar(t) + '<div class="who"><a class="name" href="https://x.com/' + esc(t.author_handle) + '" target="_blank" rel="noopener">' + esc(t.author_name || t.author_handle) + '</a>'
        + '<span class="handle">@' + esc(t.author_handle) + (t._ts ? ' · ' + df.format(t._ts) : '') + '</span></div>'
        + '<a class="open" href="' + esc(t.url) + '" target="_blank" rel="noopener" title="Voir sur X">↗</a></header>'
        + (t.text ? '<p class="text">' + rich(t.text) + '</p>' : '')
        + media(t.media)
        + (q ? '<a class="quote" href="' + esc(q.url) + '" target="_blank" rel="noopener"><b>' + esc(q.author_name || '') + '</b> <span class="handle">@' + esc(q.author_handle) + '</span><p>' + esc(q.text).replace(/\n/g, '<br>') + '</p></a>' : '')
        + (stats ? '<footer>' + stats + '</footer>' : '')
        + '</article>';
    }

    // Résumé + filtre auteurs
    const authors = new Map();
    data.forEach((t) => { const a = authors.get(t.author_handle) || { name: t.author_name, n: 0 }; a.n++; authors.set(t.author_handle, a); });
    const dates = data.map((t) => t._ts).filter(Boolean);
    $('#summary').textContent = data.length + ' signets · ' + authors.size + ' comptes'
      + (dates.length ? ' · du ' + df.format(Math.min(...dates)) + ' au ' + df.format(Math.max(...dates)) : '');
    $('#author').insertAdjacentHTML('beforeend', [...authors].sort((a, b) => b[1].n - a[1].n)
      .map(([h, a]) => '<option value="' + esc(h) + '">' + esc(a.name || h) + ' (@' + esc(h) + ') — ' + a.n + '</option>').join(''));

    let view = []; let shown = 0; const CHUNK = 60;
    const grid = $('#grid');
    function apply() {
      const q = $('#q').value.trim().toLowerCase();
      const au = $('#author').value; const onlyMedia = $('#media').checked; const sort = $('#sort').value;
      view = data.filter((t) => (!au || t.author_handle === au)
        && (!onlyMedia || (t.media && t.media.length))
        && (!q || (t.text + ' ' + t.author_name + ' @' + t.author_handle + ' ' + (t.quoted_tweet ? t.quoted_tweet.text : '')).toLowerCase().includes(q)));
      const by = { saved: (a, b) => a._i - b._i, recent: (a, b) => b._ts - a._ts, old: (a, b) => a._ts - b._ts,
        likes: (a, b) => (b.likes || 0) - (a.likes || 0), views: (a, b) => (b.views || 0) - (a.views || 0) };
      view.sort(by[sort]);
      grid.innerHTML = ''; shown = 0; lastMonth = ''; more();
      $('#count').textContent = view.length === data.length ? '' : view.length + ' résultat' + (view.length > 1 ? 's' : '');
      $('#empty').hidden = view.length > 0;
    }
    const mf = new Intl.DateTimeFormat('fr-FR', { month: 'long', year: 'numeric' });
    let lastMonth = '';
    function more() {
      const byDate = $('#sort').value === 'recent' || $('#sort').value === 'old';
      let html = '';
      for (const t of view.slice(shown, shown + CHUNK)) {
        const m = byDate && t._ts ? mf.format(t._ts) : '';
        if (m && m !== lastMonth) { html += '<h2 class="month">' + esc(m) + '</h2>'; lastMonth = m; }
        html += card(t);
      }
      grid.insertAdjacentHTML('beforeend', html);
      shown += CHUNK;
    }
    new IntersectionObserver((e) => { if (e[0].isIntersecting && shown < view.length) more(); }, { rootMargin: '1500px' }).observe($('#sentinel'));
    let timer; $('#q').addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(apply, 150); });
    ['#author', '#media', '#sort'].forEach((s) => $(s).addEventListener('change', apply));

    // Thème
    const root = document.documentElement;
    const ls = { get: (k) => { try { return localStorage.getItem(k); } catch (e) { return null; } },
      set: (k, v) => { try { localStorage.setItem(k, v); } catch (e) { /* stockage indisponible */ } } };
    const setTheme = (t) => { root.dataset.theme = t; ls.set('xbe-theme', t); $('#theme').textContent = t === 'dark' ? '☀️' : '🌙'; };
    setTheme(ls.get('xbe-theme') || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'));
    $('#theme').onclick = () => setTheme(root.dataset.theme === 'dark' ? 'light' : 'dark');

    // Zoom images
    const lb = $('#lightbox');
    grid.addEventListener('click', (e) => { if (e.target.matches('img[data-zoom]')) { lb.querySelector('img').src = e.target.src; lb.hidden = false; } });
    lb.onclick = () => { lb.hidden = true; };
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') lb.hidden = true; if (e.key === '/' && document.activeElement !== $('#q')) { e.preventDefault(); $('#q').focus(); } });

    const setBarH = () => root.style.setProperty('--barh', document.querySelector('.top').offsetHeight + 'px');
    setBarH(); addEventListener('resize', setBarH);
    apply();
  }

  const VIEWER_CSS = `
:root{--bg:#f5f7fa;--card:#fff;--text:#0f1419;--muted:#536471;--line:#e6e9ee;--accent:#1d9bf0;--quote:#f7f9f9;--shadow:0 1px 2px rgba(0,0,0,.04),0 4px 16px rgba(0,0,0,.06);--bar:rgba(245,247,250,.8)}
[data-theme=dark]{--bg:#0b0f14;--card:#151b23;--text:#e7e9ea;--muted:#8b98a5;--line:#26303b;--accent:#4cb3ff;--quote:#1b232d;--shadow:0 1px 2px rgba(0,0,0,.3),0 6px 20px rgba(0,0,0,.35);--bar:rgba(11,15,20,.75)}
*{box-sizing:border-box}html{color-scheme:light dark}
body{margin:0;background:var(--bg);color:var(--text);font:15px/1.5 Inter,ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;-webkit-font-smoothing:antialiased}
a{color:var(--accent);text-decoration:none}a:hover{text-decoration:underline}
.top{position:sticky;top:0;z-index:10;backdrop-filter:saturate(180%) blur(14px);-webkit-backdrop-filter:saturate(180%) blur(14px);background:var(--bar);border-bottom:1px solid var(--line)}
.wrap{max-width:900px;margin:0 auto;padding:0 20px}
.head{display:flex;align-items:center;gap:14px;padding:18px 0 10px}
.logo{width:40px;height:40px;border-radius:12px;display:grid;place-items:center;background:linear-gradient(135deg,#1d9bf0,#7856ff);color:#fff;font-size:20px;flex:none}
h1{font-size:20px;margin:0;letter-spacing:-.02em}#summary{color:var(--muted);font-size:13px}
#theme{margin-left:auto;border:1px solid var(--line);background:var(--card);border-radius:999px;width:38px;height:38px;cursor:pointer;font-size:16px}
.tools{display:flex;flex-wrap:wrap;gap:10px;padding:0 0 14px;align-items:center}
.tools input[type=search],.tools select{border:1px solid var(--line);background:var(--card);color:var(--text);border-radius:999px;padding:9px 16px;font:inherit;font-size:14px;outline:none}
.tools input[type=search]{flex:1;min-width:220px}.tools input:focus,.tools select:focus{border-color:var(--accent);box-shadow:0 0 0 3px color-mix(in srgb,var(--accent) 25%,transparent)}
.tools select{max-width:260px;cursor:pointer}
.chk{display:flex;align-items:center;gap:6px;font-size:14px;color:var(--muted);cursor:pointer;user-select:none}
#count{font-size:13px;color:var(--muted);font-weight:600}
main{padding:22px 20px 60px}
#grid{max-width:640px;margin:0 auto}
.card{margin:0 0 14px;background:var(--card);border:1px solid var(--line);border-radius:18px;padding:16px;box-shadow:var(--shadow);transition:transform .15s,box-shadow .15s}
.card:hover{transform:translateY(-2px);box-shadow:0 2px 4px rgba(0,0,0,.05),0 12px 28px rgba(0,0,0,.1)}
.card header{display:flex;align-items:center;gap:10px}
.av{width:42px;height:42px;border-radius:50%;flex:none;object-fit:cover;display:grid;place-items:center;color:#fff;font-weight:700}
.who{min-width:0;display:flex;flex-direction:column;line-height:1.25}
.name{color:var(--text);font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.handle{color:var(--muted);font-size:13px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.open{margin-left:auto;width:30px;height:30px;border-radius:50%;display:grid;place-items:center;color:var(--muted);flex:none}
.open:hover{background:var(--quote);color:var(--accent);text-decoration:none}
.text{margin:12px 0 0;white-space:normal;overflow-wrap:anywhere}
.media{display:grid;gap:3px;margin-top:12px;border-radius:14px;overflow:hidden;border:1px solid var(--line)}
.media.n2,.media.n4{grid-template-columns:1fr 1fr}.media.n3{grid-template-columns:1fr 1fr}.media.n3>:first-child{grid-row:span 2}
.media img,.media video{width:100%;height:100%;max-height:420px;object-fit:cover;display:block;background:var(--quote)}
.media img{cursor:zoom-in}.media.n2 img,.media.n3 img,.media.n4 img{aspect-ratio:1}
.quote{display:block;margin-top:12px;padding:10px 12px;border:1px solid var(--line);border-radius:14px;background:var(--quote);color:var(--text);font-size:14px}
.quote:hover{text-decoration:none;border-color:var(--accent)}.quote p{margin:4px 0 0;color:var(--text);display:-webkit-box;-webkit-line-clamp:5;-webkit-box-orient:vertical;overflow:hidden}
.month{position:sticky;top:var(--barh,120px);z-index:5;margin:26px 0 12px;font-weight:700;font-size:13px;text-transform:uppercase;letter-spacing:.06em;color:var(--muted)}
.month:first-child{margin-top:0}
.card footer{display:flex;gap:16px;margin-top:12px;padding-top:10px;border-top:1px solid var(--line);color:var(--muted);font-size:13px}
#empty{text-align:center;color:var(--muted);padding:60px 0}
#lightbox{position:fixed;inset:0;z-index:50;background:rgba(0,0,0,.88);display:grid;place-items:center;cursor:zoom-out;padding:24px}
#lightbox[hidden]{display:none}#lightbox img{max-width:100%;max-height:100%;border-radius:8px}
`;

  function buildHTML(items) {
    const json = JSON.stringify(items).replace(/</g, '\\u003c');
    return '<!DOCTYPE html>\n<html lang="fr"><head><meta charset="utf-8">'
      + '<meta name="viewport" content="width=device-width,initial-scale=1">'
      + '<title>Mes signets X — ' + new Date().toLocaleDateString('fr-FR') + '</title>'
      + '<style>' + VIEWER_CSS + '</style></head><body>'
      + '<div class="top"><div class="wrap">'
      + '<div class="head"><div class="logo">🔖</div><div><h1>Mes signets X</h1><div id="summary"></div></div>'
      + '<button id="theme" title="Changer de thème"></button></div>'
      + '<div class="tools"><input id="q" type="search" placeholder="Rechercher dans le texte, un auteur…  ( / )">'
      + '<select id="author"><option value="">Tous les auteurs</option></select>'
      + '<select id="sort"><option value="recent" selected>Plus récents d\'abord</option><option value="old">Plus anciens d\'abord</option>'
      + '<option value="saved">Ordre des signets</option><option value="likes">Plus aimés</option><option value="views">Plus vus</option></select>'
      + '<label class="chk"><input id="media" type="checkbox"> Avec médias</label><span id="count"></span></div>'
      + '</div></div>'
      + '<main class="wrap"><div id="grid"></div><div id="empty" hidden>Aucun signet ne correspond.</div><div id="sentinel"></div></main>'
      + '<div id="lightbox" hidden><img alt=""></div>'
      + '<script type="application/json" id="data">' + json + '</script>'
      + '<script>(' + viewerApp.toString() + ')();</script>'
      + '</body></html>';
  }

  function exportHTML() {
    download(`x-signets-${stamp()}.html`, buildHTML(all()), 'text/html;charset=utf-8');
  }

  // ---------------------------------------------------------------- Panneau
  let ui = null;
  function el(tag, props, children) {
    const e = document.createElement(tag);
    Object.assign(e, props || {});
    (children || []).forEach((c) => e.appendChild(typeof c === 'string' ? document.createTextNode(c) : c));
    return e;
  }
  function btn(label, onclick, bg) {
    const b = el('button', { textContent: label, onclick });
    b.style.cssText = `background:${bg || '#1d9bf0'};color:#fff;border:0;border-radius:999px;padding:6px 12px;`
      + 'font:600 13px system-ui,sans-serif;cursor:pointer;margin:4px 4px 0 0';
    return b;
  }

  function buildUI() {
    if (ui || !document.body) return;
    const count = el('div'); count.style.cssText = 'font:700 22px system-ui,sans-serif';
    const status = el('div'); status.style.cssText = 'font:12px system-ui,sans-serif;opacity:.8;margin:2px 0 4px';
    const resetLink = el('a', { textContent: '↺ Repartir de zéro', href: '#', onclick: (e) => {
      e.preventDefault();
      if (state.running || !confirm(`Oublier les ${store.size} signets mémorisés et recommencer de zéro ?`)) return;
      store.clear(); persist(true); state.status = 'Prêt'; updateUI();
    } });
    resetLink.style.cssText = 'display:inline-block;margin-top:8px;font-size:11px;color:#8b98a5;text-decoration:underline;cursor:pointer';
    const startBtn = btn('▶ Démarrer', () => (state.running ? (state.stopReq = true) : run()));
    const close = el('span', { textContent: '✕', title: 'Masquer', onclick: () => { state.forceShow = false; state.hidden = true; updateUI(); } });
    close.style.cssText = 'position:absolute;top:6px;right:10px;cursor:pointer;opacity:.6';
    const box = el('div', {}, [
      close,
      el('div', { textContent: 'Export des signets X' }),
      count, status,
      startBtn,
      btn('⬇ Page HTML', exportHTML, '#7856ff'),
      btn('⬇ CSV', exportCSV, '#00ba7c'),
      btn('⬇ JSON', exportJSON, '#536471'),
      el('div', {}, [resetLink]),
    ]);
    box.style.cssText = 'position:fixed;left:16px;bottom:16px;z-index:2147483647;background:#15202b;color:#e7e9ea;'
      + 'border:1px solid #38444d;border-radius:14px;padding:12px 14px;box-shadow:0 4px 20px rgba(0,0,0,.4);'
      + 'font:13px system-ui,sans-serif;min-width:220px';
    document.body.appendChild(box);
    ui = { box, count, status, startBtn };
    updateUI();
  }

  function updateUI() {
    if (!ui) return;
    const onBookmarks = onBookmarkPage();
    ui.box.style.display = !state.hidden && (onBookmarks || state.forceShow) ? 'block' : 'none';
    ui.count.textContent = `${store.size} signet${store.size > 1 ? 's' : ''}`;
    ui.status.textContent = state.status + (store.size ? ` · données complètes : ${apiCount()}/${store.size}` : '');
    ui.startBtn.textContent = state.running ? '■ Arrêter' : '▶ Démarrer';
    ui.startBtn.style.background = state.running ? '#f4212e' : '#1d9bf0';
  }

  setInterval(() => { buildUI(); updateUI(); }, 1000);
  setInterval(() => persist(), 3000);
  if (document.body) buildUI();
  else document.addEventListener('DOMContentLoaded', buildUI);

  window.__xbe = {
    show() { state.hidden = false; state.forceShow = true; buildUI(); updateUI(); },
    data: all, debug: () => ({ total: store.size, api: apiCount(), requetes: [...stats.ops] }), exportJSON, exportCSV, exportHTML, run, stop: () => (state.stopReq = true),
    _test: { handlePayload, parseTweet, store, buildHTML, scrapeDOM, persist, rateLimit, checkLimit },
  };
})();
