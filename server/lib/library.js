'use strict';
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const https = require('https');
const { getConfig, JsonStore, hashId, log } = require('./util');
const ff = require('./ffmpeg');

const VIDEO_EXT = new Set(['.mkv', '.mp4', '.m4v', '.avi', '.mov', '.ts', '.m2ts', '.wmv', '.mpg', '.mpeg', '.webm', '.flv', '.divx']);
const SUB_EXT = new Set(['.srt', '.ass', '.ssa', '.vtt', '.sub']);
const SKIP_DIRS = /^(extras?|featurettes?|trailers?|behind the scenes|deleted scenes|interviews|scenes|shorts|samples?|\$recycle\.bin|system volume information|\..*)$/i;
const TAGS = /\b(2160p|1080p|1080i|720p|576p|480p|4k|uhd|hdr10\+?|hdr|dv|dovi|bluray|blu ray|bdrip|brrip|bdremux|remux|webrip|web dl|webdl|web|hdtv|dvdrip|dvd|x264|x265|h 264|h 265|h264|h265|hevc|avc|aac|ac3|eac3|dd5 1|ddp5 1|dts|truehd|atmos|ita|eng|multi|subs?|proper|repack|extended|unrated|director'?s cut|internal|10bit|8bit|limited)\b/i;

const store = new JsonStore('library.json', { files: {}, meta: {} });
if (!store.data.files) store.data.files = {};
if (!store.data.meta) store.data.meta = {};

const NAT = new Intl.Collator('it', { numeric: true, sensitivity: 'base' });
const state = { scanning: false, progress: '', lastScan: 0, version: 0, items: {}, movies: [], shows: [], json: null };

function cleanName(raw, isFile) {
  let n = raw;
  if (isFile) n = n.replace(/\.[^.]{2,4}$/, '');
  n = n.replace(/\[[^\]]*\]/g, ' ').replace(/\{[^}]*\}/g, ' ').replace(/[._]+/g, ' ').replace(/\s+/g, ' ').trim();
  n = n.replace(/\(?\b(19|20)\d{2}\s*-\s*(19|20)\d{2}\b\)?/g, ' ').replace(/\s+/g, ' ').trim(); // intervalli tipo (2001-2021)
  let year = null, cut = n.length;
  const re = /(?:^|[\s(\-])((?:19|20)\d{2})(?=$|[\s)\-])/g;
  let m;
  while ((m = re.exec(n))) { if (m.index > 0) { year = +m[1]; cut = m.index; } }
  let title = n.slice(0, cut);
  const t = TAGS.exec(title);
  if (t && t.index > 0) title = title.slice(0, t.index);
  title = title.replace(/[\s\-(]+$/, '').replace(/^[\s\-]+/, '').trim();
  if (!title) title = n;
  return { title, year };
}

