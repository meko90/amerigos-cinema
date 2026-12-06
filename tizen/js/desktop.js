/* Amerigo's Cinema - desktop live
 * Modalità "fluido" (predefinita sulla TV): MPEG-TS riprodotto dal lettore hardware Samsung (AVPlay) → niente scatti, audio stabile.
 * Modalità "bassa latenza": MP4 frammentato via WebSocket + Media Source Extensions (ritardo minimo, utile per usare il mouse).
 */
'use strict';
var Desktop = {
  active: false, mode: 'smooth', preset: 'mid',
  ws: null, ms: null, sb: null, queue: [], v: null, timer: null, infoEl: null, spin: null,
  stats: { bytes: 0, t0: 0, kbps: 0, lat: 0 },
  presets: [
    { id: 'hi', name: 'Alta qualità', desc: '20 Mbps · 60 fps', q: 'bitrate=20M&fps=60' },
    { id: 'mid', name: 'Bilanciata', desc: '12 Mbps · 60 fps', q: 'bitrate=12M&fps=60' },
    { id: 'low', name: 'Wi-Fi debole', desc: '6 Mbps · 30 fps', q: 'bitrate=6M&fps=30' }
  ],
  preset_: function () { return Desktop.presets.filter(function (x) { return x.id === Desktop.preset; })[0] || Desktop.presets[1]; },

  start: function (onClose) {
    Desktop.onClose = onClose;
    Desktop.active = true;
    Desktop.preset = store('deskPreset') || 'mid';
    Desktop.mode = store('deskMode') || (HAS_AVPLAY ? 'smooth' : 'lowlat');
    if (!HAS_AVPLAY) Desktop.mode = 'lowlat';
    document.body.classList.add('playing');
    var ui = $('#player-ui');
    ui.innerHTML = '';
    ui.classList.remove('hidden');
    Desktop.spin = h('div', { class: 'spinner' });
    Desktop.infoEl = h('div', { class: 'desk-info' });
    ui.appendChild(Desktop.spin);
    ui.appendChild(Desktop.infoEl);
    Desktop.connect();
    Desktop.showInfo(6000);
  },
  connect: function () {
    Desktop.cleanup();
    Desktop.spin.classList.remove('hidden');
    Api.log('Desktop live: modo ' + Desktop.mode + ', ' + Desktop.preset_().desc);
    if (Desktop.mode === 'smooth') Desktop.connectAv(); else Desktop.connectMse();
    clearInterval(Desktop.timer);
    Desktop.timer = setInterval(Desktop.tick, 500);
  },

  // ---------- modalità fluida (AVPlay) ----------
  connectAv: function () {
    var av = webapis.avplay;
    document.body.classList.add('use-avplay');
    try { av.stop(); av.close(); } catch (e) { }
    if (!Desktop.avRetries) Desktop.avRetries = 0;
    av.open(Api.withKey(Api.base + '/desktop/live.ts?' + Desktop.preset_().q + '&r=' + Date.now()));
    av.setDisplayRect(0, 0, 1920, 1080);
    // buffer minimo: il ritardo resta intorno a 1-2 secondi, ma la riproduzione è hardware e regolare
    try { av.setBufferingParam('PLAYER_BUFFER_FOR_PLAY', 'PLAYER_BUFFER_SIZE_IN_SECOND', 1); } catch (e) { }
    try { av.setBufferingParam('PLAYER_BUFFER_FOR_RESUME', 'PLAYER_BUFFER_SIZE_IN_SECOND', 1); } catch (e) { }
    av.setListener({
      onbufferingstart: function () { Desktop.spin.classList.remove('hidden'); },
      onbufferingprogress: function () { },
      onbufferingcomplete: function () { Desktop.spin.classList.add('hidden'); },
      oncurrentplaytime: function () { },
      onstreamcompleted: function () { if (Desktop.active) setTimeout(Desktop.connect, 1000); },
      onerror: function (e) { Api.log('Desktop live errore AVPlay: ' + e); if (Desktop.active) { toast('Connessione al desktop persa, riprovo…'); setTimeout(Desktop.connect, 1500); } },
      onevent: function () { }, onsubtitlechange: function () { }, ondrmevent: function () { }
    });
    av.prepareAsync(function () { Desktop.avRetries = 0; av.play(); Desktop.spin.classList.add('hidden'); },
      function (e) {
        // succede se il PC sta ancora chiudendo la cattura precedente: si riprova da soli
        Desktop.avRetries = (Desktop.avRetries || 0) + 1;
        Api.log('Desktop live: avvio non riuscito (' + e + '), tentativo ' + Desktop.avRetries);
        if (Desktop.active && Desktop.avRetries <= 3) setTimeout(Desktop.connect, 1200);
        else toast('Impossibile avviare il desktop live');
      });
  },

  // ---------- modalità bassa latenza (MSE) ----------
  newVideo: function () {
    // un elemento <video> nuovo a ogni riconnessione: la TV non perde più l'audio quando si cambia qualità
    var old = $('#html-video');
    var v = document.createElement('video');
    v.id = 'html-video';
    v.setAttribute('playsinline', '');
    if (old) { try { old.pause(); old.removeAttribute('src'); old.load(); } catch (e) { } old.parentNode.replaceChild(v, old); }
    else document.body.insertBefore(v, document.body.firstChild);
    Desktop.v = v;
    return v;
  },
  connectMse: function () {
    document.body.classList.add('use-html-video');
    Desktop.newVideo();
    var ws = new WebSocket(Api.withKey(Api.base.replace(/^http/, 'ws') + '/ws/desktop?' + Desktop.preset_().q));
    ws.binaryType = 'arraybuffer';
    Desktop.ws = ws;
    Desktop.stats = { bytes: 0, t0: Date.now(), kbps: 0, lat: 0 };
    var expectInit = false;
    ws.onmessage = function (ev) {
      if (typeof ev.data === 'string') {
        var m = JSON.parse(ev.data);
        if (m.type === 'init') { Desktop.setupMse(m.mime); expectInit = true; }
        else if (m.type === 'error') toast(m.message);
        return;
      }
      Desktop.stats.bytes += ev.data.byteLength;
      if (expectInit) { expectInit = false; Desktop.queue.unshift(ev.data); }
      else Desktop.queue.push(ev.data);
      Desktop.pump();
    };
    ws.onclose = function () {
      if (!Desktop.active || Desktop.ws !== ws) return;
      toast('Connessione al desktop persa, riprovo…');
      setTimeout(function () { if (Desktop.active && Desktop.ws === ws) Desktop.connect(); }, 1500);
    };
  },
  setupMse: function (mime) {
    if (!window.MediaSource || !MediaSource.isTypeSupported(mime)) { toast('Formato non supportato: ' + mime, 5000); return; }
    Desktop.queue = [];
    Desktop.sb = null;
    var v = Desktop.ms ? Desktop.newVideo() : Desktop.v;
    var ms = new MediaSource();
    Desktop.ms = ms;
    v.src = URL.createObjectURL(ms);
    ms.addEventListener('sourceopen', function () {
      if (Desktop.ms !== ms) return;
      try {
        Desktop.sb = ms.addSourceBuffer(mime);
        Desktop.sb.addEventListener('updateend', Desktop.pump);
      } catch (e) { toast('MSE: ' + e.message); return; }
      Desktop.pump();
      v.muted = false;
      var p = v.play(); if (p && p.catch) p.catch(function () { });
    });
    v.onplaying = function () { Desktop.spin.classList.add('hidden'); };
  },
  pump: function () {
    var sb = Desktop.sb;
    if (!sb || sb.updating || !Desktop.queue.length) return;
    try { sb.appendBuffer(Desktop.queue.shift()); }
    catch (e) {
      if (e.name === 'QuotaExceededError') Desktop.trim(true);
      else if (Desktop.ws && Desktop.ws.readyState === 1) Desktop.ws.send(JSON.stringify({ type: 'keyframe' }));
    }
  },
  trim: function (force) {
    var sb = Desktop.sb, v = Desktop.v;
    if (!sb || sb.updating || !v.buffered.length) return;
    var start = v.buffered.start(0);
    if (force || v.currentTime - start > 30) { try { sb.remove(start, Math.max(start + 0.1, v.currentTime - 10)); } catch (e) { } }
  },
  tick: function () {
    if (Desktop.mode !== 'lowlat') { if (!Desktop.infoEl.classList.contains('hidden')) Desktop.renderInfo(); return; }
    var v = Desktop.v;
    if (!v || !v.buffered || !v.buffered.length) return;
    var end = v.buffered.end(v.buffered.length - 1);
    var lag = end - v.currentTime;
    Desktop.stats.lat = lag;
    // recupero dolce del ritardo: niente salti continui (erano la causa degli scatti)
    if (lag > 2.5) v.currentTime = end - 0.4;
    else if (lag > 0.8) { try { v.playbackRate = 1.08; } catch (e) { } }
    else if (v.playbackRate !== 1) { try { v.playbackRate = 1; } catch (e) { } }
    if (v.paused && lag > 0.3) { var p = v.play(); if (p && p.catch) p.catch(function () { }); }
    var now = Date.now();
    if (now - Desktop.stats.t0 >= 2000) {
      Desktop.stats.kbps = Math.round(Desktop.stats.bytes * 8 / (now - Desktop.stats.t0));
      Desktop.stats.bytes = 0; Desktop.stats.t0 = now;
      Desktop.trim(false);
    }
    if (!Desktop.infoEl.classList.contains('hidden')) Desktop.renderInfo();
  },

  // ---------- interfaccia ----------
  renderInfo: function () {
    var p = Desktop.preset_();
    var line2 = Desktop.mode === 'smooth' ? 'Modo fluido (lettore della TV)' :
      'Bassa latenza · ' + (Desktop.v && Desktop.v.videoWidth ? Desktop.v.videoWidth + '×' + Desktop.v.videoHeight + ' · ' : '') + (Desktop.stats.kbps / 1000).toFixed(1) + ' Mbps · ritardo ' + Math.round(Desktop.stats.lat * 1000) + ' ms';
    Desktop.infoEl.innerHTML = '<b>Desktop del PC</b><br>' + line2 + '<br>Qualità: ' + p.name + ' (' + p.desc + ')' +
      '<br><span style="color:#9a9aa4">▲ qualità e modalità · OK info · INDIETRO esci</span>';
  },
  showInfo: function (ms) {
    Desktop.infoEl.classList.remove('hidden');
    Desktop.renderInfo();
    clearTimeout(Desktop.infoTimer);
    if (ms) Desktop.infoTimer = setTimeout(function () { Desktop.infoEl.classList.add('hidden'); }, ms);
  },
  menu: function () {
    var panel = h('div', { class: 'side' }, [h('h2', { text: 'Desktop del PC' }), h('h3', { text: 'Qualità' })]);
    Desktop.presets.forEach(function (p) {
      var el = h('div', { class: 'opt f' + (p.id === Desktop.preset ? ' sel' : '') }, [p.name, h('small', { text: p.desc })]);
      el.onselect = function () { Layer.close(); Desktop.preset = p.id; store('deskPreset', p.id); Desktop.connect(); Desktop.showInfo(4000); };
      panel.appendChild(el);
    });
    if (HAS_AVPLAY) {
      panel.appendChild(h('h3', { text: 'Modalità' }));
      [['smooth', 'Fluida', 'ritardo ~1-2 s, nessuno scatto'], ['lowlat', 'Bassa latenza', 'ritardo minimo, per usare il mouse']].forEach(function (m) {
        var el = h('div', { class: 'opt f' + (m[0] === Desktop.mode ? ' sel' : '') }, [m[1], h('small', { text: m[2] })]);
        el.onselect = function () { Layer.close(); Desktop.mode = m[0]; store('deskMode', m[0]); Desktop.connect(); Desktop.showInfo(4000); };
        panel.appendChild(el);
      });
    }
    Layer.open(panel);
  },
  cleanup: function () {
    clearInterval(Desktop.timer);
    if (Desktop.ws) { var w = Desktop.ws; Desktop.ws = null; try { w.close(); } catch (e) { } }
    Desktop.queue = []; Desktop.sb = null; Desktop.ms = null;
    if (Desktop.v) { Desktop.v.onplaying = null; try { Desktop.v.pause(); Desktop.v.removeAttribute('src'); Desktop.v.load(); } catch (e) { } }
    if (HAS_AVPLAY) { try { webapis.avplay.stop(); webapis.avplay.close(); } catch (e) { } }
    document.body.classList.remove('use-avplay', 'use-html-video');
  },
  stop: function () {
    if (!Desktop.active) return;
    Desktop.active = false;
    Desktop.cleanup();
    Layer.close(true);
    $('#player-ui').classList.add('hidden');
    $('#player-ui').innerHTML = '';
    document.body.classList.remove('playing');
    if (Desktop.onClose) Desktop.onClose();
  },
  key: function (k) {
    if (k === KEY.BACK || k === KEY.ESC || k === KEY.BACKSPACE || k === KEY.STOP) return Desktop.stop();
    if (k === KEY.UP || k === KEY.GREEN) return Desktop.menu();
    if (k === KEY.ENTER || k === KEY.INFO) {
      if (Desktop.infoEl.classList.contains('hidden')) Desktop.showInfo(0); else Desktop.infoEl.classList.add('hidden');
    }
  }
};
