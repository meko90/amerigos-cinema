/* Amerigo's Cinema - schermate */
'use strict';
var App = {
  lib: null, progress: {}, byId: {}, epShow: {}, home: null,
  stack: [], current: null,

  load: function () {
    return Promise.all([Api.get('/api/library', 30000), Api.get('/api/home')]).then(function (r) {
      App.lib = r[0];
      App.setHome(r[1]);
      App.byId = {}; App.epShow = {};
      App.lib.movies.forEach(function (m) { App.byId[m.id] = m; });
      App.lib.shows.forEach(function (s) {
        App.byId[s.id] = s;
        s.seasons.forEach(function (se) { se.eps.forEach(function (e) { App.byId[e.id] = e; App.epShow[e.id] = s; }); });
      });
    });
  },
  setHome: function (h) { App.home = h; App.progress = h.progress || {}; },
  refreshHome: function () { return Api.get('/api/home').then(App.setHome).catch(function () { }); },

  // ----- navigazione tra schermate -----
  show: function (name, params, replace) {
    if (App.current && !replace) App.stack.push({ name: App.current.name, params: App.current.params, focus: App.focusPath() });
    App.render(name, params);
  },
  back: function () {
    var prev = App.stack.pop();
    if (!prev) return false;
    App.render(prev.name, prev.params, prev.focus);
    return true;
  },
  render: function (name, params, focusKey) {
    App.current = { name: name, params: params || {} };
    var scr = $('#screen');
    scr.innerHTML = '';
    Nav.cur = null; Nav.onFocus = null;
    Screens[name](scr, params || {});
    App.renderTabs(name);
    var target = focusKey ? $('#screen [data-key="' + focusKey + '"]') : null;
    Nav.focus(target || Nav.first(scr));
  },
  focusPath: function () { return Nav.cur ? (Nav.cur.dataset.key || null) : null; },
  renderTabs: function (name) {
    var tabs = $('#tabs');
    tabs.innerHTML = '';
    var top = ['home', 'library', 'settings'];
    var defs = [{ s: 'home', label: 'Home' }];
    (App.lib ? App.lib.libraries : []).forEach(function (l) { defs.push({ s: 'library', p: { lib: l.id }, label: l.name }); });
    defs.push({ s: 'desktopTab', label: 'Desktop del PC' }, { s: 'settings', label: 'Impostazioni' });
    defs.forEach(function (d) {
      var active = (d.s === name && (!d.p || (App.current.params && App.current.params.lib === d.p.lib)));
      var el = h('div', { class: 'tab f' + (active ? ' active' : ''), text: d.label });
      el.onselect = function () {
        App.stack = [];
        if (d.s === 'desktopTab') { Desktop.start(function () { Nav.focus(el); }); return; }
        App.current = null;
        App.render(d.s, d.p);
      };
      tabs.appendChild(el);
    });
    $('#header').classList.toggle('hidden', top.indexOf(name) < 0);
  },

  // ----- helper -----
  title: function (it) { return it.displayTitle || it.title; },
  prog: function (id) { return App.progress[id]; },
  showOf: function (ep) { return App.epShow[ep.id]; },
  resumeOf: function (it) { var p = App.progress[it.id]; return p && !p.w && p.pos > 30 && (!p.dur || p.pos < p.dur - 30) ? p.pos : 0; },
  play: function (item, opts) {
    var show = item.type === 'episode' ? App.showOf(item) : null;
    var key = App.focusPath();
    Player.start(item, {
      show: show,
      onClose: function () {
        App.refreshHome().then(function () { App.render(App.current.name, App.current.params, key); });
      }
    }, opts);
  },
  // Episodio da cui riprendere una serie
  nextFor: function (show) {
    var eps = [];
    show.seasons.forEach(function (s) { if (s.n > 0) eps = eps.concat(s.eps); });
    if (!eps.length) show.seasons.forEach(function (s) { eps = eps.concat(s.eps); });
    var lastIdx = -1, lastT = 0;
    eps.forEach(function (e, i) { var p = App.progress[e.id]; if (p && p.t > lastT) { lastT = p.t; lastIdx = i; } });
    if (lastIdx < 0) return eps[0];
    var lp = App.progress[eps[lastIdx].id];
    if (!lp.w && lp.pos > 0) return eps[lastIdx];
    for (var i = lastIdx + 1; i < eps.length; i++) if (!(App.progress[eps[i].id] || {}).w) return eps[i];
    return null;
  }
};

