'use strict';
const fs = require('fs');
const path = require('path');
const https = require('https');
const { CACHE } = require('./util');
const ff = require('./ffmpeg');
const lib = require('./library');

const IMG = path.join(CACHE, 'img');
const TMDB = path.join(CACHE, 'tmdb');
fs.mkdirSync(IMG, { recursive: true });
fs.mkdirSync(TMDB, { recursive: true });
const inflight = new Map();

function download(url, dest) {
  return new Promise((resolve, reject) => {
    https.get(url, { timeout: 20000, headers: { 'User-Agent': 'AmerigosCinema/1.2 (home media server)' } }, res => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) { res.resume(); return resolve(download(new URL(res.headers.location, url).toString(), dest)); }
      if (res.statusCode !== 200) { res.resume(); return reject(new Error('HTTP ' + res.statusCode)); }
      const tmp = dest + '.part';
      const ws = fs.createWriteStream(tmp);
      res.pipe(ws);
      ws.on('finish', () => { fs.renameSync(tmp, dest); resolve(dest); });
      ws.on('error', reject);
    }).on('error', reject).on('timeout', function () { this.destroy(new Error('timeout')); });
  });
}

async function tmdbFile(p, size) {
  const dest = path.join(TMDB, size + '_' + p.replace(/[^\w.]/g, ''));
  if (fs.existsSync(dest)) return dest;
  return download('https://image.tmdb.org/t/p/' + size + p, dest);
}

async function urlFile(url) {
  const ext = (/\.(jpe?g|png|webp)(?:$|\?)/i.exec(url) || [0, 'jpg'])[1];
  const dest = path.join(TMDB, 'u_' + require('crypto').createHash('sha1').update(url).digest('hex').slice(0, 16) + '.' + ext);
  if (fs.existsSync(dest)) return dest;
  return download(url, dest);
}

// Etichetta della sorgente: se cambia (es. arriva la locandina vera), l'immagine in cache viene rigenerata
function sourceTag(it, kind) {
  let s;
  if (it.type === 'episode') s = kind === 'poster' ? 'show' : (it._thumb || it._tmdbStill || it._stillUrl || 'frame');
  else if (kind === 'poster') s = it._poster || it._tmdbPoster || it._posterUrl || (it.type === 'show' ? 'frame' : 'frame');
  else s = it._backdrop || it._tmdbBackdrop || it._backdropUrl || 'frame';
  if (s === 'show' && lib.state.items[it.showId]) return sourceTag(lib.state.items[it.showId], 'poster');
  return require('crypto').createHash('sha1').update(String(s)).digest('hex').slice(0, 6);
}

// kind: poster (2:3) | backdrop (16:9) | thumb (16:9, episodi)
async function resolveSource(it, kind) {
  if (it.type === 'episode') {
    if (kind === 'poster') { const show = lib.state.items[it.showId]; return show ? resolveSource(show, 'poster') : null; }
    if (it._thumb) return { file: it._thumb };
    if (it._tmdbStill) { try { return { file: await tmdbFile(it._tmdbStill, 'w780') }; } catch (e) { } }
    if (it._stillUrl) { try { return { file: await urlFile(it._stillUrl) }; } catch (e) { } }
    return { frame: it._file, at: Math.max(5, (it.dur || 600) * 0.2) };
  }
  if (it.type === 'show') {
    const first = it.seasons[0] && it.seasons[0].eps[0];
    if (kind === 'poster') {
      if (it._poster) return { file: it._poster };
      if (it._tmdbPoster) { try { return { file: await tmdbFile(it._tmdbPoster, 'w500') }; } catch (e) { } }
      if (it._posterUrl) { try { return { file: await urlFile(it._posterUrl) }; } catch (e) { } }
      return first ? { frame: first._file, at: Math.max(5, (first.dur || 600) * 0.3), crop: true } : null;
    }
    if (it._backdrop) return { file: it._backdrop };
    if (it._tmdbBackdrop) { try { return { file: await tmdbFile(it._tmdbBackdrop, 'w1280') }; } catch (e) { } }
    if (it._backdropUrl) { try { return { file: await urlFile(it._backdropUrl) }; } catch (e) { } }
    return first ? { frame: first._file, at: Math.max(5, (first.dur || 600) * 0.3) } : null;
  }
  // film
  if (kind === 'poster') {
    if (it._poster) return { file: it._poster };
    if (it._tmdbPoster) { try { return { file: await tmdbFile(it._tmdbPoster, 'w500') }; } catch (e) { } }
    if (it._posterUrl) { try { return { file: await urlFile(it._posterUrl) }; } catch (e) { } }
    return { frame: it._file, at: Math.max(10, (it.dur || 3600) * 0.15), crop: true };
  }
  if (it._backdrop) return { file: it._backdrop };
  if (it._tmdbBackdrop) { try { return { file: await tmdbFile(it._tmdbBackdrop, 'w1280') }; } catch (e) { } }
  if (it._backdropUrl) { try { return { file: await urlFile(it._backdropUrl) }; } catch (e) { } }
  return { frame: it._file, at: Math.max(10, (it.dur || 3600) * 0.25) };
}

async function getImage(id, kind, w) {
  const it = lib.state.items[id];
  if (!it) return null;
  kind = ['poster', 'backdrop', 'thumb'].indexOf(kind) >= 0 ? kind : 'poster';
  w = Math.max(80, Math.min(1920, parseInt(w, 10) || 300));
  w = Math.ceil(w / 20) * 20;
  const out = path.join(IMG, id + '_' + kind + '_' + w + '_' + sourceTag(it, kind) + '_2.jpg'); // _2: JPEG 4:2:0, compatibile con tutte le TV
  if (fs.existsSync(out)) return out;
  if (inflight.has(out)) return inflight.get(out);
  const p = (async () => {
    const src = await resolveSource(it, kind);
    if (!src) return null;
    const tmp = out.replace(/\.jpg$/, '.tmp.jpg');
    let args;
    if (src.file) {
      args = ['-y', '-i', src.file, '-vf', 'scale=' + w + ':-2:flags=lanczos,format=yuvj420p', '-frames:v', '1', '-q:v', '4', tmp];
    } else {
      const vf = (src.crop ? 'crop=ih*2/3:ih,' : '') + 'scale=' + w + ':-2,format=yuvj420p';
      args = ['-y', '-ss', String(Math.floor(src.at)), '-i', src.frame, '-map', '0:v:0', '-vf', vf, '-frames:v', '1', '-q:v', '4', tmp];
    }
    const r = await ff.queue(() => ff.run(args, { timeout: 45000 }), true);
    if (r.code !== 0 || !fs.existsSync(tmp)) return null;
    fs.renameSync(tmp, out);
    return out;
  })().finally(() => inflight.delete(out));
  inflight.set(out, p);
  return p;
}

module.exports = { getImage };