function parseEpisode(file, relParts) {
  const base = path.basename(file).replace(/\.[^.]+$/, '');
  let s = null, e = null, e2 = null, rest = '';
  let m = /S(\d{1,2})[\s._-]*E(\d{1,3})(?:[\s._-]*E?(\d{1,3}))?/i.exec(base);
  if (m) { s = +m[1]; e = +m[2]; if (m[3] && +m[3] === e + 1) e2 = +m[3]; rest = base.slice(m.index + m[0].length); }
  if (s === null) { m = /\b(\d{1,2})x(\d{2,3})\b/.exec(base); if (m) { s = +m[1]; e = +m[2]; rest = base.slice(m.index + m[0].length); } }
  if (s === null) {
    for (let i = relParts.length - 2; i >= 0; i--) {
      const sm = /(?:season|stagione|serie|s)\s*(\d{1,2})\b/i.exec(relParts[i]);
      if (sm) { s = +sm[1]; break; }
      if (/^specials?$/i.test(relParts[i])) { s = 0; break; }
    }
    const em = /(?:\bE|episodio\s*|episode\s*|\bep\.?\s*)(\d{1,3})/i.exec(base) || /^(\d{1,3})\b/.exec(base);
    if (em) { e = +em[1]; rest = base.slice(em.index + em[0].length); }
  }
  if (s === null) s = 1;
  let title = rest.replace(/[._]+/g, ' ').replace(/^[\s\-]+/, '');
  const t = TAGS.exec(title); if (t) title = title.slice(0, t.index);
  title = title.replace(/[\s\-(]+$/, '').trim();
  return { s, e, e2, title };
}

async function walk(dir, out, depth) {
  let ents;
  try { ents = await fsp.readdir(dir, { withFileTypes: true }); } catch (e) { return; }
  for (const d of ents) {
    const full = path.join(dir, d.name);
    if (d.isDirectory()) { if (!SKIP_DIRS.test(d.name) && depth < 8) await walk(full, out, depth + 1); }
    else {
      const ext = path.extname(d.name).toLowerCase();
      if (VIDEO_EXT.has(ext)) out.videos.push(full);
      else if (SUB_EXT.has(ext)) out.subs.push(full);
      else if (/\.(jpe?g|png|webp)$/i.test(d.name)) out.images.push(full);
    }
  }
}

function findImage(images, dir, names) {
  for (const n of names) for (const ext of ['.jpg', '.jpeg', '.png', '.webp']) {
    const p = path.join(dir, n + ext).toLowerCase();
    if (images.has(p)) return images.get(p);
  }
  return null;
}

function externalSubs(subsByDir, file) {
  const dir = path.dirname(file).toLowerCase();
  const base = path.basename(file).replace(/\.[^.]+$/, '').toLowerCase();
  const list = subsByDir.get(dir) || [];
  const out = [];
  for (const s of list) {
    const sb = path.basename(s).toLowerCase();
    if (!sb.startsWith(base)) continue;
    const tag = sb.slice(base.length).replace(/\.[^.]+$/, '').replace(/^[._\s-]+/, '');
    const parts = tag.split(/[._\s-]+/).filter(Boolean);
    const lang = (parts.find(p => /^[a-z]{2,3}$/.test(p) && p !== 'srt') || 'und');
    out.push({ path: s, lang, forced: parts.indexOf('forced') >= 0, codec: path.extname(s).slice(1).toLowerCase() });
  }
  return out;
}

function hdrLabel(v) {
  if (!v) return '';
  if (v.dovi) return 'DV';
  if (v.hdr10plus) return 'HDR10+';
  return v.hdr || '';
}
function audioLabel(a) {
  if (!a) return '';
  if (a.atmos) return 'ATMOS';
  if (a.dtsx) return 'DTS:X';
  return '';
}
function techFromProbe(p) {
  const v = (p && p.video[0]) || {};
  const a = (p && p.audio[0]) || {};
  let res = '';
  if (v.width) res = v.width >= 3200 || v.height >= 1800 ? '4K' : v.height >= 1000 || v.width >= 1800 ? '1080p' : v.height >= 700 || v.width >= 1200 ? '720p' : 'SD';
  const atmos = p ? p.audio.some(x => x.atmos) : false;
  // inizio dei titoli di coda (dai capitoli, se presenti)
  let credits = 0;
  if (p && p.chapters) {
    const c = p.chapters.find(ch => /credit|titoli|end ?credits|crediti|outro|ending/i.test(ch.title) && ch.start > p.duration * 0.6);
    if (c) credits = Math.round(c.start);
  }
  return { dur: p ? p.duration : 0, res, vc: v.codec || '', hdr: hdrLabel(v), ac: a.codec || '', ach: a.channels || 0, atmos, dtsx: p ? p.audio.some(x => x.dtsx) : false, credits };
}

async function scan() {
  if (state.scanning) return;
  state.scanning = true;
  const t0 = Date.now();
  try {
    const cfg = getConfig();
    const found = [];
    for (let li = 0; li < cfg.libraries.length; li++) {
      const lib = cfg.libraries[li];
      for (const root of lib.paths || []) {
        state.progress = 'Scansione ' + root;
        const out = { videos: [], subs: [], images: [] };
        await walk(root, out, 0);
        found.push({ li, lib, root, out });
      }
    }
    // Probe dei file nuovi o modificati
    const all = [];
    for (const f of found) for (const v of f.out.videos) all.push(v);
    const seen = new Set();
    let done = 0;
    const todo = [];
    for (const file of all) {
      seen.add(file);
      let st; try { st = await fsp.stat(file); } catch (e) { continue; }
      if (st.size < 256 * 1024) continue;
      const rec = store.data.files[file];
      if (rec && rec.size === st.size && rec.mtime === st.mtimeMs && rec.probe && rec.probe.v === 2) continue;
      store.data.files[file] = { size: st.size, mtime: st.mtimeMs, added: (rec && rec.added) || Date.now(), probe: null };
      todo.push(file);
    }
    for (const k of Object.keys(store.data.files)) if (!seen.has(k)) delete store.data.files[k];
    if (todo.length) log('Analisi di', todo.length, 'file nuovi...');
    await Promise.all(todo.map(file => ff.probe(file).then(p => {
      store.data.files[file].probe = p;
    }).catch(e => { store.data.files[file].probe = { container: '?', duration: 0, video: [], audio: [], subs: [], error: true }; })
      .then(() => {
        done++;
        state.progress = 'Analisi file ' + done + '/' + todo.length;
        if (done % 25 === 0) { build(found); store.save(); }
      })));
    build(found);
    store.save(0);
    state.lastScan = Date.now();
    log('Libreria pronta:', state.movies.length, 'film,', state.shows.length, 'serie (' + ((Date.now() - t0) / 1000).toFixed(1) + 's)');
    fetchAllMeta().catch(e => log('TMDB:', e.message)).then(() => { if (module.exports.onScanned) module.exports.onScanned(); });
  } finally {
    state.scanning = false;
    state.progress = '';
  }
}

function build(found) {
  const items = {}, movies = [], showsMap = new Map();
  const firstShowsLib = getConfig().libraries.findIndex(l => l.type === 'shows');
  for (const f of found) {
    const { li, lib, root, out } = f;
    const images = new Map(out.images.map(p => [p.toLowerCase(), p]));
    const subsByDir = new Map();
    for (const s of out.subs) { const d = path.dirname(s).toLowerCase(); if (!subsByDir.has(d)) subsByDir.set(d, []); subsByDir.get(d).push(s); }
    const videosPerDir = new Map();
    for (const v of out.videos) { const d = path.dirname(v).toLowerCase(); videosPerDir.set(d, (videosPerDir.get(d) || 0) + 1); }

    for (const file of out.videos) {
      const rec = store.data.files[file];
      if (!rec) continue;
      const rel = path.relative(root, file);
      const parts = rel.split(path.sep);
      const base = path.basename(file);
      if (/(^|[\s._-])sample([\s._-]|$)/i.test(base) && rec.size < 400 * 1024 * 1024) continue;
      const dir = path.dirname(file);
      const bnoext = base.replace(/\.[^.]+$/, '');
      const tech = techFromProbe(rec.probe);
      const subs = externalSubs(subsByDir, file);

      // episodi di serie finiti nella libreria dei film (es. "Serie.S01E02.mkv" o "Serie 1x02"): li raggruppiamo in serie
      const epMatch = lib.type !== 'shows' ? /^(.*?)[\s._-]*(?:S\d{1,2}[\s._-]*E\d{1,3}|(?:^|[\s._-])\d{1,2}x\d{2,3}(?=$|[\s._-]))/i.exec(bnoext) : null;
      const autoName = epMatch ? (cleanName(epMatch[1] || '', false).title || (parts.length > 1 ? cleanName(parts[0], false).title : '')) : '';
      if (lib.type === 'shows' || autoName) {
        let showFolder, showDir, showId, showLib = li;
        if (autoName) {
          showFolder = autoName;
          showDir = parts.length > 1 ? path.join(root, parts[0]) : root;
          showId = hashId('show:auto:' + autoName.toLowerCase());
          if (firstShowsLib >= 0) showLib = firstShowsLib;
        } else {
          showFolder = parts.length > 1 ? parts[0] : cleanName(base, true).title.replace(/\s*S\d+E\d+.*$/i, '');
          showDir = parts.length > 1 ? path.join(root, parts[0]) : root;
          showId = hashId('show:' + li + ':' + showDir + ':' + (parts.length > 1 ? '' : showFolder));
        }
        let show = showsMap.get(showId);
        if (!show) {
          const cn = cleanName(showFolder, false);
          show = {
            id: showId, type: 'show', lib: showLib, title: cn.title, year: cn.year, added: 0, seasons: {},
            _dir: showDir,
            _poster: parts.length > 1 ? findImage(images, showDir, ['poster', 'folder', 'cover', 'show']) : null,
            _backdrop: parts.length > 1 ? findImage(images, showDir, ['fanart', 'backdrop', 'background', 'banner']) : null
          };
          showsMap.set(showId, show);
        }
        const ep = parseEpisode(file, parts);
        const id = hashId('ep:' + file);
        const epItem = {
          id, type: 'episode', showId, s: ep.s, e: ep.e === null ? 0 : ep.e, e2: ep.e2, title: ep.title, added: rec.added,
          dur: tech.dur, res: tech.res, vc: tech.vc, hdr: tech.hdr, ac: tech.ac, ach: tech.ach, atmos: tech.atmos, dtsx: tech.dtsx, credits: tech.credits,
          _file: file, _probe: rec.probe, _subs: subs, _size: rec.size,
          _thumb: findImage(images, dir, [bnoext, bnoext + '-thumb'])
        };
        items[id] = epItem;
        if (!show.seasons[ep.s]) show.seasons[ep.s] = [];
        show.seasons[ep.s].push(epItem);
        if (rec.added > show.added) show.added = rec.added;
      } else {
        const isCollection = /\b(saga|collection|collezione|trilog|antholog|serie completa|boxset|box set)\b|\(\s*(19|20)\d{2}\s*-\s*(19|20)\d{2}\s*\)/i.test(path.basename(dir));
        const own = parts.length > 1 && videosPerDir.get(dir.toLowerCase()) === 1 && !isCollection;
        const cn = own ? cleanName(path.basename(dir), false) : cleanName(base, true);
        if (own && !cn.year) { const c2 = cleanName(base, true); if (c2.year) { cn.year = c2.year; } }
        const id = hashId('movie:' + file);
        const names = own ? ['poster', 'folder', 'cover', 'movie', bnoext + '-poster', bnoext] : [bnoext + '-poster', bnoext];
        const bnames = own ? ['fanart', 'backdrop', 'background', bnoext + '-fanart'] : [bnoext + '-fanart'];
        const m = {
          id, type: 'movie', lib: li, title: cn.title, year: cn.year, added: rec.added,
          dur: tech.dur, res: tech.res, vc: tech.vc, hdr: tech.hdr, ac: tech.ac, ach: tech.ach, atmos: tech.atmos, dtsx: tech.dtsx, credits: tech.credits,
          _file: file, _probe: rec.probe, _subs: subs, _size: rec.size,
          _poster: findImage(images, dir, names), _backdrop: findImage(images, dir, bnames)
        };
        items[id] = m; movies.push(m);
      }
    }
  }
  const shows = [];
  for (const show of showsMap.values()) {
    const seasons = Object.keys(show.seasons).map(Number).sort((a, b) => (a === 0 ? 999 : a) - (b === 0 ? 999 : b)).map(n => ({
      n, eps: show.seasons[n].sort((a, b) => (a.e || 9999) - (b.e || 9999) || NAT.compare(path.basename(a._file), path.basename(b._file)))
    }));
    show.seasons = seasons;
    show.count = seasons.reduce((a, s) => a + s.eps.length, 0);
    items[show.id] = show;
    shows.push(show);
  }
  movies.sort((a, b) => NAT.compare(a.title, b.title));
  shows.sort((a, b) => NAT.compare(a.title, b.title));
  for (const sh of shows) { sh.hdr = sh.seasons.some(se => se.eps.some(e => e.hdr)) ? 'HDR' : ''; sh.res = sh.seasons.some(se => se.eps.some(e => e.res === '4K')) ? '4K' : ''; }
  state.items = items; state.movies = movies; state.shows = shows;
  applyMeta();
  state.version++;
  state.json = null;
}

// ---- Metadati TMDB (facoltativi) ----
function tmdbGet(p, params) {
  const key = getConfig().tmdbApiKey;
  if (!key) return Promise.reject(new Error('no key'));
  const qs = new URLSearchParams(Object.assign({ language: getConfig().language || 'it-IT' }, params || {}));
  const headers = { accept: 'application/json' };
  if (key.length > 40) headers.authorization = 'Bearer ' + key; else qs.set('api_key', key);
  return new Promise((resolve, reject) => {
    https.get({ host: 'api.themoviedb.org', path: '/3/' + p + '?' + qs.toString(), headers, timeout: 15000 }, res => {
      let d = ''; res.on('data', c => d += c);
      res.on('end', () => { if (res.statusCode !== 200) return reject(new Error('TMDB ' + res.statusCode)); try { resolve(JSON.parse(d)); } catch (e) { reject(e); } });
    }).on('error', reject).on('timeout', function () { this.destroy(new Error('timeout')); });
  });
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
function metaKey(it) { return it.type + ':' + it.title.toLowerCase() + ':' + (it.year || ''); }

// ---- Metadati gratuiti, senza chiave: Wikidata + Wikipedia (film e serie) e TVmaze (serie) ----
const UA = "AmerigosCinema/1.2 (home media server)";
// Wikimedia chiede di non esagerare: al massimo ~1 richiesta al secondo, e pausa se risponde 429
let lastWiki = 0;
async function httpGet(url, asJson, tries) {
  tries = tries || 0;
  if (/wikipedia\.org|wikidata\.org/.test(url)) {
    const wait = lastWiki + 1100 - Date.now();
    lastWiki = Date.now() + Math.max(0, wait);
    if (wait > 0) await sleep(wait);
  }
  try { return await httpGetOnce(url, asJson); }
  catch (e) {
    if (e.status === 429 && tries < 4) { await sleep((e.retryAfter || 20) * 1000 * (tries + 1)); return httpGet(url, asJson, tries + 1); }
    throw e;
  }
}
function httpGetOnce(url, asJson) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers: { 'User-Agent': UA, accept: asJson === false ? '*/*' : 'application/json' }, timeout: 20000 }, res => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) { res.resume(); return resolve(httpGetOnce(new URL(res.headers.location, url).toString(), asJson)); }
      if (res.statusCode === 404) { res.resume(); return resolve(null); }
      if (res.statusCode !== 200) { res.resume(); const er = new Error('HTTP ' + res.statusCode); er.status = res.statusCode; er.retryAfter = parseInt(res.headers['retry-after'], 10) || 0; return reject(er); }
      let d = ''; res.setEncoding('utf8'); res.on('data', c => d += c);
      res.on('end', () => { if (asJson === false) return resolve(d); try { resolve(JSON.parse(d)); } catch (e) { reject(e); } });
    });
    req.on('error', reject);
    req.on('timeout', () => req.destroy(new Error('timeout')));
  });
}
const qs = o => Object.keys(o).map(k => k + '=' + encodeURIComponent(o[k])).join('&');
const FILM_CLASSES = new Set(['Q11424', 'Q24869', 'Q202866', 'Q506240', 'Q93204', 'Q229390', 'Q24862', 'Q17517379', 'Q226730', 'Q1054574', 'Q130232', 'Q20667187']);
const SERIES_CLASSES = new Set(['Q5398426', 'Q1259759', 'Q581714', 'Q117467246', 'Q15416', 'Q21191270', 'Q63952888', 'Q526877', 'Q7725310']);