// ---------- componenti ----------
function techTags(it) {
  var out = [];
  if (it.res === '4K') out.push(h('span', { class: 'tag', text: '4K' }));
  else if (it.res && it.type !== 'show') out.push(h('span', { class: 'tag', text: it.res === 'SD' ? 'SD' : 'HD' }));
  if (it.hdr) out.push(h('span', { class: 'tag hdr', text: it.hdr === 'DV' ? 'DOLBY VISION' : it.hdr }));
  if (it.atmos) out.push(h('span', { class: 'tag atmos', text: 'ATMOS' }));
  else if (it.dtsx) out.push(h('span', { class: 'tag atmos', text: 'DTS:X' }));
  else if (it.ach >= 6) out.push(h('span', { class: 'tag', text: channelsName(it.ach) }));
  return out;
}
function metaLine(it) {
  var parts = [];
  if (it.rating) parts.push(h('span', { class: 'match', text: '★ ' + it.rating }));
  if (it.year) parts.push(h('span', { text: String(it.year) }));
  if (it.type === 'show') parts.push(h('span', { text: it.seasons.length + (it.seasons.length === 1 ? ' stagione' : ' stagioni') }));
  else if (it.dur) parts.push(h('span', { text: fmtDur(it.dur) }));
  if (it.genres && it.genres.length) parts.push(h('span', { text: it.genres.slice(0, 3).join(' · ') }));
  return h('div', { class: 'meta' }, parts.concat(techTags(it)));
}
function progressBar(p, cls) {
  if (!p || p.w || !p.dur || p.pos < 30) return null;
  return h('div', { class: cls || 'prog' }, [h('i', { style: 'width:' + Math.min(100, Math.round(p.pos / p.dur * 100)) + '%' })]);
}
function posterCard(it, key) {
  var p = App.prog(it.id);
  var corner = it.res === '4K' ? (it.hdr ? '4K HDR' : '4K') : (it.hdr ? 'HDR' : '');
  var el = h('div', { class: 'card poster f', data: { key: key || it.id } }, [
    h('div', { class: 'ph', text: App.title(it) }),
    Lazy.img(Api.img(it.id, 'poster', 300)),
    corner ? h('div', { class: 'corner', text: corner }) : null,
    p && p.w ? h('div', { class: 'watched' }) : null,
    progressBar(p)
  ]);
  el.item = it;
  el.onselect = function () { App.show(it.type === 'show' ? 'show' : 'movie', { id: it.id }); };
  return el;
}
function wideCard(it, key) {
  var show = it.type === 'episode' ? App.showOf(it) : null;
  var p = App.prog(it.id);
  var t = show ? App.title(show) : App.title(it);
  var sub = show ? 'S' + it.s + ':E' + it.e + (it.title ? ' · ' + it.title : '') : (p && p.pos ? 'Restano ' + fmtDur(Math.max(60, (p.dur || it.dur) - p.pos)) : (it.year || ''));
  var el = h('div', { class: 'card wide f', data: { key: key || 'w' + it.id } }, [
    h('div', { class: 'ph', text: t }),
    Lazy.img(Api.img(it.id, it.type === 'episode' ? 'thumb' : 'backdrop', 420)),
    h('div', { class: 'cap' }, [t, h('small', { text: String(sub) })]),
    progressBar(p)
  ]);
  el.item = it;
  // Dalla riga "Continua a guardare" si riparte subito dal punto esatto
  el.onselect = function () { App.play(it, { from: App.resumeOf(it) }); };
  return el;
}
function row(title, cards, key) {
  if (!cards.length) return null;
  var track = h('div', { class: 'track' }, cards);
  return h('div', { class: 'row', data: { row: key || '' } }, [h('div', { class: 'row-title', text: title }), h('div', { class: 'sx' }, [track])]);
}
function loadBackdrop(el, id) {
  var img = new Image();
  el.classList.remove('show');
  img.onload = function () { if (el._id !== id) return; el.style.backgroundImage = 'url("' + img.src + '")'; el.classList.add('show'); };
  el._id = id;
  img.src = Api.img(id, 'backdrop', 1280);
}

