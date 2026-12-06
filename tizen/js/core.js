var APP_VERSION = '1.3.0';
/* Amerigo's Cinema - nucleo: utilità, API, tasti, navigazione spaziale */
'use strict';
var IS_TIZEN = typeof window.tizen !== 'undefined';
var HAS_AVPLAY = typeof window.webapis !== 'undefined' && !!window.webapis.avplay;

// ---------- utilità ----------
function $(sel, root) { return (root || document).querySelector(sel); }
function $$(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
function h(tag, attrs, children) {
  var el = document.createElement(tag);
  if (attrs) for (var k in attrs) {
    var v = attrs[k];
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else if (k === 'html') el.innerHTML = v;
    else if (k === 'style') el.style.cssText = v;
    else if (k.slice(0, 2) === 'on') el[k] = v;
    else if (k === 'data') { for (var d in v) el.dataset[d] = v[d]; }
    else el.setAttribute(k, v);
  }
  if (children) (Array.isArray(children) ? children : [children]).forEach(function (c) {
    if (c === null || c === undefined || c === false) return;
    el.appendChild(typeof c === 'string' || typeof c === 'number' ? document.createTextNode(String(c)) : c);
  });
  return el;
}
function pad2(n) { return (n < 10 ? '0' : '') + n; }
function fmtTime(s) {
  s = Math.max(0, Math.floor(s || 0));
  var hh = Math.floor(s / 3600), mm = Math.floor((s % 3600) / 60), ss = s % 60;
  return (hh ? hh + ':' + pad2(mm) : mm) + ':' + pad2(ss);
}
function fmtDur(s) {
  s = Math.round((s || 0) / 60);
  if (s < 60) return s + ' min';
  return Math.floor(s / 60) + ' h ' + (s % 60 ? (s % 60) + ' min' : '');
}
function langName(code) {
  var m = { ita: 'Italiano', it: 'Italiano', eng: 'Inglese', en: 'Inglese', fre: 'Francese', fra: 'Francese', fr: 'Francese', ger: 'Tedesco', deu: 'Tedesco', de: 'Tedesco',
    spa: 'Spagnolo', es: 'Spagnolo', jpn: 'Giapponese', ja: 'Giapponese', por: 'Portoghese', pt: 'Portoghese', rus: 'Russo', ru: 'Russo', chi: 'Cinese', zho: 'Cinese', kor: 'Coreano', und: 'Sconosciuta' };
  return m[code] || (code ? code.toUpperCase() : 'Sconosciuta');
}
function channelsName(n) { return n >= 8 ? '7.1' : n >= 6 ? '5.1' : n === 1 ? 'Mono' : 'Stereo'; }
var toastTimer = null;
function toast(msg, ms) {
  var t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(function () { t.classList.remove('show'); }, ms || 2500);
}
function store(key, val) {
  if (val === undefined) { try { return JSON.parse(localStorage.getItem('sb.' + key)); } catch (e) { return null; } }
  localStorage.setItem('sb.' + key, JSON.stringify(val));
}

// ---------- API ----------
var Api = {
  base: '',
  token: null, // chiave di accesso ricevuta dal PC dopo l'abbinamento
  xhr: function (method, url, body, timeout) {
    return new Promise(function (resolve, reject) {
      var x = new XMLHttpRequest();
      x.open(method, url.indexOf('http') === 0 ? url : Api.base + url);
      x.timeout = timeout || 15000;
      if (Api.token) x.setRequestHeader('X-Token', Api.token);
      x.onload = function () {
        if (x.status >= 200 && x.status < 300) { try { resolve(JSON.parse(x.responseText)); } catch (e) { resolve(x.responseText); } }
        else {
          // chiave mancante o revocata dal PC: si torna all'abbinamento
          if (x.status === 401 && window.Main && Main.needPairing) Main.needPairing();
          var er = new Error(x.status === 401 ? 'Questa TV non è autorizzata dal PC' : 'HTTP ' + x.status); er.status = x.status; reject(er);
        }
      };
      x.onerror = function () { reject(new Error('Rete non raggiungibile')); };
      x.ontimeout = function () { reject(new Error('Timeout')); };
      if (body) { x.setRequestHeader('Content-Type', 'application/json'); x.send(JSON.stringify(body)); } else x.send();
    });
  },
  get: function (url, t) { return Api.xhr('GET', url, null, t); },
  post: function (url, body) { return Api.xhr('POST', url, body); },
  img: function (id, kind, w) { var it = window.App && App.byId[id]; return Api.withKey(Api.base + '/img/' + id + '?kind=' + (kind || 'poster') + '&w=' + (w || 300) + (it && it.iv ? '&v=' + it.iv : '')); },
  // per gli indirizzi aperti direttamente dal lettore video o dalle immagini (che non possono inviare intestazioni)
  withKey: function (url) { return Api.token ? url + (url.indexOf('?') >= 0 ? '&' : '?') + 'k=' + encodeURIComponent(Api.token) : url; },
  ping: function (base, timeout) {
    return Api.get(base + '/api/ping', timeout || 1500).then(function (r) { if (r && r.app === 'streambox') return { base: base, name: r.name }; throw new Error('no'); });
  }
};

// ---------- tasti ----------
var KEY = { LEFT: 37, UP: 38, RIGHT: 39, DOWN: 40, ENTER: 13, BACK: 10009, ESC: 27, BACKSPACE: 8,
  PLAY: 415, PAUSE: 19, PLAYPAUSE: 10252, STOP: 413, FF: 417, RW: 412, NEXT: 10233, PREV: 10232,
  RED: 403, GREEN: 404, YELLOW: 405, BLUE: 406, INFO: 457, CHUP: 427, CHDOWN: 428 };
function registerTizenKeys() {
  if (!IS_TIZEN || !tizen.tvinputdevice) return;
  var keys = ['MediaPlayPause', 'MediaPlay', 'MediaPause', 'MediaStop', 'MediaFastForward', 'MediaRewind', 'MediaTrackNext', 'MediaTrackPrevious',
    'ColorF0Red', 'ColorF1Green', 'ColorF2Yellow', 'ColorF3Blue', 'Info', 'ChannelUp', 'ChannelDown'];
  try { tizen.tvinputdevice.registerKeyBatch(keys); } catch (e) { keys.forEach(function (k) { try { tizen.tvinputdevice.registerKey(k); } catch (e2) { } }); }
}

// ---------- caricamento delle immagini ----------
// Niente IntersectionObserver: sul browser delle TV Samsung 2018 non scatta per gli elementi dentro le righe
// che scorrono (con transform), e le locandine non apparivano. Si controlla a mano cosa è vicino allo schermo.
var Lazy = {
  pending: [], errors: 0, loaded: 0, timer: null,
  init: function () {
    // riepilogo diagnostico una volta, dopo l'apertura dell'app
    setTimeout(function () {
      Api.log('Immagini dopo 6 s: ' + Lazy.loaded + ' caricate, ' + Lazy.errors + ' errori, ' + Lazy.pending.length + ' in attesa (schermo ' + window.innerWidth + 'x' + window.innerHeight + ')');
    }, 6000);
  },
  load: function (img) {
    if (!img.dataset.src) return;
    img.onload = function () {
      img.classList.add('ok');
      Lazy.loaded++;
    };
    img.onerror = function () {
      img.style.display = 'none';
      if (++Lazy.errors <= 3) Api.log('Immagine NON caricata sulla TV: ' + img.src);
    };
    img.src = img.dataset.src;
    delete img.dataset.src;
  },
  img: function (src) {
    var img = h('img', { alt: '' });
    img.dataset.src = src;
    Lazy.pending.push(img);
    Lazy.schedule(0);
    return img;
  },
  schedule: function (ms) {
    clearTimeout(Lazy.timer);
    Lazy.timer = setTimeout(Lazy.check, ms === undefined ? 120 : ms);
  },
  // carica le immagini entro ~1 schermo di distanza da quello visibile
  check: function () {
    var k = window.UI_SCALE || 1;
    var W = window.innerWidth, H = window.innerHeight;
    var mx = 900 * k, my = 700 * k;
    var keep = [];
    for (var i = 0; i < Lazy.pending.length; i++) {
      var img = Lazy.pending[i];
      if (!img.dataset.src) continue;
      if (!document.body.contains(img)) continue; // schermata chiusa: si scarta
      var r = img.parentNode.getBoundingClientRect();
      if (r.width === 0 && r.height === 0) { keep.push(img); continue; }
      if (r.right > -mx && r.left < W + mx && r.bottom > -my && r.top < H + my) Lazy.load(img);
      else keep.push(img);
    }
    Lazy.pending = keep;
  }
};

// ---------- navigazione spaziale ----------
var Nav = {
  cur: null,
  scope: null, // contenitore attivo (schermata o pannello)
  onFocus: null,
  focus: function (el, noScroll) {
    if (!el) return;
    if (Nav.cur) Nav.cur.classList.remove('focused');
    Nav.cur = el;
    el.classList.add('focused');
    if (!noScroll) Nav.reveal(el);
    Lazy.schedule(260); // dopo l'animazione di scorrimento
    if (el.onfocusin2) el.onfocusin2(el);
    if (Nav.onFocus) Nav.onFocus(el);
    if (el.tagName === 'INPUT') { /* il focus reale si dà con OK */ } else if (document.activeElement && document.activeElement.tagName === 'INPUT') document.activeElement.blur();
  },
  candidates: function () {
    var roots = Nav.scope ? [Nav.scope] : [$('#header'), $('#screen')];
    var out = [];
    roots.forEach(function (r) { if (r) out = out.concat($$('.f', r)); });
    return out.filter(function (e) { return e.offsetParent !== null && !e.classList.contains('disabled'); });
  },
  first: function (root) {
    var c = $$('.f', root || Nav.scope || $('#screen')).filter(function (e) { return e.offsetParent !== null; });
    return c[0] || null;
  },
  move: function (dir) {
    var cur = Nav.cur;
    if (!cur || cur.offsetParent === null || !document.body.contains(cur)) { Nav.focus(Nav.first()); return true; }
    // Griglia: navigazione per indice (veloce anche con migliaia di elementi)
    var grid = cur.parentNode && cur.parentNode.dataset && cur.parentNode.dataset.cols ? cur.parentNode : null;
    if (grid) {
      var kids = grid.children, idx = Array.prototype.indexOf.call(kids, cur), cols = +grid.dataset.cols, t = -1;
      if (dir === 'left' && idx % cols > 0) t = idx - 1;
      else if (dir === 'right' && idx % cols < cols - 1 && idx + 1 < kids.length) t = idx + 1;
      else if (dir === 'down' && idx + cols < kids.length) t = idx + cols;
      else if (dir === 'down' && Math.floor(idx / cols) < Math.floor((kids.length - 1) / cols)) t = kids.length - 1;
      else if (dir === 'up' && idx - cols >= 0) t = idx - cols;
      if (t >= 0) { Nav.focus(kids[t]); return true; }
      if (dir === 'left' || dir === 'right' || dir === 'down') return false;
    }
    var r = cur.getBoundingClientRect();
    var cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    var best = null, bestD = Infinity;
    var list = Nav.candidates();
    for (var i = 0; i < list.length; i++) {
      var e = list[i];
      if (e === cur) continue;
      if (grid && e.parentNode === grid) continue;
      var b = e.getBoundingClientRect();
      var ex = b.left + b.width / 2, ey = b.top + b.height / 2;
      var primary, secondary;
      if (dir === 'right') { if (b.left < r.right - 10 && ex <= cx + 5) continue; primary = b.left - r.right; secondary = Math.abs(ey - cy); if (b.bottom < r.top || b.top > r.bottom) secondary += 2000; }
      else if (dir === 'left') { if (b.right > r.left + 10 && ex >= cx - 5) continue; primary = r.left - b.right; secondary = Math.abs(ey - cy); if (b.bottom < r.top || b.top > r.bottom) secondary += 2000; }
      else if (dir === 'down') { if (b.top < r.bottom - 10 && ey <= cy + 5) continue; primary = b.top - r.bottom; secondary = Math.abs(ex - cx) * 0.6; }
      else { if (b.bottom > r.top + 10 && ey >= cy - 5) continue; primary = r.top - b.bottom; secondary = Math.abs(ex - cx) * 0.6; }
      // Le righe orizzontali: scendendo/salendo preferisci l'elemento "ricordato" della riga
      var d = Math.max(0, primary) + secondary * 1.5;
      if (d < bestD) { bestD = d; best = e; }
    }
    if (best) {
      var row = Nav.rowOf(best);
      if ((dir === 'up' || dir === 'down') && row && row !== Nav.rowOf(cur) && row._last && document.body.contains(row._last) && row._last.offsetParent !== null) best = row._last;
      Nav.focus(best);
      return true;
    }
    return false;
  },
  rowOf: function (el) { var p = el.parentNode; return p && p.classList && p.classList.contains('track') && p.parentNode.classList.contains('sx') ? p : null; },
  // Scorrimento con transform (fluido anche sulle TV meno potenti)
  reveal: function (el) {
    var node = el.parentNode;
    while (node && node !== document.body) {
      if (node.classList && node.classList.contains('track')) {
        var view = node.parentNode;
        var isX = view.classList.contains('sx');
        var k = window.UI_SCALE || 1;
        var vr0 = view.getBoundingClientRect(), tr = node.getBoundingClientRect(), er = el.getBoundingClientRect();
        var vr = { width: vr0.width / k, height: vr0.height / k };
        var cur = node._off || 0;
        if (isX) {
          node._last = el;
          var relL = (er.left - tr.left) / k, relR = (er.right - tr.left) / k;
          var margin = 90;
          var maxOff = Math.max(0, node.scrollWidth - vr.width + 60);
          var off = cur;
          if (relR - off > vr.width - margin) off = relR - vr.width + margin;
          if (relL - off < margin * 0.4) off = relL - margin * 0.4;
          off = Math.max(0, Math.min(off, maxOff));
          if (off !== cur) { node._off = off; node.style.transform = 'translate3d(' + (-off) + 'px,0,0)'; }
        } else {
          var relT = (er.top - tr.top) / k, relB = (er.bottom - tr.top) / k;
          var anchor = view.dataset.anchor ? +view.dataset.anchor : 60;
          var maxY = Math.max(0, node.scrollHeight - vr.height + 60);
          var offY = cur;
          var rowEl = view.dataset.align === 'row' ? el.closest('.row') : null;
          if (rowEl) {
            offY = Math.max(0, (rowEl.getBoundingClientRect().top - tr.top) / k - 6);
            if (offY !== cur) { node._off = offY; node.style.transform = 'translate3d(0,' + (-offY) + 'px,0)'; }
            node = node.parentNode;
            continue;
          }
          if (relB - offY > vr.height - 50) offY = relB - vr.height + 50 + (view.dataset.anchor ? 0 : 40);
          if (relT - offY < anchor) offY = relT - anchor;
          offY = Math.max(0, Math.min(offY, maxY));
          if (offY !== cur) { node._off = offY; node.style.transform = 'translate3d(0,' + (-offY) + 'px,0)'; }
        }
      }
      node = node.parentNode;
    }
  }
};

// Scala l'interfaccia 1920x1080 alla finestra (nel browser); sulla TV è 1:1
function fitScreen() {
  var s = Math.min(window.innerWidth / 1920, window.innerHeight / 1080);
  window.UI_SCALE = s;
  var app = $('#app');
  app.style.transform = s === 1 ? '' : 'scale(' + s + ')';
  app.style.left = Math.max(0, (window.innerWidth - 1920 * s) / 2) + 'px';
  app.style.top = Math.max(0, (window.innerHeight - 1080 * s) / 2) + 'px';
}

// ---------- logo ----------
var LOGO_SVG = '<svg viewBox="0 0 64 64"><defs><linearGradient id="lgc" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ff4a5c"/><stop offset="1" stop-color="#a80f25"/></linearGradient></defs>' +
  '<circle cx="32" cy="32" r="29" fill="url(#lgc)"/><circle cx="32" cy="32" r="29" fill="none" stroke="#f0c35a" stroke-width="3"/>' +
  '<circle cx="32" cy="12.5" r="3.2" fill="#f0c35a" opacity=".55"/><circle cx="32" cy="51.5" r="3.2" fill="#f0c35a" opacity=".55"/><circle cx="12.5" cy="32" r="3.2" fill="#f0c35a" opacity=".55"/><circle cx="51.5" cy="32" r="3.2" fill="#f0c35a" opacity=".55"/>' +
  '<path d="M26.5 21 L44 32 L26.5 43 Z" fill="#f0c35a"/></svg>';
function logoHtml() { return LOGO_SVG + '<div class="wm"><small>AMERIGO\'S</small><b>CINEMA</b></div>'; }

// ---------- registro eventi sul PC (data/server.log) ----------
Api.log = function (msg, extra) {
  try {
    var x = new XMLHttpRequest();
    x.open('POST', Api.base + '/api/clientlog');
    x.setRequestHeader('Content-Type', 'application/json');
    if (Api.token) x.setRequestHeader('X-Token', Api.token);
    var body = { msg: msg };
    if (extra) for (var k in extra) body[k] = extra[k];
    x.send(JSON.stringify(body));
  } catch (e) { }
};

// ---------- misura della banda verso il PC (per scegliere la qualità senza buffering) ----------
// Si misura dal primo byte ricevuto all'ultimo, su 32 MB: è la velocità reale di un singolo flusso, come quella del film.
Api.measureBandwidth = function (force) {
  var last = store('bw');
  if (!force && last && Date.now() - last.t < 3 * 3600e3) return Promise.resolve(last.mbps);
  return new Promise(function (resolve) {
    var x = new XMLHttpRequest();
    var mb = 32, t0 = 0, l0 = 0;
    x.open('GET', Api.base + '/api/speedtest?mb=' + mb + '&r=' + Date.now());
    if (Api.token) x.setRequestHeader('X-Token', Api.token);
    x.responseType = 'arraybuffer';
    x.timeout = 40000;
    x.onprogress = function (e) { if (!t0 && e.loaded > 0) { t0 = Date.now(); l0 = e.loaded; } };
    x.onload = function () {
      var secs = Math.max(0.05, (Date.now() - t0) / 1000);
      var bytes = mb * 1048576 - l0;
      var mbps = Math.round(bytes * 8 / 1e6 / secs);
      // se una misura precedente era più bassa (es. dopo un buffering), non risaliamo troppo in fretta
      if (last && last.adapted && Date.now() - last.t < 24 * 3600e3) mbps = Math.min(mbps, Math.round(last.mbps * 1.25));
      store('bw', { mbps: mbps, t: Date.now() });
      Api.log('Velocità Wi-Fi misurata: ' + mbps + ' Mbps', { bw: mbps });
      resolve(mbps);
    };
    x.onerror = x.ontimeout = function () { Api.log('Misura velocità non riuscita'); resolve(last ? last.mbps : 0); };
    x.send();
  });
};