function claimIds(e, p) { return ((e.claims && e.claims[p]) || []).map(c => c.mainsnak && c.mainsnak.datavalue && c.mainsnak.datavalue.value && c.mainsnak.datavalue.value.id).filter(Boolean); }
function claimYear(e, p) {
  const c = e.claims && e.claims[p];
  if (!c) return null;
  const ys = c.map(x => x.mainsnak && x.mainsnak.datavalue && /([+-]\d{4})/.exec(x.mainsnak.datavalue.value.time)).filter(Boolean).map(m => +m[1]);
  return ys.length ? Math.min.apply(null, ys) : null;
}

// ---- confronto dei titoli tollerante: "&" = "and", numeri romani, ordine delle parole, titoli attaccati ----
const ROMAN = { i: 1, ii: 2, iii: 3, iv: 4, v: 5, vi: 6, vii: 7, viii: 8, ix: 9, x: 10 };
const STOPW = new Set(['the', 'a', 'an', 'of', 'and', 'il', 'lo', 'la', 'i', 'gli', 'le', 'l', 'un', 'una', 'di', 'e', 'del', 'della', 'dei', 'movie', 'film']);
function normTokens(s) {
  const t = String(s || '').toLowerCase().replace(/&/g, ' and ').normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/\(.*?\)/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(Boolean);
  return t.map((w, i) => (ROMAN[w] && i > 0 && (i === t.length - 1 || /^(parte|part|chapter|capitolo|vol|volume)$/.test(t[i - 1]))) ? String(ROMAN[w]) : w);
}
const norm = s => normTokens(s).join(' ');
function titleMatch(a, b) {
  const ta = normTokens(a), tb = normTokens(b);
  if (!ta.length || !tb.length) return false;
  if (ta.join('') === tb.join('')) return true; // "kiminonawa" = "Kimi no Na wa"
  const sa = new Set(ta.filter(w => !STOPW.has(w))), sb = new Set(tb.filter(w => !STOPW.has(w)));
  if (!sa.size || !sb.size) return ta.join(' ') === tb.join(' ');
  const na = [...sa].filter(w => /^\d+$/.test(w)), nb = [...sb].filter(w => /^\d+$/.test(w));
  if (na.length && nb.length && !na.some(n => nb.indexOf(n) >= 0)) return false; // "Jurassic Park 3" ≠ "Jurassic Park 2"
  let inter = 0; sa.forEach(w => { if (sb.has(w)) inter++; });
  return inter / Math.min(sa.size, sb.size) >= 0.8 && inter / Math.max(sa.size, sb.size) >= 0.5;
}
// Varianti del titolo da provare: senza "saga/extended", con "&", spezzato sui trattini, senza numero del seguito
function titleVariants(t) {
  const out = [];
  const add = v => {
    v = String(v || '').replace(/\s+/g, ' ').replace(/[\s:-]+$/, '').trim();
    const meaningful = normTokens(v).filter(w => !STOPW.has(w) && !/^\d+$/.test(w) && !/^(parte|part|capitolo|chapter|vol|volume)$/.test(w));
    if (out.length && !meaningful.length) return; // varianti troppo generiche (es. "parte i")
    if (v.length > 1 && out.indexOf(v) < 0) out.push(v);
  };
  const base = t.replace(/\b(movie|film|saga|collection|extended|edition|director'?s cut|remastered|ita|eng)\b/ig, ' ').replace(/\(.*$/, '').replace(/_/g, ' ');
  add(base);
  if (/\band\b/i.test(base)) add(base.replace(/\band\b/gi, '&'));
  base.split(/\s+-\s+|\s*:\s*/).forEach(add);
  add(base.replace(/\s+-\s+.*$/, '').replace(/(^|\s)(\d{1,2})(?=\s|$)/, ' '));
  add(base.replace(/(^|\s)(\d{1,2})(\s|$)/, ' : '));
  return out.slice(0, 6);
}

function entityNames(e) {
  const names = [];
  ['it', 'en'].forEach(l => {
    if (e.labels && e.labels[l]) names.push(e.labels[l].value);
    ((e.aliases && e.aliases[l]) || []).forEach(a => names.push(a.value));
  });
  ['itwiki', 'enwiki'].forEach(w => { if (e.sitelinks && e.sitelinks[w]) names.push(e.sitelinks[w].title); });
  return names;
}
function entityOk(e, kind, year) {
  if (!e || !e.claims) return false;
  const cls = claimIds(e, 'P31');
  const isFilm = cls.some(c => FILM_CLASSES.has(c)) || (!!e.claims.P57 && !cls.some(c => SERIES_CLASSES.has(c)));
  const isSeries = cls.some(c => SERIES_CLASSES.has(c));
  if (kind === 'movie' ? !isFilm : !isSeries) return false;
  const y = kind === 'movie' ? claimYear(e, 'P577') : (claimYear(e, 'P580') || claimYear(e, 'P577'));
  return !(year && y && Math.abs(y - year) > 1);
}
async function getEntities(ids) {
  if (!ids.length) return {};
  const r = await httpGet('https://www.wikidata.org/w/api.php?' + qs({ action: 'wbgetentities', ids: ids.join('|'), props: 'labels|aliases|claims|sitelinks', languages: 'it|en', format: 'json' }));
  return (r && r.entities) || {};
}

async function wikidataFind(title, year, kind) {
  const variants = titleVariants(title);
  const matches = e => entityNames(e).some(n => variants.some(v => titleMatch(v, n)));
  // 1) ricerca su Wikidata con le varianti del titolo (con e senza anno)
  for (const v of variants) {
    for (const q of (year ? [v + ' ' + year, v] : [v])) {
      const r = await httpGet('https://www.wikidata.org/w/api.php?' + qs({ action: 'query', list: 'search', srsearch: q, format: 'json', srlimit: 8 }));
      const ids = ((r && r.query && r.query.search) || []).map(s => s.title).filter(t => /^Q\d+$/.test(t));
      if (!ids.length) continue;
      const ents = await getEntities(ids);
      for (const id of ids) { const e = ents[id]; if (entityOk(e, kind, year) && matches(e)) return e; }
    }
  }
  // 2) ricerca "a parole" su Wikipedia (tollera titoli scritti male o attaccati), poi verifica tipo e anno
  const suffix = kind === 'movie' ? ' film' : ' serie televisiva';
  for (const lang of ['it', 'en']) {
    for (const v of variants.slice(0, 3)) {
      const r = await httpGet('https://' + lang + '.wikipedia.org/w/api.php?' + qs({ action: 'query', list: 'search', srsearch: v + (year ? ' ' + year : '') + (lang === 'it' ? suffix : kind === 'movie' ? ' film' : ' TV series'), srlimit: 4, format: 'json' }));
      const titles = ((r && r.query && r.query.search) || []).map(s => s.title);
      if (!titles.length) continue;
      const pp = await httpGet('https://' + lang + '.wikipedia.org/w/api.php?' + qs({ action: 'query', prop: 'pageprops', ppprop: 'wikibase_item', redirects: 1, titles: titles.join('|'), format: 'json' }));
      const byTitle = {};
      Object.values((pp && pp.query && pp.query.pages) || {}).forEach(p => { if (p.pageprops && p.pageprops.wikibase_item) byTitle[p.title] = p.pageprops.wikibase_item; });
      const ids = titles.map(t => byTitle[t]).filter(Boolean);
      const ents = await getEntities(ids);
      for (const id of ids) {
        const e = ents[id];
        // qui il titolo può essere molto diverso (es. "kiminonawa" → "Your Name."): bastano tipo giusto
        // e anno compatibile, oppure che sia il primo risultato della ricerca
        if (entityOk(e, kind, year) && (year || matches(e) || id === ids[0])) return e;
      }
    }
  }
  return null;
}

function cleanPlot(text) {
  return text.split('\n').filter(l => !/^\s*=+.*=+\s*$/.test(l)).join(' ').replace(/\s+/g, ' ').trim();
}
function cutPlot(t, max) {
  if (t.length <= max) return t;
  const cut = t.slice(0, max);
  const i = cut.lastIndexOf('. ');
  return (i > max * 0.5 ? cut.slice(0, i + 1) : cut + '…');
}
async function wikiPlot(lang, title) {
  const r = await httpGet('https://' + lang + '.wikipedia.org/w/api.php?' + qs({ action: 'query', prop: 'extracts', explaintext: 1, exsectionformat: 'wiki', redirects: 1, titles: title, format: 'json' }));
  const page = r && r.query && r.query.pages && Object.values(r.query.pages)[0];
  const text = (page && page.extract) || '';
  if (!text) return '';
  const sec = lang === 'it' ? /\n== (Trama|Sinossi|Storia|Premessa) ==\n([\s\S]*?)(\n== |$)/.exec(text) : /\n== (Plot|Premise|Synopsis) ==\n([\s\S]*?)(\n== |$)/.exec(text);
  const intro = cleanPlot(text.split('\n== ')[0]);
  const plot = sec ? cleanPlot(sec[2]) : '';
  return cutPlot(plot && plot.length > 80 ? plot : intro, 1400);
}
async function wikiImage(lang, title) {
  const r = await httpGet('https://' + lang + '.wikipedia.org/w/api.php?' + qs({ action: 'query', prop: 'pageimages', piprop: 'original', pilicense: 'any', redirects: 1, titles: title, format: 'json' }));
  const page = r && r.query && r.query.pages && Object.values(r.query.pages)[0];
  return page && page.original && page.original.source ? page.original.source.replace(/\?.*$/, '') : null;
}
async function genreLabels(ids) {
  if (!ids.length) return [];
  const r = await httpGet('https://www.wikidata.org/w/api.php?' + qs({ action: 'wbgetentities', ids: ids.slice(0, 5).join('|'), props: 'labels', languages: 'it|en', format: 'json' }));
  return ids.slice(0, 5).map(id => { const e = r && r.entities && r.entities[id]; return e && ((e.labels.it && e.labels.it.value) || (e.labels.en && e.labels.en.value)); })
    .filter(Boolean).map(g => g.replace(/^film /, '').replace(/ \(.*\)$/, '')).map(g => g.charAt(0).toUpperCase() + g.slice(1)).slice(0, 3);
}

async function fetchFreeMeta(it) {
  const kind = it.type;
  const out = { ok: false, t: Date.now(), src: 'free' };
  const e = await wikidataFind(it.title, it.year, kind);
  if (e) {
    const itwiki = e.sitelinks.itwiki && e.sitelinks.itwiki.title;
    const enwiki = e.sitelinks.enwiki && e.sitelinks.enwiki.title;
    out.ok = true;
    out.wikidata = e.id;
    out.title = (e.labels.it && e.labels.it.value) || null;
    out.year = kind === 'movie' ? claimYear(e, 'P577') : claimYear(e, 'P580');
    out.overview = (itwiki && await wikiPlot('it', itwiki)) || (enwiki && await wikiPlot('en', enwiki)) || '';
    out.posterUrl = (enwiki && await wikiImage('en', enwiki)) || (itwiki && await wikiImage('it', itwiki)) || null;
    try { out.genres = await genreLabels(claimIds(e, 'P136')); } catch (er) { out.genres = []; }
    const imdb = e.claims.P345 && e.claims.P345[0].mainsnak.datavalue && e.claims.P345[0].mainsnak.datavalue.value;
    if (imdb) out.imdb = imdb;
  }
  if (kind === 'show') {
    // TVmaze: locandina, sfondo ed episodi (gratuito, senza chiave)
    let show = null;
    if (out.imdb) show = await httpGet('https://api.tvmaze.com/lookup/shows?imdb=' + out.imdb);
    if (!show) show = await httpGet('https://api.tvmaze.com/singlesearch/shows?q=' + encodeURIComponent(it.title));
    if (show && show.id) {
      out.ok = true;
      out.tvmaze = show.id;
      if (show.image && show.image.original) out.posterUrl = show.image.original;
      if (!out.overview && show.summary) out.overview = show.summary.replace(/<[^>]+>/g, '').trim();
      if (!out.year && show.premiered) out.year = +show.premiered.slice(0, 4);
      if (!out.genres || !out.genres.length) out.genres = (show.genres || []).slice(0, 3);
      if (show.rating && show.rating.average) out.rating = show.rating.average;
      try {
        const imgs = await httpGet('https://api.tvmaze.com/shows/' + show.id + '/images');
        const bg = (imgs || []).filter(i => i.type === 'background').sort((a, b) => (b.main ? 1 : 0) - (a.main ? 1 : 0))[0];
        if (bg) out.backdropUrl = (bg.resolutions.original || bg.resolutions.medium).url;
      } catch (er) { }
      try {
        const eps = await httpGet('https://api.tvmaze.com/shows/' + show.id + '/episodes?specials=1');
        store.data.meta['tvmaze:' + show.id] = (eps || []).map(x => ({ s: x.season, e: x.number, name: x.name, overview: (x.summary || '').replace(/<[^>]+>/g, '').trim(), still: x.image && x.image.original }));
      } catch (er) { }
    }
  }
  return out;
}

let metaRunning = false;
async function fetchAllMeta() {
  if (metaRunning) return;
  metaRunning = true;
  try { await fetchAllMetaInner(); } finally { metaRunning = false; }
}
async function fetchAllMetaInner() {
  const useTmdb = !!getConfig().tmdbApiKey;
  const meta = store.data.meta;
  let n = 0, found = 0;
  const list = state.movies.concat(state.shows);
  const todo = list.filter(it => { const m = meta[metaKey(it)]; return !(m && (useTmdb ? m.tmdb : true) && (m.ok || m.skip || Date.now() - m.t < 7 * 864e5)); });
  if (todo.length) log('Metadati: cerco trama e locandina per', todo.length, 'titoli (' + (useTmdb ? 'TMDB' : 'Wikipedia/TVmaze') + ')...');
  for (const it of todo) {
    const k = metaKey(it);
    if (!useTmdb) {
      // titoli che sembrano episodi finiti nella libreria dei film: niente ricerca
      if (it.type === 'movie' && /\b\d{1,2}x\d{2}\b|\bS\d{1,2}E\d{1,3}\b/i.test(it.title)) { meta[k] = { ok: false, t: Date.now(), skip: true }; continue; }
      try { meta[k] = await fetchFreeMeta(it); if (meta[k].ok) found++; }
      catch (e) { log('Metadati: errore per', it.title, e.message); } // errore temporaneo: si riprova alla prossima scansione
      if (++n % 10 === 0) { applyMeta(); state.version++; state.json = null; store.save(); }
      continue;
    }
    try {
      const isMovie = it.type === 'movie';
      const params = { query: it.title };
      if (it.year) params[isMovie ? 'year' : 'first_air_date_year'] = it.year;
      let r = await tmdbGet(isMovie ? 'search/movie' : 'search/tv', params);
      if (!r.results.length && it.year) { delete params.year; delete params.first_air_date_year; r = await tmdbGet(isMovie ? 'search/movie' : 'search/tv', params); }
      const hit = r.results[0];
      if (!hit) { meta[k] = { ok: false, t: Date.now() }; continue; }
      const d = await tmdbGet((isMovie ? 'movie/' : 'tv/') + hit.id);
      meta[k] = {
        ok: true, t: Date.now(), tmdb: hit.id, title: d.title || d.name, overview: d.overview || '',
        rating: d.vote_average ? Math.round(d.vote_average * 10) / 10 : null,
        genres: (d.genres || []).map(g => g.name), poster: d.poster_path, backdrop: d.backdrop_path,
        year: +(String(d.release_date || d.first_air_date || '').slice(0, 4)) || null, tagline: d.tagline || ''
      };
      if (!isMovie) {
        for (const s of it.seasons) {
          try {
            const sd = await tmdbGet('tv/' + hit.id + '/season/' + s.n);
            meta['tv:' + hit.id + ':s' + s.n] = (sd.episodes || []).map(e => ({ e: e.episode_number, name: e.name, overview: e.overview, still: e.still_path }));
            await sleep(120);
          } catch (e) { }
        }
      }
    } catch (e) { if (/no key/.test(e.message)) return; log('TMDB errore per', it.title, e.message); }
    await sleep(150);
    if (++n % 20 === 0) { applyMeta(); state.version++; state.json = null; store.save(); }
  }
  applyMeta(); state.version++; state.json = null; store.save();
  if (todo.length && !useTmdb) log('Metadati: trovati', found, 'titoli su', todo.length);
}

function applyMeta() {
  const meta = store.data.meta;
  for (const it of state.movies.concat(state.shows)) {
    const m = meta[metaKey(it)];
    if (!m || !m.ok) continue;
    it.overview = m.overview; it.rating = m.rating; it.genres = m.genres; it.tagline = m.tagline;
    it._tmdbPoster = m.poster; it._tmdbBackdrop = m.backdrop;
    it._posterUrl = m.posterUrl; it._backdropUrl = m.backdropUrl;
    if (m.title) it.displayTitle = m.title;
    if (!it.year && m.year) it.year = m.year;
    if (it.type === 'show') for (const s of it.seasons) {
      const eps = m.tmdb ? meta['tv:' + m.tmdb + ':s' + s.n] : (m.tvmaze ? (meta['tvmaze:' + m.tvmaze] || []).filter(z => z.s === s.n) : null);
      if (!eps) continue;
      for (const ep of s.eps) {
        const x = eps.find(z => z.e === ep.e);
        if (!x) continue;
        if (!ep.title || /^\d+$/.test(ep.title) || /^episodio \d+$/i.test(ep.title)) ep.title = x.name;
        if (x.overview) ep.overview = x.overview;
        if (m.tmdb) ep._tmdbStill = x.still; else ep._stillUrl = x.still;
      }
    }
  }
}

// JSON compatto per il client (senza percorsi locali)
function publicItem(it) {
  const o = {};
  for (const k of Object.keys(it)) if (k[0] !== '_' && k !== 'seasons') o[k] = it[k];
  // versione delle immagini: cambia quando arrivano locandine/sfondi nuovi (la TV non usa la vecchia cache)
  const src = [it._poster, it._tmdbPoster, it._posterUrl, it._backdrop, it._tmdbBackdrop, it._backdropUrl, it._thumb, it._tmdbStill, it._stillUrl].join('|');
  let h = 0; for (let i = 0; i < src.length; i++) h = (h * 31 + src.charCodeAt(i)) | 0;
  o.iv = (h >>> 0).toString(36);
  if (it.type === 'show') o.seasons = it.seasons.map(s => ({ n: s.n, eps: s.eps.map(publicItem) }));
  return o;
}
function libraryJson() {
  if (!state.json) {
    const cfg = getConfig();
    state.json = JSON.stringify({
      version: state.version, name: cfg.name,
      libraries: cfg.libraries.map((l, i) => ({ id: i, name: l.name, type: l.type })),
      movies: state.movies.map(publicItem), shows: state.shows.map(publicItem)
    });
  }
  return state.json;
}

let watchTimer = null; const watchers = [];
function watch() {
  while (watchers.length) { try { watchers.pop().close(); } catch (e) { } }
  for (const lib of getConfig().libraries) for (const root of lib.paths || []) {
    try {
      watchers.push(fs.watch(root, { recursive: true }, (ev, name) => {
        if (name && !VIDEO_EXT.has(path.extname(name).toLowerCase())) return;
        clearTimeout(watchTimer);
        watchTimer = setTimeout(() => scan().catch(e => log('scan:', e.message)), 20000);
      }));
    } catch (e) { log('Impossibile monitorare', root, e.message); }
  }
}

module.exports = { onScanned: null, fetchFreeMeta, titleMatch, titleVariants, state, scan, watch, libraryJson, publicItem, cleanName, parseEpisode, metaKey, store };
