/* Amerigo's Cinema - player: AVPlay sulla TV Samsung, <video> nel browser */
'use strict';

// ---------- backend AVPlay ----------
function AvBackend() { this.cb = {}; }
AvBackend.prototype = {
  open: function (url, startSec, info, cb) {
    var av = webapis.avplay, self = this;
    this.cb = cb;
    document.body.classList.add('use-avplay');
    try { av.stop(); av.close(); } catch (e) { }
    av.open(url);
    av.setDisplayRect(0, 0, 1920, 1080);
    try { av.setDisplayMethod('PLAYER_DISPLAY_MODE_LETTER_BOX'); } catch (e) { }
    if (info.video && info.video.height > 1100) { try { av.setStreamingProperty('SET_MODE_4K', 'TRUE'); } catch (e) { } }
    av.setListener({
      onbufferingstart: function () { cb.buffering(true); },
      onbufferingprogress: function () { },
      onbufferingcomplete: function () { cb.buffering(false); },
      oncurrentplaytime: function (ms) { cb.time(ms / 1000); },
      onstreamcompleted: function () { cb.ended(); },
      onerror: function (e) { cb.error('Errore di riproduzione (' + e + ')'); },
      onevent: function () { },
      onsubtitlechange: function () { },
      ondrmevent: function () { }
    });
    // buffer più ampio: assorbe i cali della Wi-Fi senza interrompere la visione
    try { av.setBufferingParam('PLAYER_BUFFER_FOR_PLAY', 'PLAYER_BUFFER_SIZE_IN_SECOND', 8); } catch (e) { }
    try { av.setBufferingParam('PLAYER_BUFFER_FOR_RESUME', 'PLAYER_BUFFER_SIZE_IN_SECOND', 10); } catch (e) { }
    av.prepareAsync(function () {
      try { av.setSilentSubtitle(true); } catch (e) { }
      var go = function () { av.play(); cb.ready(); };
      if (startSec > 1) av.seekTo(Math.floor(startSec * 1000), go, go); else go();
    }, function (e) { cb.error('Impossibile aprire il video (' + e + ')'); });
  },
  play: function () { try { webapis.avplay.play(); } catch (e) { } },
  pause: function () { try { webapis.avplay.pause(); } catch (e) { } },
  seek: function (sec, done) {
    var d = function () { if (done) done(); };
    try { webapis.avplay.seekTo(Math.floor(sec * 1000), d, d); } catch (e) { d(); }
  },
  time: function () { try { return webapis.avplay.getCurrentTime() / 1000; } catch (e) { return 0; } },
  setAudio: function (n) {
    try {
      var tracks = webapis.avplay.getTotalTrackInfo().filter(function (t) { return t.type === 'AUDIO'; });
      if (tracks[n]) { webapis.avplay.setSelectTrack('AUDIO', tracks[n].index); return true; }
    } catch (e) { }
    return false;
  },
  stop: function () {
    try { webapis.avplay.stop(); } catch (e) { }
    try { webapis.avplay.close(); } catch (e) { }
    document.body.classList.remove('use-avplay');
  }
};

// ---------- backend HTML5 (browser / prove) ----------
function HtmlBackend() { this.v = $('#html-video'); }
HtmlBackend.prototype = {
  open: function (url, startSec, info, cb) {
    var v = this.v, started = false;
    document.body.classList.add('use-html-video');
    v.onwaiting = function () { cb.buffering(true); };
    v.onplaying = function () { cb.buffering(false); if (!started) { started = true; cb.ready(); } };
    v.ontimeupdate = function () { cb.time(v.currentTime); };
    v.onended = function () { cb.ended(); };
    v.onerror = function () { cb.error('Errore di riproduzione (' + (v.error ? v.error.code : '?') + ')'); };
    v.onloadedmetadata = function () { if (startSec > 1) v.currentTime = startSec; };
    v.src = url;
    var p = v.play();
    if (p && p.catch) p.catch(function () { });
  },
  play: function () { var p = this.v.play(); if (p && p.catch) p.catch(function () { }); },
  pause: function () { this.v.pause(); },
  seek: function (sec, done) { this.v.currentTime = sec; if (done) done(); },
  time: function () { return this.v.currentTime || 0; },
  setAudio: function () { return false; },
  stop: function () {
    var v = this.v;
    v.onwaiting = v.onplaying = v.ontimeupdate = v.onended = v.onerror = v.onloadedmetadata = null;
    v.pause(); v.removeAttribute('src'); v.load();
    document.body.classList.remove('use-html-video');
  }
};