// ---------- schermate ----------
var Screens = {
  home: function (scr) {
    var lib = App.lib, home = App.home || { rows: [] };
    var bgImg = h('div', { class: 'bb-img' });
    var info = h('div', { class: 'bb-info' });
    scr.appendChild(h('div', { class: 'bb' }, [bgImg, h('div', { class: 'bb-shade' }), info]));
    var track = h('div', { class: 'track' });
    var rowsEl = h('div', { class: 'rows sy', data: { align: 'row' } }, [track]);
    scr.appendChild(rowsEl);

    home.rows.forEach(function (r) {
      var items = r.ids.map(function (id) { return App.byId[id]; }).filter(Boolean);
      var cards = items.map(function (it) { return r.kind === 'wide' ? wideCard(it, r.id + it.id) : posterCard(it, r.id + it.id); });
      var el = row(r.title, cards, r.id);
      if (el) track.appendChild(el);
    });
    if (!lib.movies.length && !lib.shows.length) {
      track.appendChild(h('div', { class: 'empty', html: 'La libreria è vuota.<br>Sul PC apri <b>http://localhost:8484/admin</b> e aggiungi le cartelle di film e serie TV.' }));
    }

    // Billboard: mostra il titolo in evidenza, poi segue la selezione nelle righe
    function fillInfo(it, withButtons) {
      var show = it.type === 'episode' ? App.showOf(it) : null;
      var main = show || it;
      info.innerHTML = '';
      var p = App.prog(it.id);
      var kick = App.resumeOf(it) ? 'Continua a guardare' : (main.type === 'show' ? 'Serie TV' : 'Film');
      info.appendChild(h('div', { class: 'kicker', text: kick }));
      info.appendChild(h('div', { class: 'bb-title', text: App.title(main) }));
      if (show) info.appendChild(h('div', { class: 'bb-sub', text: 'S' + it.s + ':E' + it.e + (it.title ? ' · ' + it.title : '') }));
      info.appendChild(metaLine(show ? Object.assign({}, it, { rating: show.rating, genres: show.genres }) : main));
      var ov = it.overview || main.overview;
      if (ov) info.appendChild(h('div', { class: 'overview', text: ov }));
      if (withButtons) {
        var target = main.type === 'show' ? (App.nextFor(main) || null) : it;
        var resume = target ? App.resumeOf(target) : 0;
        var bPlay = h('div', { class: 'btn primary f', data: { key: 'bb-play' } }, [h('span', { class: 'ico ico-play' }), resume ? 'Riprendi' : 'Riproduci']);
        bPlay.onselect = function () { if (target) App.play(target, { from: resume }); };
        var bInfo = h('div', { class: 'btn f', data: { key: 'bb-info' } }, [h('span', { class: 'ico ico-info', text: 'i' }), 'Altre info']);
        bInfo.onselect = function () { App.show(main.type === 'show' ? 'show' : 'movie', { id: main.id }); };
        info.appendChild(h('div', { class: 'bb-buttons' }, [bPlay, bInfo]));
      }
      loadBackdrop(bgImg, main.id);
    }
    var heroItem = home.hero && App.byId[home.hero];
    if (heroItem) fillInfo(heroItem, true);

    var timer = null, shownId = heroItem ? 'hero' : null;
    Nav.onFocus = function (el) {
      if (el.dataset.key === 'bb-play' || el.dataset.key === 'bb-info') {
        clearTimeout(timer);
        if (heroItem && shownId !== 'hero') { shownId = 'hero'; fillInfo(heroItem, true); Nav.focus($('#screen [data-key="' + el.dataset.key + '"]'), true); }
        return;
      }
      if (!el.item) return;
      clearTimeout(timer);
      timer = setTimeout(function () {
        if (shownId === el.item.id) return;
        shownId = el.item.id;
        fillInfo(el.item, false);
      }, 180);
    };
  },

  library: function (scr, params) {
    var libDef = App.lib.libraries[params.lib] || App.lib.libraries[0];
    var isShows = libDef && libDef.type === 'shows';
    var all = (isShows ? App.lib.shows : App.lib.movies).filter(function (x) { return x.lib === libDef.id; });
    var sort = params.sort || store('sort') || 'az';
    var list = all.slice();
    if (sort === 'recent') list.sort(function (a, b) { return b.added - a.added; });
    else if (sort === 'unwatched') list = list.filter(function (m) { var p = App.prog(m.id); return !p || !p.w; });
    else if (sort === 'uhd') list = list.filter(function (m) { return m.res === '4K' || m.hdr; });
    var sorts = [['az', 'A–Z'], ['recent', 'Aggiunti di recente'], ['unwatched', 'Non visti'], ['uhd', '4K / HDR']];
    var head = h('div', { class: 'lib-head' }, [h('h1', { text: libDef ? libDef.name : '' }), h('span', { class: 'count', text: list.length + ' titoli' })]);
    sorts.forEach(function (s) {
      var b = h('div', { class: 'btn small f' + (s[0] === sort ? ' sel' : ''), data: { key: 'sort-' + s[0] }, text: s[1] });
      b.onselect = function () { store('sort', s[0]); App.render('library', { lib: params.lib, sort: s[0] }, 'sort-' + s[0]); };
      head.appendChild(b);
    });
    scr.appendChild(head);
    var grid = h('div', { class: 'grid track' }, list.map(function (it) { return posterCard(it); }));
    scr.appendChild(h('div', { class: 'lib-grid sy', data: { anchor: '30' } }, [grid]));
    if (!list.length) grid.appendChild(h('div', { class: 'empty', text: 'Nessun titolo.' }));
    var kids = grid.children, cols = 0;
    while (cols < kids.length && kids[cols].offsetTop === kids[0].offsetTop) cols++;
    grid.dataset.cols = String(Math.max(1, cols));
  },

  movie: function (scr, params) {
    var it = App.byId[params.id];
    if (!it) return;
    var bg = h('div', { class: 'detail-bg' });
    scr.appendChild(bg);
    scr.appendChild(h('div', { class: 'bb-shade' }));
    loadBackdrop(bg, it.id);
    var p = App.prog(it.id);
    var resume = App.resumeOf(it);
    var buttons = h('div', { class: 'buttons' });
    var bPlay = h('div', { class: 'btn primary f', data: { key: 'play' } }, [h('span', { class: 'ico ico-play' }), resume ? 'Riprendi da ' + fmtTime(resume) : 'Riproduci']);
    bPlay.onselect = function () { App.play(it, { from: resume }); };
    buttons.appendChild(bPlay);
    if (resume) {
      var bStart = h('div', { class: 'btn f', data: { key: 'start' }, text: "Dall'inizio" });
      bStart.onselect = function () { App.play(it, { from: 0 }); };
      buttons.appendChild(bStart);
    }
    var bW = h('div', { class: 'btn f', data: { key: 'watched' }, text: p && p.w ? 'Segna come non visto' : 'Segna come visto' });
    bW.onselect = function () {
      Api.post('/api/progress', { id: it.id, position: 0, watched: !(p && p.w), reset: true }).then(function (np) { App.progress[it.id] = np; App.render('movie', params, 'watched'); });
    };
    buttons.appendChild(bW);
    var tech = [];
    if (it.vc) tech.push('Video: <b>' + [it.vc.toUpperCase(), it.res, it.hdr === 'DV' ? 'Dolby Vision' : it.hdr].filter(Boolean).join(' · ') + '</b>');
    if (it.ac) tech.push('Audio: <b>' + [it.ac.toUpperCase(), channelsName(it.ach), it.atmos ? 'Dolby Atmos' : '', it.dtsx ? 'DTS:X' : ''].filter(Boolean).join(' · ') + '</b>');
    scr.appendChild(h('div', { class: 'detail' }, [
      h('div', { class: 'kicker', text: 'Film' }),
      h('h1', { text: App.title(it) }),
      it.tagline ? h('div', { class: 'tagline', text: it.tagline }) : null,
      metaLine(it),
      h('div', { class: 'overview', text: it.overview || '' }),
      buttons,
      resume ? progressBar(p, 'resume-bar') : null,
      h('div', { class: 'tech', html: tech.join('<br>') })
    ]));
  },

  show: function (scr, params) {
    var show = App.byId[params.id];
    if (!show) return;
    var bg = h('div', { class: 'detail-bg' });
    scr.appendChild(bg);
    scr.appendChild(h('div', { class: 'bb-shade' }));
    loadBackdrop(bg, show.id);
    var next = App.nextFor(show);
    var season = params.season !== undefined ? params.season : (next ? next.s : show.seasons[0].n);
    var top = h('div', { class: 'show-top' }, [h('div', { class: 'kicker', text: 'Serie TV' }), h('h1', { text: App.title(show) }), metaLine(show), h('div', { class: 'overview', text: show.overview || '' })]);
    var btns = h('div', { style: 'display:flex;margin-bottom:22px' });
    if (next) {
      var nr = App.resumeOf(next);
      var b = h('div', { class: 'btn primary f', data: { key: 'playnext' } }, [h('span', { class: 'ico ico-play' }), (nr ? 'Riprendi' : 'Riproduci') + ' S' + next.s + ':E' + next.e]);
      b.onselect = function () { App.play(next, { from: nr }); };
      btns.appendChild(b);
    }
    top.appendChild(btns);
    var seasons = h('div', { class: 'seasons' });
    show.seasons.forEach(function (s) {
      var sb = h('div', { class: 'btn small f' + (s.n === season ? ' sel' : ''), data: { key: 'season' + s.n }, text: s.n === 0 ? 'Speciali' : 'Stagione ' + s.n });
      sb.onselect = function () { App.render('show', { id: show.id, season: s.n }, 'season' + s.n); };
      seasons.appendChild(sb);
    });
    top.appendChild(seasons);
    scr.appendChild(top);
    var cur = show.seasons.filter(function (s) { return s.n === season; })[0] || show.seasons[0];
    var track = h('div', { class: 'track' });
    cur.eps.forEach(function (e) {
      var p = App.prog(e.id);
      var el = h('div', { class: 'ep f', data: { key: 'ep' + e.id } }, [
        h('div', { class: 'ep-n', text: String(e.e || '') }),
        h('div', { class: 'ep-thumb' }, [Lazy.img(Api.img(e.id, 'thumb', 420)), progressBar(p)]),
        h('div', {}, [
          h('div', { class: 'ep-title' }, [e.title || ('Episodio ' + e.e), h('small', { text: [e.dur ? fmtDur(e.dur) : '', p && p.w ? '✓ Visto' : '', e.hdr ? e.hdr : '', e.res === '4K' ? '4K' : ''].filter(Boolean).join('  ·  ') })]),
          e.overview ? h('div', { class: 'ep-desc', text: e.overview }) : null
        ])
      ]);
      el.item = e;
      el.onselect = function () { App.play(e, { from: App.resumeOf(e) }); };
      track.appendChild(el);
    });
    scr.appendChild(h('div', { class: 'eps sy', data: { anchor: '10' } }, [track]));
  },

  settings: function (scr) {
    var box = h('div', { class: 'settings' }, [h('h1', { text: 'Impostazioni' })]);
    var rowEl = function (label, value, fn, key) {
      var r = h('div', { class: 'set-row f', data: { key: key } }, [h('span', { text: label }), h('small', { text: value })]);
      r.onselect = fn;
      box.appendChild(r);
      return r;
    };
    rowEl('Server', Api.base.replace(/^https?:\/\//, ''), function () { App.stack = []; App.render('connect', { manual: true }); }, 'srv');
    var bw = store('bw');
    rowEl('Velocità Wi-Fi verso il PC', bw ? bw.mbps + ' Mbps — premi per rimisurare' : 'Premi per misurare', function () {
      toast('Misuro la velocità…');
      Api.measureBandwidth(true).then(function (m) { toast('Velocità: ' + m + ' Mbps'); App.render('settings', {}, 'bw'); });
    }, 'bw');
    rowEl('Aggiorna libreria', 'Scansiona di nuovo le cartelle sul PC', function () {
      Api.post('/api/rescan', {}).then(function () { toast('Scansione avviata sul PC'); setTimeout(function () { App.load().then(function () { toast('Libreria aggiornata'); }); }, 6000); });
    }, 'rescan');
    var sz = { s: 'Piccoli', m: 'Medi', l: 'Grandi' };
    rowEl('Dimensione sottotitoli', sz[store('subSize') || 'm'], function () {
      var order = ['s', 'm', 'l'], c = store('subSize') || 'm';
      store('subSize', order[(order.indexOf(c) + 1) % 3]);
      App.render('settings', {}, 'subsize');
    }, 'subsize');
    var auto = store('autoNext') !== false;
    rowEl('Episodio successivo automatico', auto ? 'Attivo' : 'Disattivato', function () { store('autoNext', !auto); App.render('settings', {}, 'autonext'); }, 'autonext');
    rowEl('Lettore', HAS_AVPLAY ? 'Samsung AVPlay (hardware)' : 'HTML5 (browser)', function () { }, 'player');
    rowEl('Versione', "Amerigo's Cinema " + APP_VERSION, function () { }, 'ver');
    scr.appendChild(box);
  },

  pair: function (scr) {
    $('#header').classList.add('hidden');
    var codeEl = h('div', { style: 'font-size:120px;font-weight:900;letter-spacing:24px;color:var(--accent);margin:10px 0 20px', text: '····' });
    var status = h('p', { text: 'Richiesta in corso…' });
    var retry = h('div', { class: 'btn primary f', text: 'Nuovo codice' });
    var other = h('div', { class: 'btn f', text: 'Cambia server' });
    other.onselect = function () { Main.pairing = false; App.render('connect', { manual: true }); };
    var box = h('div', { class: 'center-box' }, [
      h('div', { class: 'logo', html: logoHtml(), style: 'margin-bottom:34px' }),
      h('h1', { text: 'Autorizza questa TV' }),
      h('p', { html: 'Per sicurezza solo i dispositivi autorizzati possono vedere i tuoi film e il desktop del PC.<br>Sul PC apri <b>http://localhost:8484/admin</b> (o guarda l\'avviso di Windows) e premi <b>Autorizza</b> accanto a questo codice:' }),
      codeEl, status,
      h('div', { style: 'display:flex' }, [retry, other])
    ]);
    scr.appendChild(box);
    var timer = null, reqId = null;
    function start() {
      clearInterval(timer);
      status.textContent = 'Richiesta in corso…';
      var name = IS_TIZEN ? 'TV Samsung' : 'Browser (' + (navigator.platform || 'PC') + ')';
      Api.post('/api/pair/start', { name: name }).then(function (r) {
        if (r.error) throw new Error(r.error);
        reqId = r.id;
        codeEl.textContent = r.code;
        status.textContent = 'In attesa di autorizzazione dal PC…';
        timer = setInterval(poll, 2000);
      }).catch(function (e) { status.textContent = 'Errore: ' + e.message; });
    }
    function poll() {
      if (App.current.name !== 'pair') { clearInterval(timer); return; }
      Api.get('/api/pair/status?id=' + reqId).then(function (r) {
        if (r.status === 'ok') { clearInterval(timer); Main.paired(r.token); }
        else if (r.status === 'denied') { clearInterval(timer); status.textContent = 'Il PC ha rifiutato la richiesta.'; codeEl.textContent = '····'; }
        else if (r.status === 'expired') { clearInterval(timer); status.textContent = 'Codice scaduto: premi "Nuovo codice".'; codeEl.textContent = '····'; }
      }).catch(function () { });
    }
    retry.onselect = start;
    start();
  },

  connect: function (scr, params) {
    $('#header').classList.add('hidden');
    var box = h('div', { class: 'center-box' }, [
      h('div', { class: 'logo', html: logoHtml(), style: 'margin-bottom:40px' }),
      h('h1', { text: 'Collegati al PC' }),
      h('p', { text: 'Avvia Amerigo\'s Cinema sul PC, poi scegli il server qui sotto o scrivi l\'indirizzo (es. 192.168.1.20:8484).' })
    ]);
    var input = h('input', { class: 'input f', type: 'text', placeholder: 'Indirizzo IP del PC', value: (Api.base || store('server') || '').replace(/^https?:\/\//, '') });
    input.onselect = function () { input.focus(); };
    input.onkeydown = function (e) { if (e.keyCode === 13 || e.keyCode === 65376) { e.stopPropagation(); input.blur(); tryConnect(input.value); } };
    box.appendChild(input);
    var bGo = h('div', { class: 'btn primary f', text: 'Connetti' });
    bGo.onselect = function () { tryConnect(input.value); };
    var bScan = h('div', { class: 'btn f', text: 'Cerca in rete' });
    bScan.onselect = function () { scan(); };
    box.appendChild(h('div', { style: 'display:flex;margin-bottom:30px' }, [bGo, bScan]));
    var status = h('p', { text: '' });
    var list = h('div', { class: 'server-list' });
    box.appendChild(status);
    box.appendChild(list);
    scr.appendChild(box);

    function tryConnect(addr) {
      addr = String(addr || '').trim();
      if (!addr) return;
      if (!/^https?:\/\//.test(addr)) addr = 'http://' + addr;
      if (!/:\d+$/.test(addr.replace(/\/$/, ''))) addr = addr.replace(/\/$/, '') + ':8484';
      status.textContent = 'Connessione a ' + addr + '…';
      Api.ping(addr, 3000).then(function (r) { Main.connected(r.base); }).catch(function () { status.textContent = 'Nessun server a ' + addr; });
    }
    function scan() {
      status.textContent = 'Ricerca dei server in rete…';
      list.innerHTML = '';
      Main.discover(function (found) {
        var b = h('div', { class: 'btn f', text: found.name + '  —  ' + found.base.replace('http://', '') });
        b.onselect = function () { Main.connected(found.base); };
        list.appendChild(b);
        if (list.children.length === 1) Nav.focus(b);
      }).then(function (n) { status.textContent = n ? 'Trovati ' + n + ' server' : 'Nessun server trovato. Il server è avviato sul PC?'; });
    }
    if (!params.manual) setTimeout(scan, 50);
  }
};
