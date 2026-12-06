/* Amerigo's Cinema - avvio, tasti, ricerca del server */
'use strict';
var Main = {
  init: function () {
    fitScreen();
    $('#logo').innerHTML = logoHtml();
    Api.token = store('token');
    // nuova versione: via le posizioni salvate dalle prove precedenti (resta solo l'indirizzo del server)
    if (store('ver') !== APP_VERSION) {
      Object.keys(localStorage).forEach(function (k) { if (k.indexOf('sb.pos.') === 0 || k === 'sb.bw') localStorage.removeItem(k); });
      store('ver', APP_VERSION);
    }
    window.addEventListener('resize', fitScreen);
    Lazy.init();
    registerTizenKeys();
    document.addEventListener('keydown', Main.onKey);
    Main.clock();
    setInterval(Main.clock, 15000);
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) { if (Player.active) { Player.saveProgress(); if (!Player.paused) Player.togglePause(); } if (Desktop.active) Desktop.stop(); }
    });
    // Mouse (browser): clic = OK
    document.addEventListener('click', function (e) {
      var el = e.target.closest ? e.target.closest('.f') : null;
      if (el) { Nav.focus(el); Main.activate(el); }
    });
    var candidates = [];
    if (/^https?:$/.test(location.protocol) && location.port) candidates.push(location.origin);
    var saved = store('server');
    if (saved && candidates.indexOf(saved) < 0) candidates.push(saved);
    Main.tryList(candidates).then(function (base) {
      if (base) Main.connected(base);
      else App.render('connect', {});
    });
  },
  tryList: function (list) {
    var i = 0;
    var next = function () {
      if (i >= list.length) return Promise.resolve(null);
      var b = list[i++];
      return Api.ping(b, 2500).then(function (r) { return r.base; }).catch(next);
    };
    return next();
  },
  connected: function (base) {
    Api.base = base.replace(/\/$/, '');
    store('server', Api.base);
    Main.pairing = false;
    if (!Api.token) { Main.needPairing(); return; }
    var scr = $('#screen');
    scr.innerHTML = '';
    $('#header').classList.add('hidden');
    scr.appendChild(h('div', { class: 'splash' }, [h('div', { class: 'logo', html: logoHtml() }), h('div', { class: 'spinner', style: 'position:relative;left:auto;top:auto' })]));
    App.load().then(function () {
      App.stack = []; App.current = null;
      App.render('home');
      // misura la Wi-Fi verso il PC in sottofondo: serve al server per scegliere la qualitÃ  giusta
      setTimeout(function () { Api.measureBandwidth(false); }, 1500);
    }).catch(function (e) {
      if (e.status === 401) return; // gestito da needPairing
      toast('Errore: ' + e.message, 4000); App.render('connect', { manual: true });
    });
  },
  // Il PC non riconosce questa TV (prima volta, o accesso revocato): si chiede l'autorizzazione
  needPairing: function () {
    if (Main.pairing) return;
    Main.pairing = true;
    Api.token = null;
    store('token', null);
    if (Player.active) Player.close();
    if (Desktop.active) Desktop.stop();
    Layer.close(true);
    App.stack = []; App.current = null;
    App.render('pair', {});
  },
  paired: function (token) {
    Api.token = token;
    store('token', token);
    Main.pairing = false;
    toast('TV autorizzata: benvenuto!', 3000);
    Main.connected(Api.base);
  },
  myIp: function () {
    try { if (window.webapis && webapis.network && webapis.network.getIp) { var ip = webapis.network.getIp(); if (ip) return ip; } } catch (e) { }
    return null;
  },
  // Cerca i server StreamBox nella rete locale (porta 8484)
  discover: function (onFound) {
    var prefixes = [];
    var ip = Main.myIp();
    if (ip) prefixes.push(ip.split('.').slice(0, 3).join('.'));
    var saved = store('server');
    if (saved) { var m = /\/\/(\d+\.\d+\.\d+)\./.exec(saved); if (m && prefixes.indexOf(m[1]) < 0) prefixes.push(m[1]); }
    ['192.168.1', '192.168.0', '192.168.2', '192.168.178', '10.0.0'].forEach(function (p) { if (prefixes.indexOf(p) < 0) prefixes.push(p); });
    prefixes = prefixes.slice(0, ip ? 1 : prefixes.length);
    var hosts = [];
    prefixes.forEach(function (p) { for (var i = 1; i < 255; i++) hosts.push('http://' + p + '.' + i + ':8484'); });
    var found = 0, idx = 0;
    return new Promise(function (resolve) {
      var running = 0;
      var pump = function () {
        while (running < 40 && idx < hosts.length) {
          running++;
          var b = hosts[idx++];
          Api.ping(b, 1200).then(function (r) { found++; onFound(r); }).catch(function () { }).then(function () {
            running--;
            if (idx >= hosts.length && running === 0) resolve(found); else pump();
          });
        }
      };
      pump();
    });
  },
  clock: function () {
    var d = new Date();
    var c = $('#clock'); if (c) c.textContent = pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  },
  activate: function (el) {
    if (el && el.onselect) el.onselect();
  },
  onKey: function (e) {
    var k = e.keyCode;
    if (document.activeElement && document.activeElement.tagName === 'INPUT') {
      if (k === KEY.BACK || k === KEY.ESC) { document.activeElement.blur(); e.preventDefault(); }
      else if (k === KEY.UP || k === KEY.DOWN) { document.activeElement.blur(); }
      else return;
    }
    if (k === KEY.LEFT || k === KEY.RIGHT || k === KEY.UP || k === KEY.DOWN || k === KEY.ENTER || k === KEY.BACKSPACE) e.preventDefault();
    var isBack = k === KEY.BACK || k === KEY.ESC || k === KEY.BACKSPACE;
    if (Layer.isOpen()) {
      if (isBack && Player.active && Player.nextBox && Nav.scope === Player.nextBox) { Player.nextDismissed = true; Player.hideNextUp(); return; }
      if (isBack) { Layer.close(); return; }
      Main.navKey(k);
      return;
    }
    if (Desktop.active) return Desktop.key(k);
    if (Player.active) return Player.key(k);
    if (k === KEY.BACK || k === KEY.ESC || k === KEY.BACKSPACE) {
      if (App.back()) return;
      if (App.current && App.current.name !== 'home' && App.current.name !== 'connect' && App.current.name !== 'pair') { App.current = null; App.render('home'); return; }
      if (IS_TIZEN) { try { tizen.application.getCurrentApplication().exit(); } catch (err) { } }
      return;
    }
    if (k === KEY.PLAY || k === KEY.PLAYPAUSE) {
      var it = Nav.cur && Nav.cur.item;
      if (it && it.type !== 'show') { App.play(it); return; }
    }
    Main.navKey(k);
  },
  navKey: function (k) {
    if (k === KEY.ENTER) { Main.activate(Nav.cur); return; }
    var dir = k === KEY.LEFT ? 'left' : k === KEY.RIGHT ? 'right' : k === KEY.UP ? 'up' : k === KEY.DOWN ? 'down' : null;
    if (!dir) return;
    var moved = Nav.move(dir);
    // Dalla prima riga verso l'alto si va alle schede in alto
    if (!moved && dir === 'up' && !Nav.scope) {
      var tab = $('#tabs .tab.active') || $('#tabs .tab');
      if (tab && !$('#header').classList.contains('hidden')) Nav.focus(tab);
    }
  }
};
window.addEventListener('load', Main.init);