// ---------- sottotitoli WebVTT ----------
function parseVtt(text) {
  var cues = [];
  var blocks = text.replace(/\r/g, '').split(/\n\n+/);
  var toSec = function (t) { var p = t.trim().split(':'); var s = 0; for (var i = 0; i < p.length; i++) s = s * 60 + parseFloat(p[i].replace(',', '.')); return s; };
  blocks.forEach(function (b) {
    var lines = b.split('\n');
    for (var i = 0; i < lines.length; i++) {
      var m = /([\d:.,]+)\s+-->\s+([\d:.,]+)/.exec(lines[i]);
      if (m) {
        var txt = lines.slice(i + 1).join('\n').replace(/<[^>]+>/g, '').replace(/\{\\[^}]*\}/g, '').trim();
        if (txt) cues.push({ a: toSec(m[1]), b: toSec(m[2]), t: txt });
        break;
      }
    }
  });
  return cues;
}

// ---------- player ----------
var Player = {
  active: false,
  backend: null,
  item: null, info: null, ctx: null,
  offset: 0, pos: 0, duration: 0,
  paused: false, buffering: false,
  seekTarget: null, seekTimer: null, seekStep: 10, lastSeekKey: 0,
  osdTimer: null, saveTimer: null, lastSaved: 0,
  cues: null, cueIdx: 0, subKey: null,
  next: null, nextTimer: null, nextShown: false, nextDismissed: false,

  // ctx: { show (per gli episodi), onClose }
  start: function (item, ctx, opts) {
    opts = opts || {};
    Player.item = item; Player.ctx = ctx || {};
    Player.active = true;
    Player.next = null; Player.nextShown = false; Player.nextDismissed = false;
    Player.rebuffers = []; Player.lightHinted = false; Player.bufStart = 0;
    Player.quality = opts.quality === 'light' ? 'light' : 'original';
    Player.backend = HAS_AVPLAY ? new AvBackend() : new HtmlBackend();
    document.body.classList.add('playing');
    Player.buildUi();
    Player.showSpinner(true);
    Player.askPlan(opts.audio).then(function (info) {
      if (info.error) throw new Error(info.error);
      Player.info = info;
      Player.duration = info.duration || item.dur || 0;
      // posizione di ripresa: quella richiesta, altrimenti la più recente tra server e TV
      var start = opts.from;
      if (start === undefined) {
        var local = store('pos.' + item.id);
        start = Math.max(info.resume || 0, local && Date.now() - local.t < 30 * 864e5 ? local.pos : 0);
        if (start < 15 || start > Player.duration - 30) start = 0;
      }
      Player.next = Player.nextEpisode();
      Api.log('Avvio "' + (item.title || '') + '": ' + info.mode + ' | ' + (info.plan || []).join(' / '));
      Player.autoSubs();
      Player.openAt(start);
      Player.showBadges();
    }).catch(function (e) { toast(e.message, 4000); Player.close(); });
  },

  // chiede al PC come riprodurre il titolo, con la qualità scelta (originale o leggera)
  askPlan: function (audio) {
    var bw = store('bw');
    return Api.get('/api/play/' + Player.item.id + '?client=' + (HAS_AVPLAY ? 'tizen' : 'browser') + '&quality=' + Player.quality +
      (bw && bw.mbps ? '&bw=' + bw.mbps : '') + (audio !== undefined && audio >= 0 ? '&audio=' + audio : ''));
  },
  // riapre il flusso dallo stesso punto dopo un cambio di audio o di qualità
  reopen: function (audio, msg) {
    var item = Player.item, subs = Player.info.subs;
    Player.showSpinner(true);
    return Player.askPlan(audio).then(function (ni) {
      if (ni.error) throw new Error(ni.error);
      if (!Player.active || Player.item !== item) return;
      var at = Player.pos;
      ni.subs = subs;
      Player.info = ni;
      Player.rebuffers = []; Player.bufStart = 0; clearTimeout(Player.bufTimer);
      Player.centerEl.classList.add('hidden');
      Player.backend.stop();
      Player.openAt(at);
      Player.showBadges();
      toast(msg);
    });
  },
  // comando manuale: versione originale <-> leggera
  setQuality: function (quality) {
    var old = Player.quality;
    if (quality === old) return;
    Player.quality = quality;
    Api.log('Qualità scelta: ' + (quality === 'light' ? 'leggera' : 'originale'));
    Player.reopen(Player.info.audioIndex, quality === 'light' ? 'Versione leggera' : 'Versione originale').catch(function (e) { Player.quality = old; Player.showSpinner(false); toast(e.message); });
  },

  openAt: function (sec) {
    var info = Player.info;
    var direct = info.mode === 'direct';
    var url = Api.base + info.url;
    Player.offset = direct ? 0 : sec;
    if (!direct) url += (url.indexOf('?') > 0 ? '&' : '?') + 't=' + sec.toFixed(1);
    url = Api.withKey(url);
    Player.pos = sec;
    Player.paused = false;
    Player.openedAt = Date.now();
    Player.watchStart(sec);
    Player.showSpinner(true);
    Player.render();
    Player.backend.open(url, direct ? sec : 0, info, {
      ready: function () {
        Player.showSpinner(false);
        if (direct && info.audioIndex > 0) Player.backend.setAudio(info.audioIndex);
        Player.showOsd();
      },
      buffering: function (b) { Player.buffering = b; Player.showSpinner(b); Player.onBuffering(b); },
      time: function (t) { Player.onTime(Player.offset + t); },
      ended: function () { Player.onEnded(); },
      error: function (m) {
        // se la TV non accetta il flusso Matroska, si riprova subito in MPEG-TS
        if (Player.info && /\.mkv\?/.test(Player.info.url) && !Player.info.tsRetry) {
          Player.info.tsRetry = true;
          Player.info.url = Player.info.url.replace('.mkv?', '.ts?');
          Player.backend.stop();
          Player.openAt(Player.pos);
          return;
        }
        Api.log('Errore di riproduzione: ' + m + ' (' + Player.info.url + ')');
        toast(m, 5000); Player.close();
      }
    });
    clearInterval(Player.saveTimer);
    Player.saveTimer = setInterval(function () { Player.saveProgress(); }, 10000);
  },

  onTime: function (t) {
    if (!Player.active) return;
    Player.pos = t;
    Player.checkStarted(t);
    Player.renderSubs();
    if (!Player.osd.classList.contains('off')) Player.renderBar();
    // copia locale continua della posizione (se la TV si spegne all'improvviso)
    if (Math.abs(t - Player.lastSaved) > 5) { Player.lastSaved = t; store('pos.' + Player.item.id, { pos: Math.floor(t), t: Date.now() }); }
    Player.checkNextUp();
  },

  saveProgress: function (final, watched) {
    if (!Player.item || Player.pos < 5) return;
    var body = { id: Player.item.id, position: Player.pos, duration: Player.duration };
    if (watched || (final && Player.duration && Player.pos / Player.duration > 0.92)) body.watched = true;
    var id = Player.item.id;
    if (body.watched) store('pos.' + id, null);
    return Api.post('/api/progress', body).then(function (p) { App.progress[id] = p; }).catch(function () { });
  },

  // ----- interfaccia -----
  buildUi: function () {
    var ui = $('#player-ui');
    ui.innerHTML = '';
    ui.classList.remove('hidden');
    var it = Player.item, show = Player.ctx.show;
    var title = show ? (show.displayTitle || show.title) : (it.displayTitle || it.title);
    var sub = show ? 'S' + it.s + ':E' + it.e + (it.title ? '  ' + it.title : '') : (it.year ? String(it.year) : '');
    Player.subsEl = h('div', { class: 'subs size-' + (store('subSize') || 'm') });
    Player.fill = h('div', { class: 'pfill' });
    Player.knob = h('div', { class: 'pknob' });
    Player.seekEl = h('div', { class: 'pseek hidden' });
    Player.tEnd = h('div', { class: 'ptime' });
    Player.badgesEl = h('div', { class: 'badges off' });
    Player.osd = h('div', { class: 'osd' }, [
      h('div', { class: 'osd-top' }),
      h('div', { class: 'osd-bottom' }, [
        h('div', { class: 'osd-title', text: title }),
        sub ? h('div', { class: 'osd-sub', text: sub }) : null,
        h('div', { class: 'pline' }, [h('div', { class: 'pbar' }, [Player.fill, Player.knob, Player.seekEl]), Player.tEnd]),
        h('div', { class: 'phint', text: '◀ ▶ avanti/indietro    OK pausa    ▲ qualità, audio e sottotitoli    ▼ info sul flusso    INDIETRO esci' })
      ])
    ]);
    Player.centerEl = h('div', { class: 'center-icon pause hidden' });
    Player.spin = h('div', { class: 'spinner hidden' });
    ui.appendChild(Player.subsEl);
    ui.appendChild(Player.osd);
    ui.appendChild(Player.badgesEl);
    ui.appendChild(Player.centerEl);
    ui.appendChild(Player.spin);
  },
  // Badge in alto a sinistra a inizio visione (4K, HDR10, Dolby Atmos...)
  showBadges: function (stay) {
    var info = Player.info, el = Player.badgesEl;
    if (!info || !el) return;
    el.innerHTML = '';
    (info.badges || []).forEach(function (b) {
      var cls = /HDR|VISION|HLG/.test(b) ? ' hdr' : /ATMOS|DTS:X/.test(b) ? ' atmos' : '';
      el.appendChild(h('span', { class: 'badge-x' + cls, text: b }));
    });
    var mode = info.mode === 'direct' ? 'Riproduzione diretta · qualità originale' : info.mode === 'remux' ? 'Video originale · audio adattato dal PC' : info.quality === 'light' ? 'Versione leggera · ricodificata dal PC' : 'Video convertito dal PC';
    el.appendChild(h('span', { class: 'mode', text: mode }));
    el.classList.remove('off');
    clearTimeout(Player.badgeTimer);
    if (!stay) Player.badgeTimer = setTimeout(function () { el.classList.add('off'); }, 7000);
  },
  toggleInfo: function () {
    var ui = $('#player-ui');
    var ex = $('.info-panel', ui);
    if (ex) { ex.parentNode.removeChild(ex); Player.badgesEl.classList.add('off'); return; }
    var info = Player.info;
    var p = h('div', { class: 'info-panel' }, [h('h3', { text: 'STRATEGIA DI RIPRODUZIONE' })]);
    (info.plan || []).forEach(function (l) { p.appendChild(h('div', { text: '• ' + l })); });
    var bw = store('bw');
    p.appendChild(h('div', { style: 'color:#8d8d97;margin-top:10px', text: 'File: ' + Math.round((info.bitrate || 0) / 1000) + ' Mbps' + (bw ? '  ·  Wi-Fi TV: ' + bw.mbps + ' Mbps' : '') }));
    ui.appendChild(p);
    Player.showBadges(true);
  },
  render: function () { Player.renderBar(); },
  renderBar: function () {
    var d = Player.duration || 1;
    var shown = Player.seekTarget !== null ? Player.seekTarget : Player.pos;
    var p = Math.min(1, Player.pos / d);
    Player.fill.style.width = (p * 100) + '%';
    Player.knob.style.left = (Math.min(1, shown / d) * 100) + '%';
    Player.tEnd.textContent = fmtTime(Math.max(0, d - shown));
    if (Player.seekTarget !== null) {
      Player.seekEl.classList.remove('hidden');
      Player.seekEl.style.left = (Math.min(1, Player.seekTarget / d) * 100) + '%';
      Player.seekEl.textContent = fmtTime(Player.seekTarget);
    } else Player.seekEl.classList.add('hidden');
  },
  showSpinner: function (b) { if (Player.spin) Player.spin.classList.toggle('hidden', !b); },
  showOsd: function (stay) {
    Player.osd.classList.remove('off');
    Player.subsEl.classList.add('up');
    Player.renderBar();
    clearTimeout(Player.osdTimer);
    if (!stay && !Player.paused) Player.osdTimer = setTimeout(Player.hideOsd, 4000);
  },
  hideOsd: function () {
    if (Player.paused || Player.seekTarget !== null) return;
    Player.osd.classList.add('off');
    Player.subsEl.classList.remove('up');
  },

  // ----- sottotitoli -----
  autoSubs: function () {
    var subs = Player.info.subs || [];
    var lang = store('subLang');
    var pick = null;
    if (lang === 'off') pick = null;
    else if (lang) pick = subs.filter(function (s) { return s.lang === lang && !s.forced; })[0] || null;
    if (!pick) pick = subs.filter(function (s) { return s.forced && (s.lang === 'ita' || s.lang === 'it'); })[0] || null;
    Player.setSub(pick ? pick.key : null, true);
  },
  setSub: function (key, silent) {
    Player.subKey = key; Player.cues = null; Player.cueIdx = 0;
    Player.subsEl.textContent = '';
    if (!key) return;
    Api.xhr('GET', '/sub/' + Player.item.id + '/' + key + '.vtt', null, 60000).then(function (txt) {
      if (Player.subKey !== key) return;
      Player.cues = parseVtt(String(txt));
      if (!silent) toast('Sottotitoli attivati');
    }).catch(function () { toast('Sottotitoli non disponibili'); });
  },
  renderSubs: function () {
    var c = Player.cues;
    if (!c || !c.length) return;
    var t = Player.pos, i = Player.cueIdx;
    if (i >= c.length || c[i].a > t) i = 0;
    while (i < c.length - 1 && c[i].b < t) i++;
    Player.cueIdx = i;
    var txt = (c[i] && c[i].a <= t && c[i].b >= t) ? c[i].t : '';
    if (Player.subsEl._t !== txt) { Player.subsEl._t = txt; Player.subsEl.innerHTML = ''; txt.split('\n').forEach(function (l, k) { if (k) Player.subsEl.appendChild(h('br')); Player.subsEl.appendChild(document.createTextNode(l)); }); }
  },

  // ----- comandi -----
  togglePause: function () {
    if (Player.paused) { Player.backend.play(); Player.paused = false; Player.centerEl.classList.add('hidden'); Player.showOsd(); }
    else { Player.backend.pause(); Player.paused = true; Player.centerEl.classList.remove('hidden'); Player.showOsd(true); Player.saveProgress(); }
  },
  seekBy: function (delta) {
    var now = Date.now();
    if (now - Player.lastSeekKey > 900) Player.seekStep = Math.abs(delta);
    else Player.seekStep = Math.min(600, Player.seekStep * 1.25);
    Player.lastSeekKey = now;
    var step = delta > 0 ? Player.seekStep : -Player.seekStep;
    var base = Player.seekTarget !== null ? Player.seekTarget : Player.pos;
    Player.seekTarget = Math.max(0, Math.min((Player.duration || 1e9) - 3, base + step));
    Player.showOsd(true);
    clearTimeout(Player.seekTimer);
    Player.seekTimer = setTimeout(Player.commitSeek, 850);
  },
  commitSeek: function () {
    clearTimeout(Player.seekTimer);
    if (Player.seekTarget === null) return;
    var t = Player.seekTarget;
    Player.seekTarget = null;
    Player.lastSeekAt = Date.now();
    Player.pos = t;
    Player.cueIdx = 0;
    if (t < (Player.nextAt() || 1e9) - 5) { Player.hideNextUp(); Player.nextDismissed = false; }
    if (Player.info.mode === 'direct') {
      Player.watchStart(t);
      Player.showSpinner(true);
      Player.backend.seek(t, function () { Player.showSpinner(false); });
      if (Player.paused) { Player.backend.play(); Player.paused = false; Player.centerEl.classList.add('hidden'); }
    } else {
      Player.backend.stop();
      Player.openAt(t);
    }
    Player.saveProgress();
    Player.showOsd();
  },
  setAudio: function (n) {
    var info = Player.info;
    var tr = info.audio[n];
    if (!tr || n === info.audioIndex) return;
    if (info.mode === 'direct' && tr.ok !== false && Player.backend.setAudio(n)) { info.audioIndex = n; toast('Audio: ' + langName(tr.lang)); return; }
    // Traccia non riproducibile dalla TV: il PC la converte
    Player.reopen(n, 'Audio: ' + langName(tr.lang)).catch(function (e) { Player.showSpinner(false); toast(e.message); });
  },
  openMenu: function () {
    var info = Player.info;
    if (!info) return;
    var panel = h('div', { class: 'side' }, [h('h2', { text: 'Qualità, audio e sottotitoli' })]);
    var track = h('div', { class: 'track' });
    panel.appendChild(h('div', { class: 'sy', style: 'height:900px', data: { anchor: '20' } }, [track]));
    track.appendChild(h('h3', { text: 'Qualità video' }));
    var light = info.lightMbps > 0;
    [['original', 'Originale', Math.round((info.bitrate || 0) / 1000) + ' Mbps · ' + (info.quality === 'original' && info.mode === 'transcode' ? 'convertito: formato non supportato' : 'video intatto')],
      ['light', 'Leggera', light ? info.lightMbps + ' Mbps · ricodificata dal PC' : 'il file è già leggero']].forEach(function (z) {
      var el = h('div', { class: 'opt f' + (Player.quality === z[0] ? ' sel' : '') }, [z[1], h('small', { text: z[2] })]);
      el.onselect = function () { if (z[0] === 'light' && !light) { toast('Il file è già leggero'); return; } Layer.close(); Player.setQuality(z[0]); };
      track.appendChild(el);
    });
    track.appendChild(h('h3', { text: 'Audio' }));
    info.audio.forEach(function (a) {
      var el = h('div', { class: 'opt f' + (a.n === info.audioIndex ? ' sel' : '') }, [langName(a.lang), h('small', { text: (a.label || a.codec) + (a.title ? ' · ' + a.title : '') + (a.ok === false ? ' · convertito dal PC' : '') })]);
      el.onselect = function () { Layer.close(); Player.setAudio(a.n); };
      track.appendChild(el);
    });
    track.appendChild(h('h3', { text: 'Sottotitoli' }));
    var off = h('div', { class: 'opt f' + (!Player.subKey ? ' sel' : '') }, ['Disattivati']);
    off.onselect = function () { Layer.close(); store('subLang', 'off'); Player.setSub(null); toast('Sottotitoli disattivati'); };
    track.appendChild(off);
    (info.subs || []).forEach(function (s) {
      var el = h('div', { class: 'opt f' + (s.key === Player.subKey ? ' sel' : '') }, [langName(s.lang), h('small', { text: [s.forced ? 'Forzati' : '', s.title, (s.codec || '').toUpperCase()].filter(Boolean).join(' · ') })]);
      el.onselect = function () { Layer.close(); store('subLang', s.lang); Player.setSub(s.key); };
      track.appendChild(el);
    });
    track.appendChild(h('h3', { text: 'Dimensione sottotitoli' }));
    [['s', 'Piccoli'], ['m', 'Medi'], ['l', 'Grandi']].forEach(function (z) {
      var el = h('div', { class: 'opt f' + ((store('subSize') || 'm') === z[0] ? ' sel' : '') }, [z[1]]);
      el.onselect = function () { Layer.close(); store('subSize', z[0]); Player.subsEl.className = 'subs size-' + z[0] + (Player.osd.classList.contains('off') ? '' : ' up'); };
      track.appendChild(el);
    });
    Layer.open(panel);
  },

  // ----- rete lenta -----
  // La qualità non cambia mai da sola: se la TV si ferma a caricare si suggerisce soltanto il comando manuale.
  onBuffering: function (b) {
    var now = Date.now();
    var settling = now - (Player.openedAt || 0) < 8000 || now - (Player.lastSeekAt || 0) < 6000;
    if (b) {
      if (settling) return;
      Player.bufStart = now;
      clearTimeout(Player.bufTimer);
      Player.bufTimer = setTimeout(function () { if (Player.buffering) Player.hintLight(); }, 5000);
    } else if (Player.bufStart) {
      clearTimeout(Player.bufTimer);
      var secs = (now - Player.bufStart) / 1000;
      Player.bufStart = 0;
      Player.rebuffers = (Player.rebuffers || []).filter(function (t) { return now - t < 240000; });
      Player.rebuffers.push(now);
      Api.log('Buffering di ' + secs.toFixed(1) + ' s a ' + fmtTime(Player.pos) + ' (' + (Player.item.title || '') + ', modo ' + Player.info.mode + ')');
      if (Player.rebuffers.length >= 2) Player.hintLight();
    }
  },
  // Dopo un avvio o un salto onBuffering non basta (i primi secondi di caricamento sono normali):
  // si controlla che il tempo del film avanzi davvero, e si annota nel registro quanto ci ha messo.
  watchStart: function (sec) {
    clearTimeout(Player.startTimer);
    Player.starting = { pos: sec, at: Date.now() };
    Player.startTimer = setTimeout(function () {
      if (!Player.active || !Player.starting || Player.paused) return;
      Api.log('Fermo da 12 s a ' + fmtTime(sec) + ' (' + (Player.item.title || '') + ', modo ' + Player.info.mode + ')');
      Player.hintLight();
    }, 12000);
  },
  checkStarted: function (t) {
    var s = Player.starting;
    if (!s) return;
    var secs = (Date.now() - s.at) / 1000, adv = t - s.pos;
    if (adv < 0.5 || adv > secs + 3) return; // non ancora partito, o tempo di prima del salto
    Player.starting = null;
    clearTimeout(Player.startTimer);
    Api.log('Partito dopo ' + secs.toFixed(1) + ' s da ' + fmtTime(s.pos) + ' (' + (Player.item.title || '') + ', modo ' + Player.info.mode + ')');
  },
  hintLight: function () {
    if (Player.lightHinted || Player.quality === 'light' || !(Player.info.lightMbps > 0)) return;
    Player.lightHinted = true;
    toast('Rete lenta: premi ▲ per passare alla versione leggera', 6000);
  },

  // ----- episodio successivo -----
  nextEpisode: function () {
    var show = Player.ctx.show, it = Player.item;
    if (!show || it.type !== 'episode') return null;
    var all = [];
    show.seasons.forEach(function (s) { if (s.n > 0) all = all.concat(s.eps); });
    var i = all.map(function (e) { return e.id; }).indexOf(it.id);
    return i >= 0 && i < all.length - 1 ? all[i + 1] : null;
  },
  // momento in cui proporre il prossimo episodio: inizio dei titoli di coda, o gli ultimi 25 secondi
  nextAt: function () {
    var d = Player.duration;
    if (!Player.next || !d) return 0;
    var c = Player.info && Player.info.credits;
    if (c && c > d * 0.6 && c < d - 5) return c;
    return Math.max(d * 0.5, d - 25);
  },
  checkNextUp: function () {
    if (!Player.next || Player.nextShown || Player.nextDismissed || Player.seekTarget !== null) return;
    var at = Player.nextAt();
    if (at && Player.pos >= at) Player.showNextUp();
  },
  showNextUp: function () {
    var next = Player.next;
    Player.nextShown = true;
    var auto = store('autoNext') !== false;
    var secs = 15;
    var bar = h('div', { class: 'nu-bar' });
    var bPlay = h('div', { class: 'btn primary small f' }, [h('span', { class: 'ico ico-play' }), 'Riproduci ora']);
    var bStay = h('div', { class: 'btn small f', text: 'Guarda i titoli' });
    var box = h('div', { class: 'next-up' }, [
      h('div', { class: 'nu-img', style: 'background-image:url("' + Api.img(next.id, 'thumb', 420) + '")' }, [bar]),
      h('div', { class: 'nu-body' }, [
        h('h3', { text: 'PROSSIMO EPISODIO' + (auto ? ' TRA ' + secs + ' S' : '') }),
        h('p', { text: 'S' + next.s + ':E' + next.e + (next.title ? '  ' + next.title : '') }),
        h('div', { style: 'display:flex' }, [bPlay, bStay])
      ])
    ]);
    var head = $('h3', box);
    bPlay.onselect = function () { Player.playNext(); };
    bStay.onselect = function () { Player.nextDismissed = true; Player.hideNextUp(); };
    $('#player-ui').appendChild(box);
    Player.nextBox = box;
    Layer.open(null, box);
    if (!auto) return;
    var t0 = Date.now();
    bar.style.transition = 'width ' + secs + 's linear';
    setTimeout(function () { bar.style.width = '100%'; }, 50);
    Player.nextTimer = setInterval(function () {
      var left = secs - Math.floor((Date.now() - t0) / 1000);
      head.textContent = 'PROSSIMO EPISODIO TRA ' + Math.max(0, left) + ' S';
      if (left <= 0) Player.playNext();
    }, 250);
  },
  hideNextUp: function () {
    clearInterval(Player.nextTimer);
    if (Player.nextBox) {
      if (Nav.scope === Player.nextBox) Layer.close();
      if (Player.nextBox.parentNode) Player.nextBox.parentNode.removeChild(Player.nextBox);
      Player.nextBox = null;
    }
  },
  playNext: function () {
    var next = Player.next;
    if (!next) return;
    clearInterval(Player.nextTimer);
    Player.saveProgress(true, true); // l'episodio corrente è considerato visto
    Layer.close(true);
    var ctx = Player.ctx;
    Player.teardown();
    Player.start(next, ctx, { from: 0, quality: Player.quality }); // la qualità scelta vale anche per gli episodi seguenti
  },

  onEnded: function () {
    Player.pos = Player.duration;
    if (Player.next && store('autoNext') !== false) { Player.playNext(); return; }
    if (Player.next && !Player.nextShown) { Player.saveProgress(true, true); Player.nextDismissed = false; Player.showNextUp(); return; }
    Player.saveProgress(true, true);
    Player.close();
  },
  teardown: function () {
    clearInterval(Player.saveTimer); clearTimeout(Player.osdTimer); clearTimeout(Player.seekTimer); clearInterval(Player.nextTimer); clearTimeout(Player.badgeTimer); clearTimeout(Player.bufTimer); clearTimeout(Player.startTimer);
    Player.starting = null;
    if (Player.backend) Player.backend.stop();
    Player.backend = null;
    Player.cues = null;
    Player.nextBox = null;
  },
  close: function () {
    if (!Player.active) return;
    var save = Player.saveProgress(true);
    Player.teardown();
    Player.active = false;
    Layer.close(true);
    $('#player-ui').classList.add('hidden');
    $('#player-ui').innerHTML = '';
    document.body.classList.remove('playing');
    var cb = Player.ctx && Player.ctx.onClose;
    Promise.resolve(save).then(function () { if (cb) cb(); });
  },

  key: function (k) {
    if (k === KEY.BACK || k === KEY.ESC || k === KEY.BACKSPACE || k === KEY.STOP) {
      if ($('.info-panel')) { Player.toggleInfo(); return; }
      if (Player.seekTarget !== null) { Player.seekTarget = null; Player.renderBar(); Player.showOsd(); return; }
      Player.close(); return;
    }
    if (k === KEY.LEFT) return Player.seekBy(-10);
    if (k === KEY.RIGHT) return Player.seekBy(10);
    if (k === KEY.RW) return Player.seekBy(-30);
    if (k === KEY.FF) return Player.seekBy(30);
    if (k === KEY.ENTER) { if (Player.seekTarget !== null) Player.commitSeek(); else Player.togglePause(); return; }
    if (k === KEY.PLAYPAUSE) return Player.togglePause();
    if (k === KEY.PLAY) { if (Player.paused) Player.togglePause(); return; }
    if (k === KEY.PAUSE) { if (!Player.paused) Player.togglePause(); return; }
    if (k === KEY.UP || k === KEY.GREEN) return Player.openMenu();
    if (k === KEY.DOWN || k === KEY.INFO) return Player.toggleInfo();
    if (k === KEY.NEXT) { if (Player.next) Player.playNext(); return; }
    Player.showOsd();
  }
};

// ---------- pannelli sovrapposti ----------
var Layer = {
  stack: [],
  open: function (panel, scopeEl) {
    var prev = { scope: Nav.scope, cur: Nav.cur };
    var ov = null;
    if (panel) {
      ov = h('div', { class: 'overlay' }, [panel]);
      $('#layer').appendChild(ov);
    }
    Layer.stack.push({ ov: ov, prev: prev });
    Nav.scope = panel || scopeEl;
    Nav.focus(Nav.first(Nav.scope));
  },
  close: function (all) {
    do {
      var top = Layer.stack.pop();
      if (!top) break;
      if (top.ov && top.ov.parentNode) top.ov.parentNode.removeChild(top.ov);
      if (top.ov === null && Nav.scope && Nav.scope.parentNode && Nav.scope.classList.contains('next-up')) Nav.scope.parentNode.removeChild(Nav.scope);
      Nav.scope = top.prev.scope;
      if (top.prev.cur && document.body.contains(top.prev.cur)) Nav.focus(top.prev.cur, true); else Nav.cur = null;
    } while (all && Layer.stack.length);
  },
  isOpen: function () { return Layer.stack.length > 0; }
};
