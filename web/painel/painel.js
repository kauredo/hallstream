/* Painel do Hallstream. Sem build, sem bibliotecas. O servidor guarda tudo;
   o browser só guarda o último separador aberto. */
'use strict';

(function () {
  var MOCK = /[?&]mock=1\b/.test(location.search);
  // "inicio" is the Configuração inicial: a tab with no button in the nav.
  var TABS = ['jogo', 'ecras', 'plantel', 'patrocinadores', 'promo', 'transmissoes', 'definicoes', 'caixa', 'ajuda', 'inicio'];
  var SCREENS = [
    { id: 'marcador', label: t('painel.ecra.marcador'), hint: t('painel.ecra.marcador_dica') },
    { id: 'abertura', label: t('painel.ecra.abertura'), hint: t('painel.ecra.abertura_dica') },
    { id: 'plantel', label: t('painel.ecra.plantel'), hint: t('painel.ecra.plantel_dica') },
    { id: 'desconto', label: t('painel.ecra.desconto'), hint: t('painel.ecra.desconto_dica') },
    { id: 'intervalo', label: t('painel.ecra.intervalo'), hint: t('painel.ecra.intervalo_dica') },
    { id: 'final', label: t('painel.ecra.final'), hint: t('painel.ecra.final_dica') },
    { id: 'apoiantes', label: t('painel.ecra.apoiantes'), hint: t('painel.ecra.apoiantes_dica') },
    { id: 'proximo', label: t('painel.ecra.proximo'), hint: t('painel.ecra.proximo_dica') },
    { id: 'voltamos', label: t('painel.ecra.voltamos'), hint: t('painel.ecra.voltamos_dica') },
    { id: 'nada', label: t('painel.ecra.nada'), hint: t('painel.ecra.nada_dica') }
  ];
  var SWATCHES = ['#2E6FD8', '#1F6E3A', '#5B2A86', '#B4410C', '#0F5C6E', '#181841', '#5C6170', '#111111'];
  var MAX_SQUAD = 12;
  var MAX_CAMS = 4; // store.MaxCameras

  var S = {
    settings: null, groups: [], status: null, state: null, game: null, draft: null,
    players: {}, sponsors: {}, plantelGid: null, sponsorGid: 'geral',
    fpbGames: null, fpbGamesErr: '', fpbTeams: null, importResult: null, linking: {},
    devices: null, devicesErr: '', tries: {},
    qrVer: 0, camLinks: {},
    tab: 'jogo'
  };

  /* ---------------- helpers ---------------- */
  function $(sel, root) { return (root || document).querySelector(sel); }
  function $all(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  function byNumber(a, b) {
    var na = parseInt(a.number, 10), nb = parseInt(b.number, 10);
    if (isNaN(na)) na = 999; if (isNaN(nb)) nb = 999;
    return na - nb || String(a.display_name).localeCompare(String(b.display_name), t('data.locale'));
  }
  function groupName(id) {
    if (id === 'geral') return t('painel.geral');
    var g = S.groups.filter(function (x) { return x.id === id; })[0];
    return g ? groupLabel(g) : '';
  }
  function groupSport(g) { return g.sport || 'basketball'; }
  function groupLabel(g) {
    var key = String(g.name).trim().toLowerCase();
    var twin = S.groups.some(function (x) { return x.id !== g.id && String(x.name).trim().toLowerCase() === key; });
    if (!twin) return g.name;
    var sp = SPORTS.filter(function (x) { return x[0] === groupSport(g); })[0];
    return g.name + ' · ' + (sp ? sp[1] : g.sport);
  }
  function groupById(id) { return S.groups.filter(function (x) { return x.id === id; })[0] || null; }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function hhmm(d) { return pad(d.getHours()) + ':' + pad(d.getMinutes()); }
  function ago(iso) {
    if (!iso) return '';
    var s = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
    if (s < 60) return t('painel.tempo.ha_s', { n: s });
    if (s < 3600) return t('painel.tempo.ha_min', { n: Math.round(s / 60) });
    return t('painel.tempo.as', { hora: hhmm(new Date(iso)) });
  }
  // one and many come already filled with n, from a pair of keys ending in .um and .outros.
  function plural(n, one, many) { return n === 1 ? one : many; }
  function since(iso) {
    var m = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
    if (m < 1) return t('painel.tempo.agora');
    if (m < 60) return t('painel.tempo.ha_min', { n: m });
    if (m < 1440) return t('painel.tempo.ha_h', { n: Math.round(m / 60) });
    var days = Math.round(m / 1440);
    return plural(days, t('painel.tempo.ha_dias.um', { n: days }), t('painel.tempo.ha_dias.outros', { n: days }));
  }
  function syncSummary(c) {
    c = c || {};
    var parts = [];
    if (c.new_players) parts.push(plural(c.new_players, t('painel.sync.novos.um', { n: c.new_players }), t('painel.sync.novos.outros', { n: c.new_players })));
    if (c.numbers) parts.push(plural(c.numbers, t('painel.sync.numeros.um', { n: c.numbers }), t('painel.sync.numeros.outros', { n: c.numbers })));
    if (c.photos) parts.push(plural(c.photos, t('painel.sync.fotos.um', { n: c.photos }), t('painel.sync.fotos.outros', { n: c.photos })));
    if (c.returned) parts.push(plural(c.returned, t('painel.sync.voltaram.um', { n: c.returned }), t('painel.sync.voltaram.outros', { n: c.returned })));
    if (c.left) parts.push(plural(c.left, t('painel.sync.sairam.um', { n: c.left }), t('painel.sync.sairam.outros', { n: c.left })));
    return parts.length ? parts.join(', ') : t('painel.sync.sem_mudancas');
  }
  function clubProgress(c) {
    return c && c.total ? t('painel.clube.a_importar', { n: Math.min(c.done + 1, c.total), total: c.total }) : t('painel.clube.a_procurar');
  }
  var DOW = [t('painel.data.dia_curto.0'), t('painel.data.dia_curto.1'), t('painel.data.dia_curto.2'), t('painel.data.dia_curto.3'),
    t('painel.data.dia_curto.4'), t('painel.data.dia_curto.5'), t('painel.data.dia_curto.6')];
  var MON = [t('painel.data.mes_curto.1'), t('painel.data.mes_curto.2'), t('painel.data.mes_curto.3'), t('painel.data.mes_curto.4'),
    t('painel.data.mes_curto.5'), t('painel.data.mes_curto.6'), t('painel.data.mes_curto.7'), t('painel.data.mes_curto.8'),
    t('painel.data.mes_curto.9'), t('painel.data.mes_curto.10'), t('painel.data.mes_curto.11'), t('painel.data.mes_curto.12')];
  function fpbDate(dateStr, timeStr) {
    var p = String(dateStr || '').split('-');
    var tx = String(timeStr || '').toUpperCase().split('H');
    var d = new Date(+p[0], (+p[1] || 1) - 1, +p[2] || 1, +tx[0] || 0, +tx[1] || 0);
    return d;
  }
  function isoLocal(d) {
    var off = -d.getTimezoneOffset(), sign = off >= 0 ? '+' : '-';
    off = Math.abs(off);
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + 'T' + pad(d.getHours()) + ':' +
      pad(d.getMinutes()) + ':00' + sign + pad(Math.floor(off / 60)) + ':' + pad(off % 60);
  }
  // The club's time zone (window.HS_TZ, from /i18n.js): typed times are its wall clock, wherever the PC's clock is set.
  var TZ = window.HS_TZ || 'Europe/Lisbon';
  function zoneParts(d) {
    var p = {};
    new Intl.DateTimeFormat('en-GB', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
      .formatToParts(d).forEach(function (x) { p[x.type] = x.value; });
    return p;
  }
  // "2026-12-20T18:30" on the club's clock, as RFC 3339 with the zone's offset on that day.
  function zonedISO(wall) {
    var m = /^(\d{4})-(\d\d)-(\d\d)T(\d\d):(\d\d)/.exec(wall || '');
    if (!m) return '';
    var want = Date.UTC(+m[1], m[2] - 1, +m[3], +m[4], +m[5]), at = want;
    for (var i = 0; i < 3; i++) {
      var p = zoneParts(new Date(at));
      at += want - Date.UTC(+p.year, p.month - 1, +p.day, +p.hour, +p.minute);
    }
    var off = Math.round((want - at) / 60000), sign = off >= 0 ? '+' : '-';
    off = Math.abs(off);
    return m[1] + '-' + m[2] + '-' + m[3] + 'T' + m[4] + ':' + m[5] + ':00' + sign + pad(Math.floor(off / 60)) + ':' + pad(off % 60);
  }
  function toInputDT(iso) {
    if (!iso) return '';
    var d = new Date(iso);
    if (isNaN(d)) return '';
    var p = zoneParts(d);
    return p.year + '-' + p.month + '-' + p.day + 'T' + p.hour + ':' + p.minute;
  }
  function luminance(hex) {
    var m = /^#?([0-9a-f]{6})$/i.exec(hex || '');
    if (!m) return null;
    var n = parseInt(m[1], 16);
    return [n >> 16, (n >> 8) & 255, n & 255].map(function (v) {
      v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
    }).reduce(function (acc, v, i) { return acc + v * [0.2126, 0.7152, 0.0722][i]; }, 0);
  }
  function contrastWithWhite(hex) { var l = luminance(hex); return l == null ? null : 1.05 / (l + 0.05); }
  function initials(name) {
    var w = String(name || '').trim().split(/\s+/).filter(Boolean);
    if (!w.length) return '?';
    if (w.length === 1) return w[0].slice(0, 3).toUpperCase();
    return w.slice(0, 3).map(function (x) { return x[0]; }).join('').toUpperCase();
  }
  function thumb(url, name) {
    var w = String(name || '').trim().split(/\s+/).filter(Boolean);
    var ini = w.length > 1 ? w[0][0] + w[w.length - 1][0] : (w[0] || '').slice(0, 2);
    return '<span class="thumb" aria-hidden="true">' + esc(ini.toUpperCase()) + (url ? '<img src="' + esc(url) + '" alt="">' : '') + '</span>';
  }
  function genderLabel(g) {
    g = String(g || '').toLowerCase();
    if (g[0] === 'm') return t('painel.genero.masculino');
    if (g[0] === 'f') return t('painel.genero.feminino');
    return g;
  }

  /* ---------------- API ---------------- */
  var pinWait = null;
  function api(method, path, body) {
    var opts = { method: method, headers: {}, credentials: 'same-origin' };
    if (typeof FormData !== 'undefined' && body instanceof FormData) opts.body = body;
    else if (method !== 'GET') {
      // The server refuses writes without this type (a form on another site can't send it).
      opts.headers['Content-Type'] = 'application/json';
      if (body !== undefined) opts.body = JSON.stringify(body);
    }
    return fetch(path, opts).then(function (res) {
      return res.text().then(function (text) {
        var data = null;
        if (text) { try { data = JSON.parse(text); } catch (e) { data = null; } }
        if (res.status === 401) {
          return askPin(data && data.error).then(function () { return api(method, path, body); });
        }
        if (!res.ok) {
          var e = new Error((data && data.error) || t('painel.api.erro', { codigo: res.status }));
          e.data = data;
          throw e;
        }
        return data;
      });
    }, function () {
      throw new Error(t('painel.api.sem_ligacao'));
    });
  }

  function askPin(msg) {
    if (pinWait) return pinWait;
    var box = $('#pin');
    box.hidden = false;
    $('#pinMsg').textContent = document.cookie.indexOf('pin=') >= 0 ? (msg || t('painel.pin.errado')) : '';
    var input = $('#pinValue');
    input.value = '';
    setTimeout(function () { input.focus(); }, 30);
    pinWait = new Promise(function (resolve) {
      $('#pinForm').onsubmit = function (e) {
        e.preventDefault();
        if (!/^\d{4}$/.test(input.value)) { $('#pinMsg').textContent = t('painel.pin.quatro'); return; }
        document.cookie = 'pin=' + input.value + '; path=/; SameSite=Strict';
        box.hidden = true;
        pinWait = null;
        resolve();
        connectEvents();
      };
    });
    return pinWait;
  }

  /* Disable a button while a request runs and say how it went next to it. */
  function busy(btn, promiseFn, okText) {
    var msg = btn && btn.parentElement ? btn.parentElement.querySelector('.msg') : null;
    if (btn) btn.disabled = true;
    if (msg) { msg.className = 'msg'; msg.textContent = t('painel.a_guardar'); }
    return Promise.resolve().then(promiseFn).then(function (r) {
      if (msg) {
        msg.className = 'msg ok'; msg.textContent = okText || t('painel.guardado');
        setTimeout(function () { if (msg.textContent === (okText || t('painel.guardado'))) msg.textContent = ''; }, 3000);
      }
      return r;
    }, function (err) {
      if (msg) { msg.className = 'msg err'; msg.textContent = err.message; }
      else showError(err);
      throw err;
    }).then(function (r) { if (btn) btn.disabled = false; return r; }, function () { if (btn) btn.disabled = false; });
  }
  function showError(err) { confirmBox(t('painel.nao_deu'), esc(err.message), { yes: t('painel.ok'), noCancel: true }); }

  function confirmBox(title, html, o) {
    o = o || {};
    var m = $('#modal');
    $('#modalTitle').textContent = title;
    $('#modalBody').innerHTML = html;
    var yes = $('#modalYes'), no = $('#modalNo');
    yes.textContent = o.yes || t('painel.confirmar');
    yes.className = 'btn ' + (o.danger ? 'danger' : 'primary');
    no.hidden = !!o.noCancel;
    m.hidden = false;
    setTimeout(function () { (o.noCancel ? yes : no).focus(); }, 30);
    return new Promise(function (resolve) {
      function done(v) { m.hidden = true; yes.onclick = no.onclick = null; document.onkeydown = null; resolve(v); }
      yes.onclick = function () { done(true); };
      no.onclick = function () { done(false); };
      document.onkeydown = function (e) { if (e.key === 'Escape') done(false); };
    });
  }

  function copyText(text) {
    if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(text);
    var ta = document.createElement('textarea');
    ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select();
    try { document.execCommand('copy'); } finally { document.body.removeChild(ta); }
    return Promise.resolve();
  }

  /* ---------------- loading ---------------- */
  function loadPlayers(gid) {
    if (!gid) return Promise.resolve([]);
    return api('GET', '/api/groups/' + encodeURIComponent(gid) + '/players').then(function (list) {
      S.players[gid] = (list || []).slice().sort(byNumber);
      return S.players[gid];
    });
  }
  function loadSponsors(gid) {
    return api('GET', '/api/groups/' + encodeURIComponent(gid) + '/sponsors').then(function (list) {
      S.sponsors[gid] = list || [];
      return S.sponsors[gid];
    });
  }
  function loadGroups() {
    return api('GET', '/api/groups').then(function (g) {
      S.groups = (g || []).filter(function (x) { return x.id !== 'geral'; });
    });
  }
  function emptyGame() {
    return { group_id: S.groups.length ? S.groups[0].id : '', fpb_game_id: null,
      away: { name: '', short: '', color: '', crest_url: '' },
      start: '', venue: '', competition: '', round: '', squad: [] };
  }
  function normGame(g) {
    var base = emptyGame();
    g = g || {};
    for (var k in base) if (g[k] === undefined || g[k] === null) g[k] = base[k];
    if (g.fpb_game_id === '') g.fpb_game_id = null;
    g.away = Object.assign({}, base.away, g.away || {});
    return g;
  }
  function setGame(g) {
    S.game = normGame(g);
    S.draft = clone(S.game);
    S.gameNewer = null;
  }
  function same(a, b) { return JSON.stringify(a) === JSON.stringify(b); }

  // Another device (or the server, with the FPB crest) changed the game: take
  // it, unless this panel has edits not yet saved; then offer it instead.
  function refreshGame() {
    return api('GET', '/api/game').then(function (g) {
      g = normGame(g);
      if (same(g, S.game)) return;
      if (!same(S.draft, S.game)) {
        S.gameNewer = g;
        if (S.tab === 'jogo') renderJogo();
        return;
      }
      takeGame(g);
    }, function () {});
  }
  // The Jogo tab has no squad card until there is an escalão.
  function refreshSquadCard() {
    var card = $('#jSquadCard');
    if (S.tab === 'jogo' && card) card.innerHTML = renderSquad();
  }
  function takeGame(g) {
    setGame(g);
    if (S.tab === 'jogo') renderJogo();
    if (S.tab === 'ecras') renderEcras();
    loadPlayers(S.game.group_id).then(function () {
      refreshSquadCard();
      renderLtPlayers(); updateLowerThird();
    });
  }
  // Age groups made from the FPB: the Game tab picks one if it had none.
  function groupsArrived() {
    var none = !S.groups.length;
    return Promise.all([loadGroups(), api('GET', '/api/settings').then(function (s) { S.settings = s; })]).then(function () {
      drawClubHint();
      if (S.draft && !S.draft.group_id && S.groups.length) {
        S.draft.group_id = S.groups[0].id;
        loadPlayers(S.draft.group_id).then(refreshSquadCard);
      }
      if (S.tab === 'plantel') renderPlantel();
      if (S.tab === 'jogo' && none && S.groups.length) renderJogo();
      refreshInicio();
    });
  }
  function loadStatus() {
    return api('GET', '/api/status').then(function (s) {
      S.status = s; renderChips(); renderStream(); updateCameraButtons();
      var c = s && s.club_setup, was = S.clubRunning;
      S.clubRunning = !!(c && c.running);
      if (S.clubRunning) {
        var cm = $('#clubMsg'); if (cm) cm.textContent = clubProgress(c);
        if (!S.clubTimer) S.clubTimer = setTimeout(function () { S.clubTimer = null; loadStatus(); }, 1500);
      } else if (was) {
        groupsArrived();
      }
      drawPhoneNet();
      var u = $('#dUrl'); if (u && s && s.overlay_url) u.value = s.overlay_url;
      if (S.tab === 'ajuda') renderAjudaDir();
      renderCheckAsk();
      renderUpdateOffer();
      renderShortcutAsk();
      if (updateRunning(s && s.update)) followUpdate();
      renderFeedback();
      refreshInicio();
      var dz = $('#dTz');
      if (dz && s && s.timezone && !(S.settings.club || {}).timezone) dz.options[0].textContent = t('painel.clube.fuso_pais_n', { fuso: s.timezone.replace(/_/g, ' ') });
      // The PC card needs the status: draw it once it comes in.
      if (S.tab === 'definicoes' && s && ((s.shortcut && !$('#dShortcut')) || (s.autostart && !$('#dAutostart')))) renderDefinicoes();
    }, function () {});
  }

  /* ---------------- live state (SSE) ---------------- */
  var es = null;
  function connectEvents() {
    if (es) { try { es.close(); } catch (e) {} }
    es = new EventSource('/api/events');
    es.addEventListener('state', function (ev) {
      try { S.state = JSON.parse(ev.data); } catch (e) { return; }
      $('#offline').hidden = true;
      onLive();
    });
    es.onopen = function () { $('#offline').hidden = true; };
    es.onerror = function () { $('#offline').hidden = false; };
  }

  var liveGame = null, lastScore = null, lastSide = '';
  function onLive() {
    var st = S.state; if (!st) return;
    var lv = st.live || {}, game = st.game || {};
    var gk = JSON.stringify([game.group && game.group.id, game.away, game.start, game.venue, game.competition, game.round,
      (game.squad || []).map(function (p) { return p.number + ' ' + p.name; })]);
    if (liveGame !== null && gk !== liveGame && S.game) refreshGame();
    liveGame = gk;
    var hn = (game.home && game.home.short) || lv.home_name || t('painel.topo.casa');
    var an = (game.away && game.away.short) || lv.away_name || t('painel.topo.fora');
    // The side that scored last has its last digit lit, until the other side scores.
    var hs = lv.home == null ? '' : String(lv.home), as = lv.away == null ? '' : String(lv.away);
    if (lastScore && +hs > +lastScore[0]) lastSide = 'home';
    else if (lastScore && +as > +lastScore[1]) lastSide = 'away';
    lastScore = [hs, as];
    function num(v, lit) {
      return '<span class="n">' + (lit && v ? esc(v.slice(0, -1)) + '<span class="lit">' + esc(v.slice(-1)) + '</span>' : esc(v)) + '</span>';
    }
    function sig(name, side) {
      var c = side && side.color;
      return '<span class="sig"' + (/^#[0-9a-f]{3,8}$/i.test(c || '') ? ' style="--c:' + c + '"' : '') + '>' + esc(name) + '</span>';
    }
    $('#liveScore').innerHTML = sig(hn, game.home) + ' ' + num(hs, lastSide === 'home') + '<span class="sep">–</span>' + num(as, lastSide === 'away') + ' ' + sig(an, game.away);
    $('#liveClock').textContent = lv.period ? t('painel.topo.periodo', { periodo: lv.period, relogio: lv.clock || '' }) : (lv.clock || '');
    // A silent box leaves the last score it sent: it mustn't pass for live.
    $('#live').classList.toggle('stale', boxSilent());
    $('#liveScore').dataset.stale = boxSilent() ? t('painel.topo.antigo') : '';
    var cur = st.screen && st.screen.current;
    var tag = $('#liveScreen');
    var label = st.demo ? t('painel.topo.demo') : cur === 'promo' ? t('painel.nav.promo') : (SCREENS.filter(function (s) { return s.id === cur; })[0] || {}).label;
    tag.hidden = !label;
    tag.textContent = label || '';
    tag.classList.toggle('demo-tag', !!st.demo);
    updateCameraButtons();
    updateScreenButtons();
    updateLowerThird();
    renderPromoAir();
    renderChips();
    renderStream();
    if (S.tab === 'caixa') { renderCaixaStatus(); renderSerialState(); }
    refreshInicio();
    var demo = $('#setDemo');
    if (demo && !demo.disabled) demo.checked = !!st.demo;
  }

  /* ---------------- tabs ---------------- */
  function showTab(name) {
    if (TABS.indexOf(name) < 0) name = 'jogo';
    if (name !== 'inicio' && wzLeave(name)) return;
    S.tab = name;
    TABS.forEach(function (tx) {
      $('#tab-' + tx).hidden = tx !== name;
      var nb = $('.nav [data-tab="' + tx + '"]');
      if (nb) nb.setAttribute('aria-selected', tx === name ? 'true' : 'false');
    });
    try { localStorage.setItem('painel.tab', name); } catch (e) {}
    // On a phone the tab row scrolls sideways: keep the open tab in sight, clear of the fade at the right edge.
    var navBtn = $('.nav [data-tab="' + name + '"]'), nav = navBtn && navBtn.parentElement;
    if (nav) nav.scrollLeft = Math.max(0, Math.min(nav.scrollLeft, navBtn.offsetLeft - 8), navBtn.offsetLeft + navBtn.offsetWidth + 56 - nav.clientWidth);
    // The flow reuses the YouTube and OBS ids of Definições: only one is drawn at a time.
    if (name !== 'inicio') $('#inicio').innerHTML = '';
    if (name === 'inicio') { $('#definicoes').innerHTML = ''; openInicio(); }
    if (name === 'ecras') { renderEcras(); fitPreview(); }
    if (name === 'jogo') renderJogo();
    if (name === 'plantel') renderPlantel();
    if (name === 'patrocinadores') renderSponsors();
    if (name === 'promo') renderPromo();
    if (name === 'transmissoes') renderTransmissoes();
    if (name === 'definicoes') { renderDefinicoes(); loadYt(); }
    clearInterval(devTimer);
    if (name === 'caixa') { renderCaixa(); loadDevices(); devTimer = setInterval(function () { loadDevices(); loadCapture(); if (S.settings && S.settings.input === 'serial') loadSerial().catch(function () {}); }, 2000); }
    if (name === 'ajuda') renderAjudaDir();
    renderStream();
    window.scrollTo(0, 0);
  }

  /* ================= 1. JOGO ================= */
  function renderJogo() {
    var root = $('#jogo'), d = S.draft;
    if (!d) { root.innerHTML = '<p class="hint">' + t('painel.a_carregar') + '</p>'; return; }
    if (!S.groups.length) {
      // A redraw keeps what is being typed.
      var typed = $('#jNewGroupName'), name = typed ? typed.value : '';
      root.innerHTML = '<div class="card"><h2>' + t('painel.jogo.sem_escaloes') + '</h2>' +
        '<p>' + t('painel.jogo.sem_escaloes_dica') + '</p>' +
        '<form class="row" id="jNewGroup"><label class="field grow"><span>' + t('painel.jogo.escalao') + '</span><input id="jNewGroupName" maxlength="60" autocomplete="off" placeholder="' + t('painel.plantel.novo_escalao_ex') + '" value="' + esc(name) + '"></label>' +
        '<button class="btn primary" type="submit">' + t('painel.atalho.criar') + '</button><span class="msg" role="status"></span></form></div>';
      return;
    }
    var g = groupById(d.group_id);
    var opts = S.groups.map(function (x) {
      return '<option value="' + esc(x.id) + '"' + (x.id === d.group_id ? ' selected' : '') + '>' + esc(groupLabel(x)) + '</option>';
    }).join('');
    var a = d.away;
    var made = S.made && S.made.id === d.group_id ? S.made : null;
    var color = a.color || '#5C6170';
    var ratio = contrastWithWhite(color);
    var custom = !SWATCHES.some(function (c) { return c.toLowerCase() === color.toLowerCase(); });

    var html = '';
    if (S.gameNewer) html += '<div class="ask"><p class="txt"><b>' + t('painel.jogo.mudado') + '</b><span class="hint">' + t('painel.jogo.mudado_dica') + '</span></p>' +
      '<div class="row"><button class="btn primary" type="button" data-act="game-newer">' + t('painel.jogo.usar_guardado') + '</button></div></div>';
    html += '<div class="card"><div class="row">' +
      '<label class="field grow"><span>' + t('painel.jogo.escalao') + '</span><select id="jGroup">' + (d.group_id ? '' : '<option value="">' + t('painel.escolha') + '</option>') + opts + '</select></label>' +
      ((g ? fpbForGroup(g) : fpbOffered()) ? '<button class="btn dark" data-act="fpb-games"' + (g && g.fpb_team_id ? '' : ' disabled') + '>' + t('painel.jogo.escolher_fpb') + '</button>' : '') +
      '<button class="btn" data-act="manual">' + t('painel.jogo.manual') + '</button>' +
      '</div>';
    if (g && !g.fpb_team_id && fpbForGroup(g)) html += '<p class="hint" style="margin-top:10px">' + t('painel.jogo.sem_fpb') + '</p>';
    if (S.fpbGamesErr) html += '<p class="alert" style="margin-top:12px">' + esc(S.fpbGamesErr) + '</p>';
    if (S.fpbGames) html += renderFpbGames();
    html += '</div>';
    // Right after a team is made the opponent comes first, with one save above the fold.
    if (g && !made) html += fixturesCard(g);

    html += '<div class="card"><h2>' + t('painel.jogo.adversario') + (d.fpb_game_id ? ' <span class="badge">FPB</span>' : '') + '</h2>' +
      (made ? '<p class="msg ok" id="jMade" role="status">' + t('painel.jogo.escalao_criado', { nome: esc(made.name) }) + '</p>' : '') +
      '<div class="opp">' +
      '<div class="opp-crest"><div class="crest-tile" id="jCrest" style="--opp:' + esc(color) + '">' +
        (a.crest_url ? '<img src="' + esc(a.crest_url) + '" alt="' + t('painel.jogo.emblema_alt') + '">' : esc(a.short || initials(a.name))) + '</div>' +
        '<div class="stack">' +
        '<label class="btn small filebtn" style="width:100%">' + t('painel.jogo.carregar_emblema') + '<input type="file" id="jCrestFile" accept="image/png,image/jpeg,image/svg+xml"></label>' +
        (a.crest_url ? '<button class="btn quiet small" data-act="crest-clear" style="width:100%">' + t('painel.retirar') + '</button>' : '') +
        '<span class="msg"></span></div></div>' +
      '<div class="stack">' +
        '<div class="row row-top">' +
          '<label class="field grow"><span>' + t('painel.jogo.nome') + '</span><input id="jName"' + (made ? ' aria-describedby="jMade"' : '') + ' maxlength="20" value="' + esc(a.name) + '" autocomplete="off"><div class="counter" id="jNameC">' + a.name.length + '/20</div></label>' +
          '<label class="field" style="width:120px"><span>' + t('painel.jogo.sigla') + '</span><input id="jShort" maxlength="4" value="' + esc(a.short) + '" autocomplete="off"></label>' +
        '</div>' +
        '<div><span class="label">' + t('painel.jogo.cor') + '</span><div class="swatches">' +
          SWATCHES.map(function (c) {
            return '<button type="button" class="swatch" data-color="' + c + '" style="background:' + c + '" aria-label="' + t('painel.jogo.cor_n', { cor: c }) + '" aria-pressed="' + (c.toLowerCase() === color.toLowerCase()) + '"></button>';
          }).join('') +
          '<label class="btn small filebtn colorbtn">' + (custom ? '<i style="background:' + esc(color) + '"></i>' : '') + t('painel.jogo.outra_cor') +
            '<input type="color" id="jColor" value="' + esc(/^#[0-9a-f]{6}$/i.test(color) ? color : '#5C6170') + '"></label>' +
        '</div>' +
        (ratio !== null && ratio < 4.5 ? '<p class="warn" style="margin-top:8px">' + t('painel.jogo.cor_clara') + '</p>' : '') +
        (!a.color && d.fpb_game_id ? '<p class="hint" style="margin-top:6px">' + t('painel.jogo.cor_do_emblema') + '</p>' : '') +
        '</div>' +
      '</div></div></div>';
    if (g && made) html += fixturesCard(g);

    html += '<div class="card"><h2>' + t('painel.jogo.detalhes') + '</h2><div class="cols">' +
      '<label class="field"><span>' + t('painel.jogo.data_hora') + '</span><input type="datetime-local" id="jStart" value="' + esc(toInputDT(d.start)) + '"></label>' +
      '<label class="field"><span>' + t('painel.jogo.pavilhao') + '</span><input id="jVenue" value="' + esc(d.venue) + '"></label>' +
      '<label class="field"><span>' + t('painel.jogo.competicao') + '</span><input id="jComp" value="' + esc(d.competition) + '"></label>' +
      '<label class="field"><span>' + t('painel.jogo.jornada_fase') + '</span><input id="jRound" value="' + esc(d.round) + '"></label>' +
      '</div></div>';

    html += '<div class="card" id="jSquadCard">' + renderSquad() + '</div>';

    html += '<div class="savebar"><button class="btn primary" data-act="save-game">' + t('painel.jogo.guardar') + '</button><span class="msg"></span>' +
      '<span style="flex:1"></span>' + (made ? '' : '<button class="btn danger" data-act="new-game">' + t('painel.jogo.novo') + '</button>') + '</div>';
    root.innerHTML = html;
  }

  // Calendário: the escalão's games typed or imported by the club (any club, with or without the FPB).
  // A game picked here fills the game of the day, as one picked from the FPB does.
  // With a calendar link, its games join the list (cal: true), read-only.
  // first: the card's own first load, drawn alone so the rest of the tab keeps its focus.
  function loadFixtures(gid, first) {
    var g = groupById(gid), enc = encodeURIComponent(gid);
    S.calErr = S.calErr || {};
    var cal = g && g.calendar_url ? api('GET', '/api/groups/' + enc + '/calendar').then(function (l) { S.calErr[gid] = ''; return l || []; },
      function (err) { S.calErr[gid] = err.message; return []; }) : Promise.resolve([]);
    return Promise.all([api('GET', '/api/groups/' + enc + '/fixtures'), cal]).then(function (r) {
      var list = (r[0] || []).concat(r[1].map(function (f) { return Object.assign({ cal: true }, f); }));
      list.sort(function (a, b) { return new Date(a.start) - new Date(b.start); });
      S.fixtures = S.fixtures || {};
      S.fixtures[gid] = list;
      var card = $('#jFixtures');
      if (S.tab !== 'jogo') return;
      if (!first) renderJogo();
      else if (card && S.draft.group_id === gid) card.outerHTML = fixturesCard(groupById(gid));
    }, function (err) { S.fixtures = S.fixtures || {}; S.fixtures[gid] = []; showError(err); });
  }
  function fixturesCard(g) {
    S.fixtures = S.fixtures || {};
    var all = S.fixtures[g.id];
    var html = '<div class="card" id="jFixtures"><h2>' + t('painel.calendario.titulo') + '</h2>';
    if (!all) { loadFixtures(g.id, true); return html + '<p class="hint">' + t('painel.a_carregar') + '</p></div>'; }
    var soon = Date.now() - 3 * 3600e3;
    var next = all.filter(function (f) { return new Date(f.start).getTime() >= soon; });
    if (!next.length) html += '<p class="hint">' + (fpbForGroup(g) && g.fpb_team_id ? t('painel.calendario.vazio_fpb') : t('painel.calendario.vazio')) + '</p>';
    else html += '<div class="games" role="list">' + next.map(function (f) {
      var d = new Date(f.start), o = f.opponent || {};
      var sel = !S.draft.fpb_game_id && S.draft.start && new Date(S.draft.start).getTime() === d.getTime() && S.draft.away.name === o.name;
      return '<div class="fx-row" role="listitem"><button class="game-pick' + (sel ? ' sel' : '') + '" data-act="pick-fixture" data-fid="' + esc(f.id) + '">' +
        '<span class="when">' + t('painel.jogo.fpb_data', { dia_semana: DOW[d.getDay()], dia: d.getDate(), mes: MON[d.getMonth()] }) + '<small>' + hhmm(d) + '</small></span>' +
        '<span class="who">' + esc(o.name) + '<small>' + esc([f.competition, /^\d{1,3}$/.test(f.round || '') ? t('jogo.jornada', { n: f.round }) : f.round].filter(Boolean).join(', ')) + '</small>' +
        '<span class="where">' + esc(f.venue || '') + '</span></span>' +
        '<span class="ha">' + (f.home ? t('painel.topo.casa') : t('painel.topo.fora')) + (f.cal ? '<small>' + t('painel.calendario.do_link') + '</small>' : '') + '</span></button>' +
        (f.cal ? '' : '<button class="btn quiet small" data-act="del-fixture" data-fid="' + esc(f.id) + '" aria-label="' + t('painel.calendario.apagar_jogo', { adversario: esc(o.name) }) + '">' + t('painel.apagar') + '</button>') + '</div>';
    }).join('') + '</div>';
    html += '<details class="fx-add"' + (all.length || (S.made && S.made.id === g.id) ? '' : ' open') + '><summary>' + t('painel.calendario.juntar') + '</summary>' +
      '<form id="fxForm" class="stack" style="margin-top:12px"><div class="cols">' +
        '<label class="field"><span>' + t('painel.jogo.data_hora') + '</span><input type="datetime-local" id="fxStart" required></label>' +
        '<label class="field"><span>' + t('painel.calendario.onde') + '</span><select id="fxHome"><option value="1">' + t('painel.calendario.em_casa') + '</option><option value="0">' + t('painel.calendario.fora') + '</option></select></label>' +
        '<label class="field"><span>' + t('painel.jogo.nome') + '</span><input id="fxName" maxlength="20" required autocomplete="off"></label>' +
        '<label class="field"><span>' + t('painel.jogo.sigla') + '</span><input id="fxShort" maxlength="4" autocomplete="off"></label>' +
        '<label class="field"><span>' + t('painel.jogo.pavilhao') + '</span><input id="fxVenue"></label>' +
        '<label class="field"><span>' + t('painel.jogo.competicao') + '</span><input id="fxComp"></label>' +
        '<label class="field"><span>' + t('painel.jogo.jornada_fase') + '</span><input id="fxRound"></label>' +
        '<label class="field"><span>' + t('painel.calendario.emblema') + '</span><input type="file" id="fxCrest" accept="image/png,image/jpeg,image/svg+xml"></label>' +
      '</div><div class="row"><button class="btn primary" type="submit">' + t('painel.calendario.guardar_jogo') + '</button><span class="msg"></span></div></form></details>';
    html += csvRow('fxCsv', 'jogos.csv', t('painel.csv.modelo_jogos'), t('painel.csv.dica_jogos')) + csvResult('fixtures', g.id);
    var calErr = (S.calErr || {})[g.id];
    html += '<details class="fx-add"' + (g.calendar_url ? ' open' : '') + '><summary>' + t('painel.calendario.link') + '</summary>' +
      '<p class="hint" style="margin-top:8px">' + t('painel.calendario.link_dica') + '</p>' +
      '<div class="row" style="align-items:center"><input id="fxCal" type="url" style="flex:1;min-width:240px" placeholder="https://… .ics" value="' + esc(g.calendar_url || '') + '" aria-label="' + t('painel.calendario.link') + '">' +
      '<button class="btn" type="button" data-act="cal-save">' + t('painel.calendario.link_guardar') + '</button>' +
      '<span class="msg' + (calErr ? ' err' : '') + '" role="status">' + esc(calErr || '') + '</span></div></details>';
    return html + '</div>';
  }
  function pickFixture(f, btn) {
    var d = S.draft, o = f.opponent || {};
    d.fpb_game_id = null;
    d.away = { name: o.name || '', short: (o.short || initials(o.name)).toUpperCase().slice(0, 4), color: o.color || '', crest_url: o.crest_url || '' };
    d.start = f.start;
    d.venue = f.venue || '';
    d.competition = f.competition || '';
    d.round = /^\d{1,3}$/.test(f.round || '') ? t('jogo.jornada', { n: f.round }) : (f.round || '');
    busy(btn, function () { return saveGame(); }, t('painel.jogo.escolhido'));
  }
  // An import button for a CSV, with a template to download.
  function csvRow(id, file, template, hint) {
    return '<div class="csv-row"><label class="btn small filebtn">' + t('painel.csv.importar') + '<input type="file" id="' + id + '" accept=".csv,text/csv,text/plain"></label>' +
      '<a class="btn quiet small" download="' + file + '" href="data:text/csv;charset=utf-8,' + encodeURIComponent(template) + '">' + t('painel.csv.modelo') + '</a>' +
      '<span class="msg" role="status"></span><p class="hint">' + hint + '</p></div>';
  }
  function csvResult(kind, gid) {
    var r = S.csvResult;
    if (!r || r.kind !== kind || r.gid !== gid) return '';
    var html = '<div class="csv-result" role="status"><p><b>' + (kind === 'players'
      ? t('painel.csv.resultado_plantel', { novos: r.added, atualizados: r.updated || 0 })
      : t('painel.csv.resultado_jogos', { novos: r.added })) + '</b></p>';
    if (r.skipped && r.skipped.length) html += '<p>' + t('painel.csv.ignoradas') + '</p><ul>' + r.skipped.map(function (x) {
      return '<li>' + t('painel.csv.linha', { n: x.line, motivo: esc(x.reason) }) + '</li>';
    }).join('') + '</ul>';
    return html + '</div>';
  }
  function postCSV(path, input) {
    var fd = new FormData(); fd.append('file', input.files[0]);
    input.value = '';
    return api('POST', path, fd);
  }
  function manualEvents() {
    $('#plantel').addEventListener('change', function (e) {
      var tx = e.target, gid = S.plantelGid;
      if (tx.id === 'pCsv' && tx.files && tx.files[0]) {
        busy(tx.closest('label'), function () {
          return postCSV('/api/groups/' + encodeURIComponent(gid) + '/players/csv', tx).then(function (r) {
            S.players[gid] = r.players;
            S.csvResult = { kind: 'players', gid: gid, added: r.added, updated: r.updated, skipped: r.skipped };
            renderPlantel();
            // Photo addresses download in the background; read the players again shortly.
            setTimeout(function () { loadPlayers(gid).then(function () { if (S.tab === 'plantel') renderPlantel(); }); }, 4000);
          });
        });
      } else if (tx.matches('[data-photo-file]') && tx.files && tx.files[0]) {
        var pid = tx.closest('[data-pid]').dataset.pid, fd = new FormData();
        fd.append('file', tx.files[0]);
        tx.value = '';
        busy(tx.closest('label'), function () {
          return api('POST', '/api/groups/' + encodeURIComponent(gid) + '/players/' + encodeURIComponent(pid) + '/photo', fd).then(function () {
            return loadPlayers(gid).then(renderPlantel);
          });
        });
      }
    });
    $('#plantel').addEventListener('click', function (e) {
      var b = e.target.closest('[data-act="photo-remove"]'); if (!b) return;
      var gid = S.plantelGid, pid = b.closest('[data-pid]').dataset.pid;
      busy(b, function () {
        return api('DELETE', '/api/groups/' + encodeURIComponent(gid) + '/players/' + encodeURIComponent(pid) + '/photo').then(function () {
          return loadPlayers(gid).then(renderPlantel);
        });
      });
    });
    var jogo = $('#jogo');
    jogo.addEventListener('change', function (e) {
      var tx = e.target, gid = S.draft && S.draft.group_id;
      if (tx.id !== 'fxCsv' || !tx.files || !tx.files[0] || !gid) return;
      busy(tx.closest('label'), function () {
        return postCSV('/api/groups/' + encodeURIComponent(gid) + '/fixtures/csv', tx).then(function (r) {
          S.fixtures[gid] = r.fixtures;
          S.csvResult = { kind: 'fixtures', gid: gid, added: r.added, skipped: r.skipped };
          renderJogo();
        });
      });
    });
    jogo.addEventListener('submit', function (e) {
      if (e.target.id !== 'fxForm') return;
      e.preventDefault();
      var gid = S.draft.group_id, btn = e.target.querySelector('[type="submit"]'), crest = $('#fxCrest').files[0];
      var body = {
        start: zonedISO($('#fxStart').value),
        home: $('#fxHome').value === '1',
        opponent: { name: $('#fxName').value.trim(), short: $('#fxShort').value.trim() },
        venue: $('#fxVenue').value.trim(), competition: $('#fxComp').value.trim(), round: $('#fxRound').value.trim()
      };
      busy(btn, function () {
        return api('POST', '/api/groups/' + encodeURIComponent(gid) + '/fixtures', body).then(function (f) {
          if (!crest) return;
          var fd = new FormData(); fd.append('file', crest);
          return api('POST', '/api/groups/' + encodeURIComponent(gid) + '/fixtures/' + encodeURIComponent(f.id) + '/crest', fd);
        }).then(function () { return loadFixtures(gid); });
      });
    });
    jogo.addEventListener('click', function (e) {
      var cs = e.target.closest('[data-act="cal-save"]');
      if (cs) {
        var cgid = S.draft.group_id;
        busy(cs, function () {
          return api('PUT', '/api/groups/' + encodeURIComponent(cgid), { calendar_url: $('#fxCal').value.trim() }).then(function (g) {
            S.groups = S.groups.map(function (x) { return x.id === g.id ? g : x; });
            return loadFixtures(cgid);
          });
        }, t('painel.marcar.guardado'));
        return;
      }
      var b = e.target.closest('[data-act="pick-fixture"], [data-act="del-fixture"]'); if (!b) return;
      var gid = S.draft.group_id, list = (S.fixtures && S.fixtures[gid]) || [];
      var f = list.filter(function (x) { return x.id === b.dataset.fid; })[0]; if (!f) return;
      if (b.dataset.act === 'pick-fixture') { pickFixture(f, b); return; }
      confirmBox(t('painel.calendario.apagar_pergunta', { adversario: esc(f.opponent.name) }), '', { yes: t('painel.apagar'), danger: true }).then(function (ok) {
        if (ok) busy(b, function () { return api('DELETE', '/api/groups/' + encodeURIComponent(gid) + '/fixtures/' + encodeURIComponent(f.id)).then(function () { return loadFixtures(gid); }); });
      });
    });
  }

  function renderFpbGames() {
    var g = groupById(S.draft.group_id);
    var list = S.fpbGames.games || [];
    var teamId = S.fpbGames.team ? S.fpbGames.team.id : (g && g.fpb_team_id);
    if (!list.length) return '<p class="hint" style="margin-top:12px">' + t('painel.jogo.fpb_sem_jogos') + '</p>';
    return '<div class="games" role="list">' + list.map(function (x, i) {
      var home = String(x.home && x.home.id) === String(teamId);
      var opp = home ? x.away : x.home;
      var d = fpbDate(x.date, x.time);
      var sel = String(S.draft.fpb_game_id) === String(x.id);
      return '<button class="game-pick' + (sel ? ' sel' : '') + '" data-act="pick-game" data-i="' + i + '" role="listitem">' +
        '<span class="when">' + t('painel.jogo.fpb_data', { dia_semana: DOW[d.getDay()], dia: d.getDate(), mes: MON[d.getMonth()] }) + '<small>' + hhmm(d) + '</small></span>' +
        '<span class="who">' + esc(opp ? opp.name : '?') + '<small>' + esc([x.competition_name, x.game_week ? t('jogo.jornada', { n: x.game_week }) : x.phase_name].filter(Boolean).join(' · ')) + '</small>' +
        '<span class="where">' + esc(x.location || '') + '</span></span>' +
        '<span class="ha">' + (home ? t('painel.topo.casa') : t('painel.topo.fora')) + '</span></button>';
    }).join('') + '</div>';
  }

  function renderSquad() {
    var d = S.draft, list = S.players[d.group_id];
    if (!d.group_id) return '<h2>' + t('painel.jogo.plantel_do_dia') + '</h2><p class="hint">' + t('painel.jogo.escolha_escalao') + '</p>';
    if (!list) return '<h2>' + t('painel.jogo.plantel_do_dia') + '</h2><p class="hint">' + t('painel.jogo.a_carregar_jogadores') + '</p>';
    list = list.filter(function (p) { return !p.inactive; });
    var picked = {};
    d.squad.forEach(function (s) { picked[s.player_id] = s; });
    var n = d.squad.length;
    var html = '<h2>' + t('painel.jogo.plantel_do_dia') + ' <span class="count" id="jCount">' + t('painel.jogo.contagem', { n: n, max: MAX_SQUAD }) + '</span></h2>';
    if (!list.length) return html + '<p class="hint">' + t('painel.jogo.sem_jogadores') + '</p>';
    html += '<p class="hint" style="margin-bottom:10px">' + t('painel.jogo.marque') + '</p>';
    html += '<p class="warn" id="jOver" style="margin-bottom:10px"' + (n > MAX_SQUAD ? '' : ' hidden') + '>' + t('painel.jogo.mais_de_12') + '</p>';
    html += '<div class="squad">' + list.map(function (p) {
      var s = picked[p.id];
      var id = 'sq-' + p.id;
      return '<div class="squad-row' + (s ? ' on' : '') + '">' +
        '<input type="checkbox" id="' + esc(id) + '" data-sq="' + esc(p.id) + '"' + (s ? ' checked' : '') + '>' +
        '<label for="' + esc(id) + '">' + esc(p.display_name) + '</label>' +
        '<input type="text" inputmode="numeric" maxlength="2" data-sqn="' + esc(p.id) + '" value="' + esc(s ? s.number : p.number) + '" aria-label="' + t('painel.jogo.numero_de', { nome: esc(p.display_name) }) + '"' + (s ? '' : ' disabled') + '>' +
        '</div>';
    }).join('') + '</div>';
    return html;
  }

  function gameEvents() {
    $('#jogo').addEventListener('submit', function (e) {
      if (e.target.id !== 'jNewGroup') return;
      e.preventDefault();
      var input = $('#jNewGroupName'), btn = e.target.querySelector('[type="submit"]');
      busy(btn, function () {
        return api('POST', '/api/groups', { name: input.value.trim() }).then(function (g) {
          return loadGroups().then(function () {
            S.draft.group_id = g.id;
            S.made = g;
            // Focus once the calendar is in: its load redraws the tab.
            return loadFixtures(g.id).then(function () {
              var opp = $('#jName'); if (opp) { opp.closest('.card').scrollIntoView(); opp.focus({ preventScroll: true }); }
              loadPlayers(g.id).then(refreshSquadCard);
            });
          });
        });
      });
    });
    var root = $('#jogo');
    root.addEventListener('change', function (e) {
      var tx = e.target, d = S.draft;
      if (tx.id === 'jGroup') {
        d.group_id = tx.value; d.squad = []; S.fpbGames = null; S.fpbGamesErr = '';
        renderJogo();
        loadPlayers(d.group_id).then(refreshSquadCard, showError);
      } else if (tx.id === 'jColor') {
        d.away.color = tx.value.toUpperCase(); renderJogo();
      } else if (tx.id === 'jStart') {
        d.start = zonedISO(tx.value);
      } else if (tx.id === 'jCrestFile' && tx.files && tx.files[0]) {
        var fd = new FormData(); fd.append('file', tx.files[0]);
        busy(tx.closest('label'), function () {
          return api('POST', '/api/game/opponent-logo', fd).then(function (r) { d.away.crest_url = r.crest_url; renderJogo(); });
        }, t('painel.carregado'));
      } else if (tx.dataset.sq) {
        var pid = tx.dataset.sq;
        var p = (S.players[d.group_id] || []).filter(function (x) { return String(x.id) === pid; })[0];
        var numInput = $('[data-sqn="' + pid + '"]', root);
        if (tx.checked) d.squad.push({ player_id: p.id, number: numInput.value || p.number });
        else d.squad = d.squad.filter(function (s) { return String(s.player_id) !== pid; });
        tx.parentElement.classList.toggle('on', tx.checked);
        numInput.disabled = !tx.checked;
        $('#jCount').textContent = t('painel.jogo.contagem', { n: d.squad.length, max: MAX_SQUAD });
        $('#jOver').hidden = d.squad.length <= MAX_SQUAD;
      }
    });
    root.addEventListener('input', function (e) {
      var tx = e.target, d = S.draft;
      if (tx.id === 'jName') { d.away.name = tx.value; $('#jNameC').textContent = tx.value.length + '/20'; updateCrestTile(); }
      else if (tx.id === 'jShort') { d.away.short = tx.value.toUpperCase(); tx.value = d.away.short; updateCrestTile(); }
      else if (tx.id === 'jVenue') d.venue = tx.value;
      else if (tx.id === 'jComp') d.competition = tx.value;
      else if (tx.id === 'jRound') d.round = tx.value;
      else if (tx.dataset.sqn) {
        tx.value = tx.value.replace(/\D/g, '');
        d.squad.forEach(function (s) { if (String(s.player_id) === tx.dataset.sqn) s.number = tx.value; });
      }
    });
    root.addEventListener('click', function (e) {
      var go = e.target.closest('[data-goto]');
      if (go) { e.preventDefault(); showTab(go.dataset.goto); return; }
      var sw = e.target.closest('.swatch');
      if (sw) { S.draft.away.color = sw.dataset.color; renderJogo(); return; }
      var b = e.target.closest('[data-act]'); if (!b) return;
      var act = b.dataset.act, d = S.draft;
      if (act === 'game-newer') { takeGame(S.gameNewer); return; }
      if (act === 'fpb-games') {
        var g = groupById(d.group_id);
        busy(b, function () {
          S.fpbGamesErr = '';
          return api('GET', '/api/fpb/teams/' + encodeURIComponent(g.fpb_team_id) + '/next-games').then(function (r) {
            S.fpbGames = r || { games: [] }; renderJogo();
          }, function (err) { S.fpbGames = null; S.fpbGamesErr = err.message; renderJogo(); });
        }, ' ');
      } else if (act === 'manual') {
        var fresh = emptyGame();
        fresh.group_id = d.group_id; fresh.squad = d.squad;
        S.draft = fresh;
        S.fpbGames = null;
        renderJogo();
        $('#jName').focus();
      } else if (act === 'pick-game') {
        pickGame(S.fpbGames.games[+b.dataset.i], b);
      } else if (act === 'crest-clear') {
        d.away.crest_url = ''; renderJogo();
      } else if (act === 'save-game') {
        busy(b, saveGame);
      } else if (act === 'new-game') {
        confirmBox(t('painel.jogo.novo_pergunta'), '<p>' + t('painel.jogo.novo_texto') + '</p>', { yes: t('painel.jogo.novo'), danger: true }).then(function (ok) {
          if (ok) busy(b, function () { return api('POST', '/api/game/reset'); }, t('painel.jogo.periodos_apagados'));
        });
      }
    });
  }

  function updateCrestTile() {
    var a = S.draft.away, tile = $('#jCrest');
    if (tile && !a.crest_url) tile.textContent = a.short || initials(a.name);
  }

  function pickGame(x, btn) {
    var d = S.draft;
    var teamId = S.fpbGames.team ? S.fpbGames.team.id : groupById(d.group_id).fpb_team_id;
    var home = String(x.home && x.home.id) === String(teamId);
    var opp = (home ? x.away : x.home) || {};
    d.fpb_game_id = x.id;
    d.away = {
      name: '', // the server fills it from the FPB name (opponentName in game.go)
      short: String(opp.short_name && opp.short_name.length <= 4 ? opp.short_name : initials(opp.name)).toUpperCase().slice(0, 4),
      color: '', crest_url: ''
    };
    d.start = isoLocal(fpbDate(x.date, x.time));
    d.venue = (x.location || '').replace(/\s*,\s*/g, ', ').trim();
    d.competition = x.competition_name || '';
    d.round = x.game_week ? t('jogo.jornada', { n: x.game_week }) : (x.phase_name || '');
    // Save straight away so the server fetches the crest and picks the colour.
    busy(btn, function () { return saveGame(); }, t('painel.jogo.escolhido'));
  }

  function saveGame() {
    var d = S.draft;
    if (!d.group_id) return Promise.reject(new Error(t('painel.jogo.escolha_o_escalao')));
    var body = {
      group_id: d.group_id, fpb_game_id: d.fpb_game_id || null,
      away: { name: d.away.name.trim().slice(0, 20), short: d.away.short.trim().slice(0, 4), color: d.away.color || '', crest_url: d.away.crest_url || '' },
      start: d.start || '', venue: d.venue, competition: d.competition, round: d.round,
      squad: d.squad.map(function (s) { return { player_id: s.player_id, number: String(s.number || '') }; })
    };
    return api('PUT', '/api/game', body).then(function (r) {
      setGame(r || body);
      S.made = null;
      if (S.tab === 'jogo') {
        var msgText = t('painel.guardado');
        renderJogo();
        var m = $('.savebar .msg'); if (m) { m.className = 'msg ok'; m.textContent = msgText; }
      }
      renderEcras();
    });
  }

  /* ================= 2. ECRÃS ================= */
  var ecrasBuilt = false;
  function renderEcras() {
    var root = $('#ecras');
    var html = '<div class="ecras-grid"><div>' +
      '<div class="card" id="camCard" hidden><h2>' + t('painel.camaras.titulo') + '</h2><div class="cams" id="cams"></div>' +
        '<div class="cam-inset" id="camInset" hidden><span class="label" id="camInsetLb">' + t('painel.camaras.inset') + '</span>' +
        '<div class="seg" role="group" aria-labelledby="camInsetLb" id="insets"></div><p class="hint" id="camInsetDica"></p></div>' +
        '<p class="cam-aviso" id="camSaude"></p><p class="cam-aviso" id="camFrames"></p><p class="msg" id="camMsg" role="status"></p></div>' +
      '<div class="card"><h2>' + t('painel.ecras.no_ecra') + '</h2>' +
      '<div class="screens" id="screens">' + SCREENS.map(function (s) {
        return '<button class="scr' + (s.id === 'nada' ? ' nada' : '') + '" data-screen="' + s.id + '" aria-pressed="false">' +
          '<span class="scr-pv" aria-hidden="true" data-no-ar="' + esc(t('painel.ecras.no_ar')) + '"><svg viewBox="0 0 160 90">' + PV_COURT + (PV[s.id] || '') + '</svg></span>' +
          '<span class="scr-nome">' + esc(s.label) + '</span><small>' + esc(s.hint) + '</small></button>';
      }).join('') + '</div>' +
      '<div class="row" style="margin-top:14px;align-items:center">' +
        '<label class="switch"><input type="checkbox" id="autoScr"><i></i>' + t('painel.ecras.automatico') + '</label>' +
        '<span class="hint grow">' + t('painel.ecras.automatico_dica') + '</span>' +
        '<span class="msg" id="scrMsg"></span>' +
      '</div>' +
      '<form class="row" id="vjForm" style="margin-top:14px;align-items:flex-end">' +
        '<label class="field grow"><span>' + t('painel.ecras.frase_voltamos') + '</span><input id="vjLine" maxlength="60" autocomplete="off" placeholder="' + t('painel.ecras.frase_voltamos_ex') + '"></label>' +
        '<button class="btn" type="submit">' + t('painel.ecras.guardar_frase') + '</button><span class="msg" id="vjMsg"></span>' +
      '</form>' +
      '<div class="row" style="margin-top:14px;align-items:center">' +
        '<button class="btn" type="button" data-act="resultado">' + t('painel.ecras.guardar_resultado') + '</button>' +
        '<span class="hint grow">' + t('painel.ecras.guardar_resultado_dica') + '</span>' +
        '<span class="msg" id="resMsg"></span>' +
      '</div>' +
      '<div class="row" style="margin-top:10px;align-items:center">' +
        '<button class="btn" type="button" data-act="miniatura">' + t('painel.ecras.miniatura') + '</button>' +
        '<span class="hint grow">' + t('painel.ecras.miniatura_dica') + '</span>' +
        '<span class="msg" id="minMsg"></span>' +
      '</div></div>' +
      '<div class="card"><h2>' + t('painel.ecras.rodape') + '</h2>' +
        '<div id="ltNow"></div>' +
        '<span class="label">' + t('painel.ecras.jogador_hoje') + '</span>' +
        '<div class="lt-grid" id="ltPlayers"></div>' +
        '<p class="msg" id="ltMsg"></p>' +
        '<form id="ltCom" style="margin-top:16px"><span class="label">' + t('painel.ecras.comentador') + '</span><div class="row">' +
          '<label class="field grow"><span>' + t('painel.nome') + '</span><input id="ltFirst" autocomplete="off"></label>' +
          '<label class="field grow"><span>' + t('painel.apelido') + '</span><input id="ltLast" autocomplete="off"></label>' +
          '<label class="field grow"><span>' + t('painel.ecras.funcao') + '</span><input id="ltLabel" value="' + t('painel.ecras.comentador') + '" autocomplete="off"></label>' +
          '<button class="btn dark" type="submit">' + t('painel.mostrar') + '</button>' +
        '</div></form>' +
      '</div></div>' +
      '<div><div class="card"><h2>' + t('painel.ecras.previsualizacao') + '</h2><div class="preview" id="preview"><iframe id="pvFrame" title="' + t('painel.ecras.previsualizacao_titulo') + '" tabindex="-1"></iframe></div>' +
      '<p class="hint" style="margin-top:8px">' + t('painel.ecras.previsualizacao_dica') + '</p></div></div>' +
      '</div>';
    if (!ecrasBuilt) {
      root.innerHTML = html;
      ecrasBuilt = true;
      $('#pvFrame').src = MOCK ? '/overlay/index.html?painel=1' : '/overlay?painel=1';
      ecrasEvents();
    }
    renderLtPlayers();
    updateCameraButtons();
    updateScreenButtons();
    updateLowerThird();
    var vj = $('#vjLine');
    if (vj && document.activeElement !== vj) vj.value = (S.settings && S.settings.overlay && S.settings.overlay.back_line) || '';
  }

  function nextLabel(n) {
    var d = new Date(n.start), opp = (n.opponent && n.opponent.name) || '';
    if (isNaN(d)) return opp;
    var when = new Intl.DateTimeFormat(t('data.locale'), { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: TZ }).format(d);
    return opp + ' · ' + when.replace(/\./g, '');
  }

  // Miniatura: preview first, then the PNG goes to Transferências.
  function miniatura(btn) {
    var m = $('#minMsg');
    if (!S.state) { m.className = 'msg err'; m.textContent = t('painel.ecras.sem_dados'); return; }
    var st = S.state;
    btn.disabled = true; m.className = 'msg'; m.textContent = '';
    window.Miniatura.render(st).then(function (c) {
      return confirmBox(t('painel.ecras.miniatura'), '<img class="mini-pv" src="' + c.toDataURL('image/png') + '" alt="' + t('painel.ecras.miniatura_alt') + '">' +
        '<p class="hint" style="margin-top:8px">' + esc(window.Miniatura.fileName(st)) + '</p>', { yes: t('painel.descarregar') }).then(function (ok) {
        if (ok) return window.Miniatura.download(c, st);
      });
    }).then(null, function () { m.className = 'msg err'; m.textContent = t('painel.imagem.falhou'); })
      .then(function () { btn.disabled = false; });
  }

  function squadPlayers() {
    var g = S.game; if (!g || !g.group_id) return [];
    var list = S.players[g.group_id] || [];
    return (g.squad || []).map(function (s) {
      var p = list.filter(function (x) { return String(x.id) === String(s.player_id); })[0];
      return p && !p.inactive ? { id: p.id, name: p.display_name, number: s.number || p.number } : null;
    }).filter(Boolean).sort(byNumber);
  }

  function renderLtPlayers() {
    var el = $('#ltPlayers'); if (!el) return;
    var list = squadPlayers();
    if (!list.length) {
      el.innerHTML = '<p class="hint">' + t('painel.ecras.sem_plantel') + '</p>';
      return;
    }
    el.innerHTML = list.map(function (p) {
      return '<button class="lt" data-lt="' + esc(p.id) + '" data-num="' + esc(p.number) + '" aria-pressed="false"><b>' + esc(p.number) + '</b>' + esc(p.name) + '</button>';
    }).join('');
  }

  // What each screen puts on air, drawn small. The classes take the club's colours
  // from the custom properties paintScreens sets on #screens (painel.css has the fallbacks).
  var PV_COURT = '<rect class="pv-chao" width="160" height="90"/><path class="pv-linha" d="M80 0V90M0 22H18V68H0M160 22H142V68H160"/><circle class="pv-linha" cx="80" cy="45" r="12"/>';
  function pvRect(cls, x, y, w, h, rx) {
    return '<rect class="' + cls + '" x="' + x + '" y="' + y + '" width="' + w + '" height="' + h + '"' + (rx ? ' rx="' + rx + '"' : '') + '/>';
  }
  function pvShield(cls, x, y) { return '<path class="' + cls + '" d="M' + x + ' ' + y + 'h18v12c0 7-9 12-9 12s-9-5-9-12z"/>'; }
  var PV = {
    marcador: pvRect('pv-casa', 8, 8, 44, 10) + pvRect('pv-fora', 8, 18, 44, 10) + pvRect('pv-tinta', 52, 8, 18, 20) +
      pvRect('pv-texto', 12, 11.5, 16, 3) + pvRect('pv-texto', 12, 21.5, 16, 3) + pvRect('pv-texto', 40, 11, 8, 4) + pvRect('pv-texto', 40, 21, 8, 4) +
      pvRect('pv-papel', 55, 16.5, 12, 3),
    abertura: pvShield('pv-casa pv-orla', 44, 24) + pvShield('pv-fora pv-orla', 98, 24) + pvRect('pv-papel', 76, 35, 8, 2) + pvRect('pv-papel', 54, 62, 52, 5),
    plantel: [34, 28, 38, 30, 24].map(function (w, i) {
      var y = 10 + i * 14;
      return pvRect('pv-casa', 52, y, 56, 12) + pvRect('pv-texto', 55, y + 4, 6, 4) + pvRect('pv-texto', 66, y + 4.5, w, 3);
    }).join(''),
    desconto: pvRect('pv-tinta', 0, 68, 160, 22) + pvRect('pv-casa', 0, 68, 34, 22) + pvRect('pv-texto', 8, 77, 18, 4) +
      pvRect('pv-papel', 42, 74, 62, 3) + pvRect('pv-papel pv-meio', 42, 80, 40, 3) + pvRect('pv-papel', 132, 76, 20, 6),
    intervalo: pvRect('pv-papel', 38, 26, 84, 38) + pvRect('pv-casa', 38, 26, 42, 28) + pvRect('pv-fora', 80, 26, 42, 28) +
      pvRect('pv-texto', 52, 34, 14, 12) + pvRect('pv-texto', 94, 34, 14, 12) + pvRect('pv-tinta', 66, 57, 28, 3),
    final: pvRect('pv-tinta pv-orla', 38, 26, 84, 38) + pvRect('pv-casa', 42, 30, 36, 22) + pvRect('pv-fora', 82, 30, 36, 22) +
      pvRect('pv-texto', 53, 35, 14, 12) + pvRect('pv-texto', 93, 35, 14, 12) + pvRect('pv-papel', 70, 56, 20, 3),
    apoiantes: pvRect('pv-papel', 0, 62, 160, 28) + pvRect('pv-tinta', 10, 68, 30, 16) + pvRect('pv-oco', 46, 68, 30, 16) +
      pvRect('pv-casa', 82, 68, 30, 16) + pvRect('pv-oco', 118, 68, 30, 16),
    proximo: pvRect('pv-casa', 22, 30, 44, 26, 13) + pvRect('pv-fora', 94, 30, 44, 26, 13) + pvRect('pv-papel', 68, 30, 24, 12) +
      pvRect('pv-tinta pv-orla', 68, 44, 24, 12) + pvRect('pv-texto', 36, 41, 16, 4) + pvRect('pv-texto', 108, 41, 16, 4),
    voltamos: pvRect('pv-papel', 34, 30, 92, 30) + pvRect('pv-tinta', 50, 43, 60, 4)
  };
  function paintScreens(el, game) {
    var tx = (game && game.theme) || {};
    [['--t-casa', (game && game.home && game.home.color) || tx.red], ['--t-fora', game && game.away && game.away.color], ['--t-texto', tx['on-red']]].forEach(function (p) {
      if (/^#[0-9a-f]{3,8}$/i.test(p[1] || '')) el.style.setProperty(p[0], p[1]); else el.style.removeProperty(p[0]);
    });
  }

  function updateScreenButtons() {
    var st = S.state; if (!st || !$('#screens')) return;
    paintScreens($('#screens'), st.game);
    var cur = st.screen && st.screen.current;
    $all('#screens .scr').forEach(function (b) { b.setAttribute('aria-pressed', b.dataset.screen === cur ? 'true' : 'false'); });
    // Próximo jogo only when the program found the next game; else the reason shows on the button.
    var px = $('#screens [data-screen="proximo"]'), next = st.game && st.game.next;
    if (px && !S.screenBusy) {
      px.disabled = !next;
      px.querySelector('small').textContent = next ? nextLabel(next) : (st.game && st.game.next_note) || t('painel.ecras.sem_proximo');
    }
    var auto = $('#autoScr');
    if (auto && !auto.disabled) auto.checked = !!(st.screen && st.screen.auto);
  }

  // A camera's health in words, and the fix for a problem; null when not known yet.
  function camSaude(state) {
    if (state === 'no_image') return { word: t('painel.camaras.sem_imagem'), tip: t('painel.camaras.sem_imagem_dica') };
    if (state === 'frozen') return { word: t('painel.camaras.parada'), tip: t('painel.camaras.parada_dica') };
    if (state === 'ok') return { word: t('painel.camaras.com_imagem'), tip: '' };
    return null;
  }
  // A health line: the words (and more after them), after the fault mark when it is a problem.
  function camSaudeHtml(h, more) {
    return h ? (h.tip ? '<span class="dot off" aria-hidden="true"></span>' : '') + '<span>' + esc(h.word) + (more || '') + '</span>' : '';
  }

  // One button per camera, shown with two or more while OBS answers. Drawn again only
  // when the cameras change, so focus stays put; the live state marks the one on air.
  // Each button carries its camera's health; one camera gets the card only for a problem.
  var camKey = '';
  function updateCameraButtons() {
    var card = $('#camCard'); if (!card) return;
    var o = (S.settings && S.settings.obs) || {};
    var cams = o.cameras && o.cameras.length ? o.cameras.slice(0, MAX_CAMS) : [{ source: o.camera_source || '', scene: '', label: '' }];
    var so = (S.status && S.status.obs) || {};
    var health = {};
    (so.cameras || []).forEach(function (c) { health[c.index] = c.state; });
    var one = cams.length < 2 ? camSaude(health[1]) : null;
    var oneBad = !!(one && one.tip);
    card.hidden = !obsOn() || !so.connected || (cams.length < 2 && !oneBad && !so.skipped);
    if (S.status) card.dataset.cams = cams.length; // drawn with the status in (the tests wait for it)
    if (card.hidden) return;
    var fr = $('#camFrames');
    fr.innerHTML = so.skipped ? '<span class="dot off" aria-hidden="true"></span><span>' +
      esc(t('painel.camaras.saltou', { n: so.skipped.frames, total: so.skipped.total })) + '</span>' : '';
    var cs = $('#camSaude');
    cs.innerHTML = oneBad ? camSaudeHtml(one, '<span class="cam-dica">' + esc(one.tip) + '</span>') : '';
    $('#camInset').hidden = cams.length < 2;
    if (cams.length < 2) { camKey = ''; $('#cams').innerHTML = ''; $('#insets').innerHTML = ''; $('#camMsg').textContent = ''; return; }
    var key = JSON.stringify(cams);
    if (key !== camKey) {
      camKey = key;
      $('#cams').innerHTML = cams.map(function (c, i) {
        var n = i + 1;
        return '<button class="cam' + (c.scene ? '' : ' sem-cena') + '" type="button" data-cam="' + n + '" aria-pressed="false">' +
          '<span class="cam-n">' + n + '</span><span class="cam-nome">' + esc(c.label || t('painel.camaras.camara', { n: n })) + '</span>' +
          '<small class="cam-estado"></small><small class="cam-saude"></small></button>';
      }).join('');
      $('#insets').innerHTML = '<button type="button" data-inset="0" aria-pressed="false">' + t('painel.camaras.inset_desligado') + '</button>' +
        cams.map(function (c, i) {
          var n = i + 1, name = c.label || t('painel.camaras.camara', { n: n });
          return '<button type="button" data-inset="' + n + '" aria-pressed="false" title="' + esc(name) + '" aria-label="' + n + ' · ' + esc(name) + '">' + n + '</button>';
        }).join('');
    }
    var live = (S.state && S.state.obs && S.state.obs.live_camera) || 0;
    $all('#cams .cam').forEach(function (b, i) {
      var on = +b.dataset.cam === live, scene = !!cams[i].scene;
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
      if (!S.camBusy) b.disabled = !scene;
      var sa = b.querySelector('.cam-saude'), h = camSaude(health[i + 1]);
      sa.innerHTML = camSaudeHtml(h);
      sa.title = h ? h.tip : '';
      sa.dataset.state = health[i + 1] || '';
      if (S.camBusy === +b.dataset.cam) return;
      b.querySelector('.cam-estado').textContent = on ? t('painel.camaras.no_ar') : scene ? '' : t('painel.camaras.sem_cena');
    });
    // The inset: off or one camera small in the corner; the camera on air can't be its own inset.
    var pick = (S.state && S.state.obs && S.state.obs.inset_camera) || 0;
    $all('#insets button').forEach(function (b) {
      var n = +b.dataset.inset;
      b.setAttribute('aria-pressed', n === pick ? 'true' : 'false');
      b.disabled = !!S.insetBusy || (n > 0 && n === live);
      if (n > 0 && n === live) b.setAttribute('aria-describedby', 'camInsetDica'); else b.removeAttribute('aria-describedby');
    });
    $('#camInsetDica').textContent = live ? t('painel.camaras.inset_no_ar', { n: live }) : t('painel.camaras.inset_dica');
    var msg = $('#camMsg');
    if (!S.camBusy && msg.className !== 'msg err') msg.textContent = live ? '' : t('painel.camaras.outra_cena');
  }

  // A refused switch or a camera not placed says so under the buttons for a few seconds.
  var camErrTimer = null;
  function cameraError(text) {
    var cm = $('#camMsg');
    cm.className = 'msg err'; cm.textContent = text;
    clearTimeout(camErrTimer);
    camErrTimer = setTimeout(function () { cm.className = 'msg'; cm.textContent = ''; updateCameraButtons(); }, 6000);
  }

  var ltTimer = null;
  function updateLowerThird() {
    var el = $('#ltNow'); if (!el || !S.state) return;
    var lt = S.state.lower_third || {};
    clearInterval(ltTimer);
    $all('#ltPlayers .lt').forEach(function (b) {
      b.setAttribute('aria-pressed', lt.visible && lt.type === 'jogador' && String(lt.number) === b.dataset.num ? 'true' : 'false');
    });
    if (!lt.visible) { el.innerHTML = ''; return; }
    function paint() {
      var left = lt.until ? Math.max(0, Math.ceil((new Date(lt.until).getTime() - Date.now()) / 1000)) : null;
      el.innerHTML = '<div class="onscreen"><b>' + t('painel.ecras.no_ecra_curto') + '</b><span>' + (lt.number ? '#' + esc(lt.number) + ' ' : '') + esc(lt.first_name) + ' ' + esc(lt.last_name) +
        (lt.label ? ' · ' + esc(lt.label) : '') + '</span>' + (left !== null ? '<span class="hint">' + t('painel.segundos', { n: left }) + '</span>' : '') +
        '<span style="flex:1"></span><button class="btn small" data-act="lt-hide">' + t('painel.esconder') + '</button></div>';
    }
    paint();
    if (lt.until) ltTimer = setInterval(paint, 1000);
  }

  function ecrasEvents() {
    var root = $('#ecras');
    root.addEventListener('click', function (e) {
      var go = e.target.closest('[data-goto]');
      if (go) { e.preventDefault(); showTab(go.dataset.goto); return; }
      var cam = e.target.closest('[data-cam]');
      if (cam) {
        var cm = $('#camMsg');
        S.camBusy = +cam.dataset.cam;
        $all('#cams .cam').forEach(function (x) { x.disabled = true; });
        cam.querySelector('.cam-estado').textContent = t('painel.camaras.a_mudar');
        clearTimeout(camErrTimer);
        cm.className = 'msg'; cm.textContent = '';
        api('POST', '/api/obs/camera/live', { index: +cam.dataset.cam }).then(function (r) {
          if (S.state) S.state.obs = Object.assign({}, S.state.obs, { live_camera: r.live_camera });
          if (r.warning) cameraError(r.warning);
        }, function (err) { cameraError(err.message); })
          .then(function () { S.camBusy = false; updateCameraButtons(); });
        return;
      }
      var ins = e.target.closest('[data-inset]');
      if (ins) {
        S.insetBusy = true;
        updateCameraButtons();
        clearTimeout(camErrTimer);
        $('#camMsg').className = 'msg'; $('#camMsg').textContent = '';
        api('POST', '/api/obs/inset', { camera: +ins.dataset.inset }).then(function (r) {
          if (S.state) S.state.obs = Object.assign({}, S.state.obs, { inset_camera: r.camera });
        }, function (err) { cameraError(err.message); })
          .then(function () { S.insetBusy = false; updateCameraButtons(); });
        return;
      }
      var b = e.target.closest('[data-screen]');
      if (b) {
        var msg = $('#scrMsg');
        $all('#screens .scr').forEach(function (x) { x.disabled = true; });
        S.screenBusy = true;
        msg.className = 'msg'; msg.textContent = '';
        api('POST', '/api/screen', { screen: b.dataset.screen, auto: $('#autoScr').checked }).then(function () {
          if (S.state) { S.state.screen = Object.assign({}, S.state.screen, { current: b.dataset.screen }); updateScreenButtons(); }
        }, function (err) { msg.className = 'msg err'; msg.textContent = err.message; })
          .then(function () { $all('#screens .scr').forEach(function (x) { x.disabled = false; }); S.screenBusy = false; updateScreenButtons(); });
        return;
      }
      var res = e.target.closest('[data-act="resultado"]');
      if (res) {
        var rm = $('#resMsg');
        if (!S.state) { rm.className = 'msg err'; rm.textContent = t('painel.ecras.sem_dados'); return; }
        res.disabled = true; rm.className = 'msg'; rm.textContent = '';
        window.Resultado.save(S.state).then(null, function () { rm.className = 'msg err'; rm.textContent = t('painel.imagem.falhou'); })
          .then(function () { res.disabled = false; });
        return;
      }
      var mini = e.target.closest('[data-act="miniatura"]');
      if (mini) { miniatura(mini); return; }
      var lt = e.target.closest('[data-lt]');
      if (lt) { ltCall(lt, { player_id: lt.dataset.lt }); return; }
      var h = e.target.closest('[data-act="lt-hide"]');
      if (h) { h.disabled = true; api('DELETE', '/api/lower-third').catch(function (err) { $('#ltMsg').className = 'msg err'; $('#ltMsg').textContent = err.message; h.disabled = false; }); }
    });
    root.addEventListener('change', function (e) {
      if (e.target.id !== 'autoScr') return;
      var tx = e.target, cur = (S.state && S.state.screen && S.state.screen.current) || 'marcador';
      tx.disabled = true;
      api('POST', '/api/screen', { screen: cur, auto: tx.checked }).then(null, function (err) {
        tx.checked = !tx.checked; $('#scrMsg').className = 'msg err'; $('#scrMsg').textContent = err.message;
      }).then(function () { tx.disabled = false; });
    });
    $('#ltCom').addEventListener('submit', function (e) {
      e.preventDefault();
      var first = $('#ltFirst').value.trim(), last = $('#ltLast').value.trim();
      if (!first && !last) { $('#ltMsg').className = 'msg err'; $('#ltMsg').textContent = t('painel.ecras.escreva_comentador'); return; }
      ltCall(e.target.querySelector('button'), { type: 'comentador', first_name: first, last_name: last, label: $('#ltLabel').value.trim() });
    });
    $('#vjForm').addEventListener('submit', function (e) {
      e.preventDefault();
      if (!S.settings) return;
      var s = clone(S.settings);
      s.overlay = Object.assign({}, s.overlay, { back_line: $('#vjLine').value.trim() });
      busy(e.target.querySelector('button'), function () {
        return api('PUT', '/api/settings', s).then(function (r) { S.settings = r || s; $('#vjLine').value = S.settings.overlay.back_line || ''; });
      }, t('painel.guardada'));
    });
  }

  function ltCall(btn, body) {
    var msg = $('#ltMsg');
    btn.disabled = true; msg.textContent = '';
    api('POST', '/api/lower-third', body).then(null, function (err) { msg.className = 'msg err'; msg.textContent = err.message; })
      .then(function () { btn.disabled = false; });
  }

  function fitPreview() {
    var box = $('#preview'), fr = $('#pvFrame');
    if (!box || !fr) return;
    fr.style.transform = 'scale(' + (box.clientWidth / 1920) + ')';
  }

  function renderChips() {
    var el = $('#chips'); if (!el) return;
    var st = S.state || {}, box = st.box || (S.status && S.status.box) || {}, s = S.status || {};
    var html = '';
    if (st.demo) html += '<span class="chip"><span class="dot wait"></span>' + t('painel.chip.demo') + '</span>';
    var bt = (box.scan && box.scan.bluetooth) || 'ok';
    if (st.input === 'serial') html += '<a class="chip link" href="#caixa" data-goto="caixa">' + (box.connected
      ? '<span class="dot on"></span>' + t('painel.chip.cabo_ligado') + (box.last_frame_at ? ' · ' + esc(ago(box.last_frame_at)) : '')
      : '<span class="dot wait"></span>' + t('painel.chip.cabo_espera')) + '</a>';
    else if (st.input === 'manual') html += '<span class="chip">' + (box.connected
      ? '<span class="dot on"></span>' + t('painel.chip.manual_ligada')
      : '<span class="dot wait"></span>' + t('painel.chip.manual_espera')) + '</span>';
    else if (boxSilent()) html += '<a class="chip link" href="#caixa" data-goto="caixa"><span class="dot wait"></span>' + t('painel.chip.caixa_muda') + '</a>';
    else html += '<a class="chip link" href="#caixa" data-goto="caixa">' + (box.connected
      ? '<span class="dot on"></span>' + t('painel.chip.caixa_ligada') + (box.last_frame_at ? ' · ' + esc(ago(box.last_frame_at)) : '')
      : bt !== 'ok'
        ? '<span class="dot off"></span>' + t('painel.chip.caixa_bt_desligado')
        : '<span class="dot wait"></span>' + t('painel.chip.caixa_a_procura') + (box.last_frame_at ? ' · ' + t('painel.chip.ultimo_sinal', { quando: esc(ago(box.last_frame_at)) }) : '')) + '</a>';
    if (obsOn()) {
      var obs = s.obs || {}, h = obs.health || {};
      var oc = !obs.connected ? ['off', t('painel.chip.sem_ligacao'), obs.error || ''] : !h.checked ? ['wait', t('painel.chip.a_verificar'), ''] :
        h.ready ? ['on', t('painel.chip.pronto'), ''] : ['wait', t('painel.chip.reparacao'), (h.problems || []).join(' ')];
      html += '<a class="chip link" href="#definicoes" data-goto="definicoes" title="' + esc(oc[2]) + '"><span class="dot ' + oc[0] + '"></span><b>OBS</b> ' + oc[1] + '</a>';
    }
    var yt = s.youtube;
    if (yt && yt.connected) {
      html += '<a class="chip link" href="#definicoes" data-goto="definicoes"><span class="dot ' + (yt.expired ? 'off' : 'on') + '"></span><b>YouTube</b> ' +
        (yt.expired ? t('painel.chip.expirou') : t('painel.chip.ligado')) + '</a>';
    }
    if (s.fpb) {
      html += '<span class="chip"><span class="dot ' + (s.fpb.reachable ? 'on' : 'wait') + '"></span><b>FPB</b> ' +
        (s.fpb.reachable ? t('painel.chip.disponivel') : t('painel.chip.sem_internet') + (s.fpb.cached_at ? ' · ' + t('painel.chip.dados_de', { data: esc(new Date(s.fpb.cached_at).toLocaleDateString(t('data.locale'))) }) : '')) + '</span>';
    }
    el.innerHTML = html;
  }

  /* ================= OBS E TRANSMISSÃO ================= */
  function obsOn() { return !!(S.settings && S.settings.obs && S.settings.obs.enabled); }
  function hms(ms) {
    var tx = Math.max(0, Math.floor(ms / 1000));
    return Math.floor(tx / 3600) + ':' + pad(Math.floor(tx % 3600 / 60)) + ':' + pad(tx % 60);
  }
  function airMs() { var st = S.stream; return st && st.active ? st.duration_ms + (Date.now() - S.streamAt) : 0; }
  function loadStream() {
    if (!obsOn()) { setStream(null); return Promise.resolve(); }
    return api('GET', '/api/obs/stream').then(setStream, function () {});
  }
  function setStream(r) {
    S.stream = (r && r.stream) || null; S.streamAt = Date.now();
    S.ytStream = (r && r.youtube) || null;
    S.dropped = !!(r && r.dropped);
    S.lost = !!(r && r.lost);
    renderStream(); renderYtCard(); renderUpdateOffer(); renderShortcutAsk();
  }
  function obsHealth() { var o = (S.status && S.status.obs) || {}; return o.connected ? (o.health || {}) : {}; }

  // The box is connected and sends nothing. Only the console by Bluetooth
  // goes by it, and demo mode plays without the box.
  function boxSilent() {
    var s = S.state || {}, box = s.box || {};
    return !s.demo && (s.input || 'console') === 'console' && !!(box.connected && box.scan && box.scan.silent);
  }
  // Reparar starts OBS only from the game computer, and only an OBS on it.
  function canRepair() {
    var host = (S.settings && S.settings.obs && S.settings.obs.host) || '';
    return !(S.setup && S.setup.pc === false) && /^($|localhost$|127\.|\[?::1\]?$)/.test(host);
  }
  function droppedHint() {
    return t('painel.stream.parou_dica') + (S.ytStream && S.ytStream.connected ? ' ' + t('painel.stream.parou_link') : '');
  }
  // What is broken for whoever is watching, shown on every tab. A box that is
  // not connected only counts once on air; before that the stream bar lists it.
  function warnings() {
    var s = S.state || {}, st = S.stream, live = !!(st && st.active), out = [];
    var add = function (k, title, hint, tab) { out.push({ k: k, title: title, hint: hint, tab: tab }); };
    if (obsOn() && !live && (S.dropped || S.lost)) add('stopped', S.dropped ? t('painel.stream.parou') : t('painel.aviso.obs_perdido'),
      st ? droppedHint() : canRepair() ? t('painel.aviso.obs_reparar') : t('painel.aviso.obs_no_pc'),
      st || canRepair() ? 'ecras' : '');
    if (obsOn() && live && st.reconnecting) add('reconnecting', t('painel.aviso.a_religar'), t('painel.stream.sem_rede_dica'), 'ecras');
    if (s.demo) add('demo', t('painel.aviso.demo'), t('painel.aviso.demo_dica'), 'definicoes');
    else if (boxSilent()) add('box', t('painel.aviso.caixa_muda'), t('painel.aviso.caixa_muda_dica'), 'caixa');
    else if (live && s.box && !s.box.connected) {
      if (s.input === 'manual') add('box', t('painel.stream.falta_marcador'), t('painel.aviso.marcador_dica'), 'caixa');
      else if (s.input === 'serial') add('box', t('painel.stream.falta_cabo'), t('painel.aviso.cabo_dica'), 'caixa');
      else add('box', t('painel.stream.falta_caixa'), t('painel.aviso.caixa_dica'), 'caixa');
    }
    var obs = (S.status && S.status.obs) || {}, cams = (S.settings && S.settings.obs && S.settings.obs.cameras) || [];
    if (obsOn() && obs.connected) (obs.cameras || []).forEach(function (c) {
      if (c.state !== 'no_image' && c.state !== 'frozen') return;
      var name = (cams[c.index - 1] || {}).label || t('painel.camaras.camara', { n: c.index }), frozen = c.state === 'frozen';
      add('cam' + c.index, frozen ? t('painel.aviso.camara_parada', { camara: name }) : t('painel.aviso.camara_sem', { camara: name }),
        frozen ? t('painel.camaras.parada_dica') : t('painel.camaras.sem_imagem_dica'), 'ecras');
      out[out.length - 1].camera = name;
      out[out.length - 1].many = function (names) {
        return frozen ? t('painel.aviso.camaras_parada', { camaras: names }) : t('painel.aviso.camaras_sem', { camaras: names });
      };
    });
    return out;
  }
  var WARN_ORDER = ['stopped', 'reconnecting', 'demo', 'box', 'cam1', 'cam2', 'cam3', 'cam4'];
  // A warning that clears stays this long, so one that comes and goes doesn't flash.
  var WARN_HOLD = 3000, held = {}, warnTimer = null;
  function renderWarnings(now) {
    var el = $('#warnings'); if (!el) return;
    var at = Date.now(), cur = {};
    now.forEach(function (w) { cur[w.k] = true; held[w.k] = { w: w, since: (held[w.k] || {}).since || at }; });
    // These two are not glitches: the game is back on air, or demo replaced the box.
    if (S.stream && S.stream.active) delete held.stopped;
    if ((S.state || {}).demo) delete held.box;
    var wait = 0;
    var all = WARN_ORDER.filter(function (k) {
      var h = held[k];
      if (!h || cur[k]) return !!h;
      h.gone = h.gone || at;
      var left = h.gone + WARN_HOLD - at;
      if (left <= 0) { delete held[k]; return false; }
      wait = wait ? Math.min(wait, left) : left;
      return true;
    });
    clearTimeout(warnTimer);
    if (wait) warnTimer = setTimeout(renderStream, wait);
    var link = { caixa: t('painel.ajuda.problemas.abrir_caixa'), definicoes: t('painel.ajuda.problemas.abrir_definicoes'), ecras: t('painel.aviso.abrir_ecras') };
    // Cameras with the same thing to do share one entry, so four dead ones stay short.
    var entries = [];
    all.forEach(function (k) {
      var w = held[k].w;
      var g = entries.filter(function (x) { return x.w.hint === w.hint && x.w.tab === w.tab; })[0];
      if (g) { g.cameras.push(w.camera); g.since = Math.max(g.since, held[k].since); }
      else entries.push({ k: k, w: w, cameras: [w.camera], since: held[k].since });
    });
    entries.forEach(function (g) { g.title = g.cameras.length > 1 ? g.w.many(g.cameras.join(', ')) : g.w.title; });
    // On Ecrãs the stream bar already says it.
    var groups = entries.filter(function (g) { return !(S.tab === 'ecras' && obsOn() && (g.k === 'stopped' || g.k === 'reconnecting')); });
    var html = groups.length ? '<ul>' + groups.map(function (g) {
      var w = g.w;
      return '<li><span class="dot off" aria-hidden="true"></span><div><b>' + esc(g.title) + '</b><span>' + esc(w.hint) + '</span></div>' +
        (w.tab && w.tab !== S.tab ? '<a href="#' + w.tab + '" data-goto="' + w.tab + '">' + esc(link[w.tab]) + '</a>' : '') + '</li>';
    }).join('') + '</ul>' : '';
    el.hidden = !html;
    // Counted before Ecrãs filters, so the questions stay away there too.
    $('main').classList.toggle('warned', entries.length > 0);
    // Redrawn only on a change: a screen reader reads an alert again each time.
    if (el.dataset.h !== html) { el.dataset.h = html; el.innerHTML = html; }
    // Once scrolled past, the newest warning and how many more stay at the top.
    var newest = entries.slice().sort(function (a, b) { return b.since - a.since; })[0];
    var bar = newest ? '<span class="dot off" aria-hidden="true"></span><b>' + esc(newest.title) + '</b>' +
      (entries.length > 1 ? '<span>+' + (entries.length - 1) + '</span>' : '') : '';
    var sb = $('#warnBar');
    if (sb.dataset.h !== bar) { sb.dataset.h = bar; sb.innerHTML = bar; }
  }
  // The full list is in the page's flow; this bar stands in for it once it is out of view.
  function stickWarnings() {
    var bar = $('#warnBar'), src = $('#warnings');
    if (src.hidden) src = $('#streamBar');
    // Under the header, and under the tabs where they run across the top.
    var top = $(window.matchMedia('(max-width: 900px)').matches ? '.nav' : '.top').getBoundingClientRect().bottom;
    bar.style.top = top + 'px';
    bar.hidden = !bar.innerHTML || src.getBoundingClientRect().bottom > top;
  }

  // The stream bar at the top of Ecrãs, and "No ar" in the top bar.
  function renderStream() {
    var st = S.stream, live = !!(st && st.active), air = $('#liveAir');
    var warns = warnings(), dropped = !live && !!S.dropped;
    var lost = !live && !dropped && !!S.lost;
    renderWarnings(warns);
    renderSetupAsk();
    air.hidden = !live && !((dropped || lost) && obsOn());
    // Ringed for anything but a stream that is getting through.
    air.classList.toggle('stopped', dropped || lost || !!(live && st.reconnecting));
    tickStream();
    var el = $('#streamBar'); if (el) { el.hidden = !obsOn(); renderStreamBar(el, st, live, warns, dropped, lost); }
    stickWarnings();
  }
  function renderStreamBar(el, st, live, warns, dropped, lost) {
    if (el.hidden || el.dataset.busy) return;
    var h = obsHealth(), problem = h.checked && !h.ready && h.problems && h.problems[0];
    var yt = S.ytStream || {}, ytLive = live && yt.live, expired = yt.connected && yt.expired;
    var test = !!(ytLive && ytLive.test), canTest = yt.connected && !expired;
    var missing = live || !st ? [] : readiness(h, problem, expired);
    var warned = warns.some(function (w) { return w.k !== 'stopped' && w.k !== 'reconnecting'; });
    var key = [live, st && st.reconnecting, !!st, dropped, lost, canRepair(), yt.connected, warned, problem, ytLive && ytLive.link, expired, test, canTest,
      missing.map(function (m) { return m[1]; }).join(';')].join('|');
    if (el.dataset.key === key) return;
    el.dataset.key = key;
    var dot, title, sub, btn;
    if (live) {
      dot = 'live'; title = st.reconnecting ? t('painel.stream.a_religar') : test ? t('painel.stream.teste_no_ar') : t('painel.stream.no_ar');
      sub = st.reconnecting ? t('painel.stream.sem_rede_dica') : test ? t('painel.stream.teste_dica') :
        t('painel.stream.no_ar_dica');
      btn = '<button class="btn dark" type="button" data-act="stream-stop">' + (test ? t('painel.stream.terminar_teste') : t('painel.stream.terminar')) + '</button>';
    } else if (!st) {
      dot = 'off'; title = dropped ? t('painel.stream.parou') : t('painel.stream.sem_obs');
      sub = (lost ? t('painel.stream.pode_parar') + ' ' : '') + (canRepair() ? t('painel.stream.sem_obs_dica') : t('painel.aviso.obs_no_pc'));
      btn = '<button class="btn primary" type="button" disabled>' + t('painel.stream.iniciar') + '</button>';
    } else {
      var held_back = missing.length || warned;
      dot = dropped ? 'off' : held_back ? '' : 'ready';
      title = dropped ? t('painel.stream.parou') : held_back ? t('painel.stream.fora_do_ar') : t('painel.stream.pronto');
      sub = dropped ? droppedHint() : missing.length ? t('painel.stream.antes') : warned ? t('painel.stream.veja_avisos') :
        yt.connected ? t('painel.stream.pronto_yt') :
        t('painel.stream.pronto_dica');
      btn = (canTest ? '<button class="btn" type="button" data-act="stream-test">' + t('painel.stream.teste') + '</button>' : '') +
        '<button class="btn' + (warned && !dropped ? '' : ' primary') + '" type="button" data-act="stream-start">' + t('painel.stream.iniciar') + '</button>';
    }
    el.innerHTML = '<span class="dot big ' + dot + '"></span>' +
      '<div class="grow"><h2>' + esc(title) + (live ? ' <span class="air-time" id="airTime"></span>' : '') + '</h2>' +
      '<p class="hint">' + esc(sub) + '</p>' +
      (missing.length ? '<ul class="ready">' + missing.map(function (m) {
        return '<li><span class="dot ' + m[0] + '"></span>' + (m[2] ? '<a href="#' + m[2] + '" data-goto="' + m[2] + '">' + esc(m[1]) + '</a>' : esc(m[1])) + '</li>';
      }).join('') + '</ul>' : '') +
      (ytLive ? '<div class="yt-link"><span>' + t('painel.stream.no_youtube') + '</span><a href="' + esc(ytLive.link) + '" target="_blank" rel="noopener">' + esc(ytLive.link.replace(/^https:\/\//, '')) + '</a>' +
        '<button class="btn small" type="button" data-act="yt-copy" data-url="' + esc(ytLive.link) + '">' + t('painel.copiar') + '</button><span class="msg" role="status"></span></div>' : '') +
      '</div>' +
      '<div class="row">' + (problem || (!st && canRepair()) ? '<button class="btn" type="button" data-act="obs-repair">' + t('painel.stream.reparar') + '</button>' : '') + btn + '</div>' +
      '<p class="msg" id="streamMsg" role="status"></p>';
    tickStream();
  }
  // What is missing before a start, as [dot, text, tab to fix it]. The
  // buttons stay on: the start is the volunteer's call.
  function readiness(h, problem, expired) {
    var s = S.state || {}, box = s.box || (S.status && S.status.box) || {}, g = S.game || {}, out = [];
    if (!box.connected && !s.demo) out.push(s.input === 'manual' ? ['off', t('painel.stream.falta_marcador'), ''] : s.input === 'serial' ? ['off', t('painel.stream.falta_cabo'), 'caixa'] : ['off', t('painel.stream.falta_caixa'), 'caixa']);
    if (!g.group_id || !(g.away && g.away.name)) out.push(['wait', t('painel.stream.falta_jogo'), 'jogo']);
    if (problem) out.push(['off', t('painel.stream.falta_obs', { problema: problem }), '']);
    else if (!h.checked) out.push(['wait', t('painel.stream.a_verificar_obs'), '']);
    if (expired) out.push(['off', t('painel.stream.yt_expirou'), 'definicoes']);
    return out;
  }
  function tickStream() {
    var tx = hms(airMs()), air = $('#liveAir'), at = $('#airTime');
    var yl = S.ytStream && S.ytStream.live;
    if (!air.hidden) air.textContent = S.stream && S.stream.active && S.stream.reconnecting ? t('painel.stream.a_religar') : air.classList.contains('stopped') ? (S.dropped ? t('painel.stream.topo_parou') : t('painel.stream.topo_sem_obs')) : yl && yl.test ? t('painel.stream.topo_teste', { tempo: tx }) : t('painel.stream.topo_no_ar', { tempo: tx });
    if (at) at.textContent = tx;
  }
  function streamCall(btn, path, body) {
    var el = $('#streamBar'), msg = $('#streamMsg');
    el.dataset.busy = '1'; btn.disabled = true;
    msg.className = 'msg'; msg.textContent = path.slice(-5) === 'start' ? t('painel.stream.a_ligar_yt') : t('painel.stream.a_terminar');
    return api('POST', path, body || {}).then(function (r) {
      delete el.dataset.busy; el.dataset.key = ''; setStream(r);
      var live = r && r.youtube && r.youtube.live;
      if (live && !live.test && !live.thumbnail_set) sendThumbnail(live.broadcast_id);
    }, function (err) {
      delete el.dataset.busy; btn.disabled = false;
      msg.className = 'msg err'; msg.textContent = err.message;
    });
  }
  function streamEvents() {
    $('#streamBar').addEventListener('click', function (e) {
      var b = e.target.closest('[data-act]'); if (!b) return;
      if (b.dataset.act === 'stream-start') streamCall(b, '/api/obs/stream/start');
      if (b.dataset.act === 'stream-test') streamCall(b, '/api/obs/stream/start', { test: true });
      if (b.dataset.act === 'stream-stop') {
        var yl = S.ytStream && S.ytStream.live;
        (yl && yl.test ? Promise.resolve(true) :
          confirmBox(t('painel.stream.terminar_pergunta'), '<p>' + t('painel.stream.terminar_texto') + '</p>', { yes: t('painel.terminar'), danger: true })).then(function (yes) {
          // The bar may have been drawn again while the question was open.
          var now = $('#streamBar [data-act="stream-stop"]');
          if (yes && now) streamCall(now, '/api/obs/stream/stop');
        });
      }
      if (b.dataset.act === 'obs-repair') repairOBS();
      if (b.dataset.act === 'yt-copy') busy(b, function () { return copyText(b.dataset.url); }, t('painel.copiado'));
    });
    $('#ytCard').addEventListener('click', function (e) {
      var b = e.target.closest('[data-act]'); if (!b) return;
      if (b.dataset.act === 'yt-copy') busy(b, function () { return copyText(b.dataset.url); }, t('painel.copiado'));
      if (b.dataset.act === 'yt-unlist') {
        busy(b, function () {
          return api('POST', '/api/youtube/unlist', { broadcast_id: b.dataset.id }).then(loadStream);
        }, t('painel.feito'));
      }
    });
  }

  // The thumbnail is the Miniatura YouTube image, drawn here and sent to the
  // program, which hands it to YouTube. The stream goes on if YouTube says no.
  function sendThumbnail(id) {
    if (!S.state || !window.Miniatura) return;
    var msg = $('#streamMsg');
    window.Miniatura.render(S.state).then(function (c) {
      return new Promise(function (resolve, reject) { c.toBlob(function (b) { b ? resolve(b) : reject(new Error(t('painel.imagem.vazia'))); }, 'image/png'); });
    }).then(function (blob) {
      var fd = new FormData();
      fd.append('broadcast_id', id);
      fd.append('file', blob, 'miniatura.png');
      return api('POST', '/api/youtube/thumbnail', fd);
    }).then(function () {
      if (msg) { msg.className = 'msg ok'; msg.textContent = t('painel.stream.miniatura_enviada'); }
    }, function (err) {
      if (msg) { msg.className = 'msg err'; msg.textContent = t('painel.stream.miniatura_falhou', { erro: err.message }); }
    });
  }

  // After Terminar: the video turns unlisted, then the link to share.
  function renderYtCard() {
    var el = $('#ytCard'); if (!el) return;
    var yt = S.ytStream || {}, e = yt.ended;
    var live = S.stream && S.stream.active;
    el.hidden = !e || live;
    if (el.hidden) { el.dataset.key = ''; return; }
    var key = [e.broadcast_id, e.privacy, e.privacy_error, yt.waiting].join('|');
    if (el.dataset.key === key) return;
    el.dataset.key = key;
    var share = (e.result || e.title) + (e.escalao ? ' · ' + e.escalao : '') + '\n' + e.link;
    var html;
    if (e.test) {
      html = t('painel.yt.teste_terminado', { link: '<a href="' + esc(e.link) + '" target="_blank" rel="noopener">' + esc(e.link) + '</a>' });
    } else if (e.privacy === 'unlisted') {
      html = t('painel.yt.nao_listado', { link: '<a href="' + esc(e.link) + '" target="_blank" rel="noopener">' + esc(e.link) + '</a>' }) +
        '<div class="row"><button class="btn dark" type="button" data-act="yt-copy" data-url="' + esc(e.link) + '">' + t('painel.copiar') + '</button>' +
        '<a class="btn" href="https://wa.me/?text=' + encodeURIComponent(share) + '" target="_blank" rel="noopener">' + t('painel.yt.whatsapp') + '</a><span class="msg" role="status"></span></div>';
    } else if (e.privacy_error) {
      html = '<h2>' + t('painel.yt.ainda_publico') + '</h2><p class="alert">' + esc(e.privacy_error) + '</p>' +
        '<div class="row" style="margin-top:12px"><button class="btn primary" type="button" data-act="yt-unlist" data-id="' + esc(e.broadcast_id) + '">' + t('painel.tentar_outra_vez') + '</button>' +
        '<button class="btn" type="button" data-act="yt-copy" data-url="' + esc(e.link) + '">' + t('painel.yt.copiar_link') + '</button><span class="msg" role="status"></span></div>';
    } else {
      html = '<h2>' + t('painel.yt.a_terminar') + '</h2><p class="hint">' + t('painel.yt.a_terminar_dica') + '</p>';
    }
    el.innerHTML = html;
  }

  // "Reparar" runs Configurar OBS again where its checklist shows.
  function repairOBS() {
    showTab('definicoes');
    var b = $('[data-act="obs-setup"]');
    if (b) { b.scrollIntoView({ block: 'center' }); runSetup(b, ''); }
  }

  var STEP_TAG = { ok: t('painel.obs.passo.ok'), created: t('painel.obs.passo.criado'), fixed: t('painel.obs.passo.corrigido'), failed: t('painel.obs.passo.falhou'),
    choose: t('painel.obs.passo.escolha'), later: t('painel.obs.passo.depois') };
  function setupHtml(r) {
    if (!r) return '';
    var html = '<ul class="checklist">' + (r.steps || []).map(function (st) {
      return '<li class="ck ck-' + esc(st.result) + '"><span class="ck-tag">' + esc(STEP_TAG[st.result] || st.result) + '</span>' +
        '<div><b>' + esc(st.label) + '</b><span class="hint">' + esc(st.detail) + '</span></div></li>';
    }).join('') + '</ul>';
    if (r.choices && r.choices.length) {
      html += '<fieldset class="picks"><legend>' + t('painel.obs.que_camara') + '</legend>' + r.choices.map(function (c, i) {
        var label = c.type === 'source' ? t('painel.obs.usar_fonte', { fonte: c.label }) : c.type === 'device' ? t('painel.obs.juntar', { camara: c.label }) : c.label;
        return '<label class="pick"><input type="radio" name="obsPick" value="' + esc(c.value) + '"' + (i === 0 ? ' checked' : '') + '>' + esc(label) + '</label>';
      }).join('') + '</fieldset>' +
        '<div class="row"><button class="btn primary" type="button" data-act="obs-pick">' + t('painel.obs.usar_camara') + '</button></div>';
    }
    html += r.ok ? '<p class="msg ok">' + t('painel.obs.pronto') + '</p>' : r.choices && r.choices.length ? '' : '<p class="msg err">' + t('painel.obs.falta_resolver') + '</p>';
    return html;
  }
  // After a setup: the settings again, and each phone's code and link fetched anew.
  function afterSetup() {
    S.qrVer++; S.camLinks = {};
    return api('GET', '/api/settings').then(function (set) { S.settings = set; });
  }
  // Saves the form first, then sets OBS up; cams is the camera list from Câmaras. A list the server did
  // not save stays as typed; a saved one is drawn again from the settings, so a retry sends what the server has.
  function runSetup(btn, camera, cams) {
    var act = btn.dataset.act, saved = false;
    // A redraw replaces the button and its message: find them again on each write.
    var say = function (cls, text) { var b = $('[data-act="' + act + '"]'), m = b && b.parentElement.querySelector('.msg'); if (m) { m.className = cls; m.textContent = text; } };
    btn.disabled = true; say('msg', t('painel.obs.a_configurar'));
    var s = readSettingsForm(), body = { camera: camera || '', old: (S.settings.obs && S.settings.obs.camera_source) || '' };
    if (cams) body.cameras = cams;
    return api('PUT', '/api/settings', s).then(function (r) {
      S.settings = r || s;
      return api('POST', '/api/obs/setup', body);
    }).then(function (r) {
      S.obsSetup = r; saved = !!r.saved;
      return afterSetup();
    }).then(function () {
      S.obsCams = null; S.camRowsKeep = !!cams && !saved;
      renderDefinicoes(); loadStatus(); loadStream();
      if (act !== 'cam-save') say('msg', '');
      else if (S.obsSetup.ok) say('msg ok', t('painel.obs.pronto'));
      else say('msg err', saved ? t('painel.obs.falta_resolver') : t('painel.camaras.nao_guardada'));
    }, function (err) {
      var out = $('#obsResult');
      if (out) out.innerHTML = '';
      if (!(cams && err.data && err.data.saved)) { say('msg err', err.message); return; }
      return afterSetup().then(null, function () {}).then(function () {
        if ($('#dCams')) { S.camRows = savedRows(); drawCams(); }
        say('msg err', err.message);
      });
    }).then(function () { var b = $('[data-act="' + act + '"]'); if (b) b.disabled = false; });
  }

  /* ================= 7. CAIXA ================= */
  var devTimer = null, caixaBuilt = false;
  function loadDevices() {
    return api('GET', '/api/ble/devices').then(function (list) {
      S.devices = list || []; S.devicesErr = '';
    }, function (err) { S.devicesErr = err.message; }).then(renderDevices);
  }

  function renderCaixa() {
    if (!caixaBuilt) {
      $('#caixa').innerHTML =
        '<div class="card" id="cxInput"></div>' +
        '<div class="card" id="cxStatus"></div>' +
        '<div class="card" id="cxCapture"></div>' +
        '<div id="cxBanner"></div>' +
        '<p class="warn">' + t('painel.caixa.feche_app') + '</p>' +
        '<div class="card"><h2>' + t('painel.caixa.dispositivos') + ' <span class="count" id="cxCount"></span></h2>' +
        '<p class="hint">' + t('painel.caixa.dispositivos_dica') + '</p>' +
        '<ul class="devs" id="cxList"></ul></div>';
      caixaBuilt = true;
      $('#cxCapture').addEventListener('change', function (e) {
        if (e.target.id !== 'cxCap') return;
        var msg = $('#cxCapMsg'), on = e.target.checked;
        msg.className = 'msg'; msg.textContent = '';
        api('POST', '/api/ble/capture', { on: on }).then(function (got) { S.capture = got; }, function (err) {
          msg.className = 'msg err'; msg.textContent = err.message;
        }).then(renderCapture);
      });
      $('#cxCapture').addEventListener('click', function (e) {
        var b = e.target.closest('[data-act]'); if (!b) return;
        if (b.dataset.act === 'cx-cap-folder') busy(b, function () { return api('POST', '/api/system/capture-folder'); }, t('painel.captura.abri_pasta'));
        else if (b.dataset.act === 'cx-cap-help') showHelp('ajuda-feedback');
      });
      $('#cxInput').addEventListener('change', function (e) {
        if (!S.settings) return;
        var change;
        if (e.target.name === 'cxIn') change = { input: e.target.value };
        else if (e.target.id === 'cxProto' || e.target.id === 'cxPort') change = { serial: { protocol: $('#cxProto').value, port: $('#cxPort').value } };
        else return;
        var s = Object.assign({}, S.settings, change), msg = $('#cxInMsg');
        msg.className = 'msg'; msg.textContent = '';
        api('PUT', '/api/settings', s).then(function (got) {
          var wasSerial = S.settings.input === 'serial';
          S.settings = got; msg.className = 'msg ok'; msg.textContent = t('painel.marcar.guardado');
          if (got.input === 'serial') loadSerial(!wasSerial);
          else if (wasSerial) renderCaixaInput();
        }, function (err) { msg.className = 'msg err'; msg.textContent = err.message; renderCaixaInput(); });
      });
      $('#cxInput').addEventListener('click', function (e) {
        var on = e.target.closest('[data-act="phone-on"]');
        if (on) { phoneOn(on); return; }
        var b = e.target.closest('[data-act="cx-serial-find"]'); if (!b) return;
        busy(b, function () { return loadSerial(true); }, t('painel.cabo.procurado'));
      });
    }
    renderCaixaInput();
    renderCaixaStatus();
    renderDevices();
    loadCapture();
    if (S.settings && S.settings.input === 'serial') loadSerial(true).catch(function () {});
  }

  // Where the score comes from: the console's Stream Box, or a phone on /marcar (with its QR code).
  function renderCaixaInput() {
    var el = $('#cxInput'); if (!el || !S.settings) return;
    var s = S.settings, input = s.input === 'manual' || s.input === 'serial' ? s.input : 'console';
    var opt = function (v, label, hint) {
      return '<label' + (v === 'serial' && input === 'serial' ? ' class="open"' : '') + '><input type="radio" name="cxIn" value="' + v + '"' + (input === v ? ' checked' : '') + '><span><b>' + label + '</b><small>' + hint + '</small></span></label>';
    };
    var html = '<h2>' + t('painel.marcar.titulo') + '</h2>' +
      '<div class="cx-in">' +
        opt('console', t('painel.marcar.consola'), t('painel.marcar.consola_dica')) +
        opt('serial', t('painel.marcar.cabo'), t('painel.marcar.cabo_dica')) +
        (input === 'serial' ? serialHtml() : '') +
        opt('manual', t('painel.marcar.telemovel'), t('painel.marcar.telemovel_dica')) +
      '</div><span class="msg" id="cxInMsg" role="status"></span>';
    if (input === 'manual') html += '<div id="cxPhone">' + phoneHtmlScore() + '</div>';
    el.innerHTML = html;
    drawPhoneNet();
    renderSerialState();
  }

  // The restart, one thing to do per line.
  function restartSteps() {
    return '<span style="display:block;font-weight:700">' + t('painel.reinicio.falta') + '</span><ol class="steps">' +
      '<li>' + t('painel.reinicio.icone') + '</li><li>' + t('painel.reinicio.sair') + '</li><li>' + t('painel.reinicio.abrir') + '</li></ol>';
  }
  // What a phone at the table needs next: access turned on, a restart, then the address.
  function phoneHtmlScore() {
    var s = S.settings, st = S.status;
    var pin = s.pin ? '<p style="margin-top:8px">' + t('painel.marcar.pin', { pin: '<b>' + esc(s.pin) + '</b>' }) + '</p>' : '';
    if (!s.phone_access) {
      var hint = '<p class="hint" style="margin-top:12px">' + t('painel.marcar.sem_telemovel') + '</p>';
      return S.setup && S.setup.pc === false ? hint : hint +
          '<div class="row" style="margin-top:8px;align-items:center"><button class="btn" type="button" data-act="phone-on">' + t('painel.marcar.ligar_telemovel') + '</button><span class="msg" role="status"></span></div>';
    }
    if (!st) return '<p class="hint">' + t('painel.a_carregar') + '</p>';
    if (st.lan_restart) return '<div class="warn" style="margin-top:12px">' + restartSteps() + t('painel.marcar.reinicie') + pin + '</div>';
    if (!st.lan_url) return '<p class="hint">' + t('painel.marcar.sem_rede') + '</p>';
    var url = st.lan_url.replace(/\/painel$/, '/marcar');
    return '<div class="cx-qr"><img src="/marcar/qr.svg" width="148" height="148" alt="' + t('painel.marcar.qr_alt') + '">' +
      '<div><p>' + t('painel.marcar.abra', { url: '<code>' + esc(url) + '</code>' }) + '</p>' + pin + '</div></div>';
  }
  // The same in Definições, for the panel's own address.
  function phoneNetHtml() {
    var st = S.status;
    if (!st || !(S.settings && S.settings.phone_access)) return '';
    if (st.lan_restart) return '<span class="warn" style="display:block">' + t('painel.marcar.guardado') + ' ' + restartSteps() + t('painel.definicoes.reinicie') + '</span>';
    return st.lan_url ? t('painel.definicoes.telemovel_abra', { url: '<code>' + esc(st.lan_url) + '</code>' }) : t('painel.marcar.sem_rede');
  }
  // Only on a change, so a button keeps the focus and a message stays.
  function drawPhoneNet() {
    // The restart sentence says it better than the standing note.
    var later = $('#dPhoneLater'); if (later) later.hidden = !!(S.status && S.status.lan_restart);
    [['#cxPhone', phoneHtmlScore], ['#wzPhoneNet', phoneHtmlScore], ['#dPhoneNet', phoneNetHtml]].forEach(function (x) {
      var el = $(x[0]); if (!el || !S.settings) return;
      var html = x[1]();
      if (el.dataset.h !== html) { el.dataset.h = html; el.innerHTML = html; }
    });
  }
  // The panel opens to the hall's network at the next start, behind a PIN made here if there is none.
  function phoneOn(btn) {
    var pin = S.settings.pin;
    if (!/^\d{4}$/.test(pin)) pin = ('000' + crypto.getRandomValues(new Uint32Array(1))[0] % 10000).slice(-4);
    var msg = btn.parentElement.querySelector('.msg');
    btn.disabled = true; msg.className = 'msg'; msg.textContent = t('painel.a_guardar');
    api('PUT', '/api/settings', Object.assign({}, S.settings, { phone_access: true, pin: pin })).then(function (s) {
      S.settings = s;
      return loadStatus();
    }).then(null, function (err) {
      msg.className = 'msg err'; msg.textContent = err.message; btn.disabled = false;
    });
  }

  // The cable console: its type, its port and what the program reads from it.
  var PROTOCOLS = [['daktronics', 'Daktronics All Sport 5000'], ['bodet', 'Bodet Scorepad']];
  function serialHtml() {
    var set = S.settings.serial || {}, c = S.serial || {}, ports = (c.ports || []).slice();
    if (set.port && ports.indexOf(set.port) < 0) ports.unshift(set.port);
    var pc = !S.setup || S.setup.pc !== false; // a phone cannot pick the PC's port
    var po = (set.port ? '' : '<option value="">' + t('painel.cabo.escolha_porta') + '</option>') + ports.map(function (p) {
      return '<option' + (p === set.port ? ' selected' : '') + '>' + esc(p) + '</option>';
    }).join('');
    return '<div class="cx-serial">' +
      '<label class="field"><span>' + t('painel.cabo.consola') + '</span><select id="cxProto"' + (pc ? '' : ' disabled') + '>' + PROTOCOLS.map(function (p) {
          return '<option value="' + p[0] + '"' + (p[0] === (set.protocol || 'daktronics') ? ' selected' : '') + '>' + p[1] + '</option>';
        }).join('') + '</select></label>' +
      '<p class="hint">' + (set.protocol === 'bodet' ? t('painel.cabo.dica_bodet') : t('painel.cabo.dica_daktronics')) + '</p>' +
      '<div class="row">' +
        '<label class="field cx-port' + (set.port ? '' : ' empty') + '"><span>' + t('painel.cabo.porta') + '</span><select id="cxPort"' + (pc ? '' : ' disabled') + '>' + po + '</select></label>' +
        (pc ? '<button class="btn" type="button" data-act="cx-serial-find">' + t('painel.cabo.procurar') + '</button>' : '') +
        '<span class="msg"></span></div>' +
      (ports.length || !S.serial ? '' : '<p class="hint">' + t('painel.cabo.sem_portas') + '</p>') +
      '<div class="cx-status" id="cxSerialState"></div>' +
      (pc ? '' : '<p class="hint">' + t('painel.cabo.so_no_pc') + '</p>') +
    '</div>';
  }
  function renderSerialState() {
    var el = $('#cxSerialState'); if (!el) return;
    var c = S.serial;
    // A port to choose is an instruction, so it has no status mark.
    var set = S.settings.serial || {}, lv = (S.state && S.state.live) || {};
    var dot = !c || (c.open && !c.linked) ? 'wait' : c.linked ? 'on' : set.port ? 'off' : '';
    var line = !c ? [t('painel.a_carregar'), '']
      : c.linked ? [t('painel.cabo.a_ler'), lv.home == null ? '' : '· ' + lv.home + '–' + lv.away + (lv.period ? ' · ' + t('painel.topo.periodo', { periodo: lv.period, relogio: lv.clock || '' }) : '')]
      : c.open ? [set.protocol === 'bodet' ? t('painel.cabo.sem_dados_bodet') : t('painel.cabo.sem_dados_daktronics'), '']
      : !set.port ? [t('painel.cabo.estado_sem_porta'), t('painel.cabo.qual_porta')]
      : [t('painel.cabo.estado_erro'), c.error || t('painel.cabo.fechada')];
    var html = (dot ? '<span class="dot big ' + dot + '"></span>' : '<span class="dot big gutter" aria-hidden="true"></span>') +
      // The live score is aria-hidden: a ticking clock would be read out every few seconds.
      '<p class="grow ' + (dot === 'off' ? 'err' : dot) + '" role="status"><b>' + keepHyphens(esc(line[0])) + '</b>' +
      (line[1] ? ' <span' + (c && c.linked ? ' aria-hidden="true"' : '') + '>' + keepHyphens(esc(line[1])) + '</span>' : '') + '</p>';
    if (el.dataset.h !== html) { el.dataset.h = html; el.innerHTML = html; }
  }
  // "Feche-o" must not break at its hyphen and leave "o" alone at the start of a line.
  function keepHyphens(html) { return html.replace(/(\S+-\S+)/g, '<span class="nw">$1</span>'); }
  // GET /api/serial; full redraws the card (a new port list), else only the state line.
  function loadSerial(full) {
    return api('GET', '/api/serial').then(function (c) {
      var ports = JSON.stringify(S.serial && S.serial.ports);
      S.serial = c;
      if (full || ports !== JSON.stringify(c.ports)) renderCaixaInput(); else renderSerialState();
    });
  }

  // Gravar a consola: the raw frames the box sends, saved to dados/captura for a developer to replay.
  function loadCapture() {
    return api('GET', '/api/ble/capture').then(function (c) { S.capture = c; }, function () {}).then(renderCapture);
  }
  function renderCapture() {
    var el = $('#cxCapture'); if (!el) return;
    var c = S.capture; if (!c) return;
    var st = S.state || {}, linked = st.input === 'serial' ? !!(st.box && st.box.connected) : scanState().box.connected, demo = !!st.demo;
    var off = !c.on && (demo || !linked);
    var mb = function (n) { return n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB'; };
    var stopped = { cap: t('painel.captura.parou_limite'), box: t('painel.captura.parou_caixa'), error: t('painel.captura.parou_erro') }[c.stopped];
    var html = '<h2>' + t('painel.captura.titulo') + '</h2>' +
      '<p class="hint">' + t('painel.captura.dica') + '</p>' +
      '<div class="row" style="align-items:center"><label class="switch"><input type="checkbox" id="cxCap"' + (c.on ? ' checked' : '') + (off ? ' disabled' : '') + '><i></i>' + t('painel.captura.interruptor') + '</label>' +
      '<span class="msg" id="cxCapMsg" role="status"></span></div>' +
      (off ? '<p class="hint">' + (demo ? t('painel.captura.demo') : S.settings && S.settings.input === 'serial' ? t('painel.captura.sem_cabo') : t('painel.captura.sem_caixa')) + '</p>' : '');
    if (c.file) {
      html += '<p class="cx-cap"><code>' + esc(c.file) + '</code><br>' +
        t('painel.captura.tamanho', { tamanho: mb(c.bytes), max: mb(c.max) }) + ' · ' + t('painel.captura.frames', { n: c.frames }) +
        (c.dropped ? ' · ' + t('painel.captura.perdidos', { n: c.dropped }) : '') + '</p>';
      if (stopped) html += '<p class="msg err" role="status">' + stopped + '</p>';
    }
    html += '<div class="row" style="align-items:center"><button class="btn" data-act="cx-cap-folder">' + t('painel.captura.abrir_pasta') + '</button>' +
      '<button class="btn quiet" data-act="cx-cap-help">' + t('painel.captura.enviar') + '</button><span class="msg"></span></div>';
    // The poll runs every 2 s: only touch the DOM when something changed, so a message stays.
    if (el.dataset.h !== html) { var m = $('#cxCapMsg'), keep = m ? [m.className, m.textContent] : null; el.dataset.h = html; el.innerHTML = html; if (keep) { m = $('#cxCapMsg'); m.className = keep[0]; m.textContent = keep[1]; } }
  }

  function scanState() {
    var st = S.state || {}, box = st.box || {};
    // With manual or cable input, box.connected is the phone or the cable; the box is linked when the reader has an address.
    if (st.input === 'manual' || st.input === 'serial') box = Object.assign({}, box, { connected: !!(box.scan && box.scan.address) });
    return { box: box, scan: box.scan || {}, demo: !!st.demo };
  }

  function renderCaixaStatus() {
    var el = $('#cxStatus'); if (!el) return;
    var c = scanState(), sc = c.scan, bt = sc.bluetooth || 'ok';
    var dot, title;
    if (c.demo) { dot = 'wait'; title = t('painel.caixa.demo'); }
    else if (bt !== 'ok') { dot = 'off'; title = t('painel.caixa.bt_desligado'); }
    else if (boxSilent()) { dot = 'off'; title = t('painel.caixa.muda'); }
    else if (c.box.connected) { dot = 'on'; title = t('painel.caixa.ligado_a', { nome: sc.name || t('painel.caixa.caixa') }); }
    else { dot = 'wait'; title = t('painel.caixa.a_procura'); }
    var noDevices = !c.box.connected && S.devices !== null && !S.devices.length;
    var want = c.demo ? '' : bt !== 'ok' ? 'off' : noDevices ? 'none' : '';
    var html = '<div class="cx-status"><span class="dot big ' + dot + '"></span><div class="grow">' +
      '<h2>' + esc(title) + (c.box.connected && sc.address ? ' <code>' + esc(sc.address) + '</code>' : '') + '</h2>' +
      (sc.message && !want && !boxSilent() ? '<p class="cx-msg">' + esc(sc.message) + '</p>' : '') +
      // The Bluetooth reader stays linked whatever the input is; the demo's score comes from neither.
      (!c.demo && (S.state || {}).input === 'serial' ? '<p class="hint">' + t('painel.caixa.nao_usada') + '</p>' : '') +
      (!c.demo && (S.state || {}).input === 'manual' ? '<p class="hint">' + t('painel.caixa.nao_usada_telemovel') + '</p>' : '') +
      (sc.saved && !c.box.connected ? '<p class="hint">' + t('painel.caixa.guardada', { endereco: '<code>' + esc(sc.saved) + '</code>' }) + '</p>' : '') +
      '</div></div>' +
      (sc.saved ? '<div class="row" style="margin-top:12px;align-items:center"><button class="btn" data-act="cx-forget">' + t('painel.caixa.esquecer') + '</button>' +
        '<span class="hint grow">' + t('painel.caixa.esquecer_dica') + '</span><span class="msg"></span></div>' : '');
    // SSE can fire many times a second: only touch the DOM when it changes, so button messages stay.
    if (el.dataset.h !== html) { el.dataset.h = html; el.innerHTML = html; }
    var banner = $('#cxBanner');
    if (banner.dataset.kind === want) return;
    banner.dataset.kind = want;
    banner.innerHTML = !want ? '' :
      '<div class="alert cx-banner"><p>' + (want === 'off' ? t('ble.desligado') : t('ble.nenhum_dispositivo')) + '</p>' +
      '<div class="row"><button class="btn dark" data-act="cx-settings">' + t('painel.caixa.abrir_definicoes_bt') + '</button><span class="msg"></span></div></div>';
  }

  function bars(rssi) {
    var n = rssi >= -60 ? 4 : rssi >= -70 ? 3 : rssi >= -80 ? 2 : rssi >= -90 ? 1 : 0;
    var word = [t('painel.caixa.sinal.0'), t('painel.caixa.sinal.1'), t('painel.caixa.sinal.2'), t('painel.caixa.sinal.3'), t('painel.caixa.sinal.4')][n];
    var h = '<span class="bars" role="img" aria-label="' + t('painel.caixa.sinal', { forca: word, rssi: rssi }) + '">';
    for (var i = 1; i <= 4; i++) h += '<i' + (i <= n ? ' class="on"' : '') + '></i>';
    return h + '</span>';
  }

  var devKey = '';
  function renderDevices() {
    var el = $('#cxList'); if (!el) return;
    renderCaixaStatus();
    var list = S.devices, c = scanState();
    var key = JSON.stringify([list, S.devicesErr, S.tries, c.scan.address]);
    if (key === devKey) return;
    devKey = key;
    $('#cxCount').textContent = list && list.length ? '(' + list.length + ')' : '';
    if (S.devicesErr) { el.innerHTML = '<li class="alert">' + esc(S.devicesErr) + '</li>'; return; }
    if (!list) { el.innerHTML = '<li class="hint">' + t('painel.a_carregar') + '</li>'; return; }
    if (!list.length) { el.innerHTML = '<li class="hint">' + t('painel.caixa.nenhum_ouvido') + '</li>'; return; }
    el.innerHTML = list.map(function (d) {
      var tx = S.tries[d.address] || {}, isBox = c.box.connected && c.scan.address === d.address;
      return '<li class="dev' + (d.likely ? ' likely' : '') + '">' +
        '<div class="who">' +
          '<b class="name">' + (d.name ? esc(d.name_quoted || d.name) : '<i>' + t('painel.caixa.sem_nome') + '</i>') + '</b>' +
          (d.likely ? ' <span class="badge gold">' + t('painel.caixa.provavel') + '</span>' : '') +
          '<small><code>' + esc(d.address) + '</code>' + (d.services && d.services.length ? ' · ' + t('painel.caixa.servicos', { lista: esc(d.services.join(', ')) }) : '') + '</small>' +
        '</div>' +
        '<div class="sig">' + bars(d.rssi) + '<small>' + esc(d.rssi) + ' dBm</small></div>' +
        '<div class="act">' + (isBox ? '<span class="in-use"><span class="dot on"></span>' + t('painel.caixa.ligada') + '</span>' :
          '<button class="btn' + (d.likely ? ' primary' : '') + '" data-try="' + esc(d.address) + '"' + (tx.busy ? ' disabled' : '') + '>' +
            (tx.busy ? '<span class="spin" aria-hidden="true"></span>' + t('painel.caixa.a_ligar') : t('painel.caixa.experimentar')) + '</button>') +
        '</div>' +
        (tx.msg ? '<p class="msg ' + (tx.ok ? 'ok' : 'err') + ' dev-msg" role="status">' + esc(tx.msg) + '</p>' : '') +
        '</li>';
    }).join('');
  }

  function caixaEvents() {
    $('#caixa').addEventListener('click', function (e) {
      var tb = e.target.closest('[data-try]');
      if (tb) {
        var addr = tb.dataset.try;
        S.tries = {}; S.tries[addr] = { busy: true };
        renderDevices();
        api('POST', '/api/ble/try', { address: addr }).then(function (r) {
          S.tries[addr] = r && r.ok ? { ok: true, msg: t('painel.caixa.e_a_caixa') } : { msg: (r && r.error) || t('painel.caixa.nao_liguei') };
        }, function (err) { S.tries[addr] = { msg: err.message }; }).then(renderDevices);
        return;
      }
      var b = e.target.closest('[data-act]'); if (!b) return;
      if (b.dataset.act === 'cx-settings') {
        busy(b, function () { return api('POST', '/api/system/bluetooth-settings'); }, t('painel.caixa.abri_definicoes'));
      } else if (b.dataset.act === 'cx-forget') {
        confirmBox(t('painel.caixa.esquecer'), t('painel.caixa.esquecer_texto'), { yes: t('painel.esquecer') }).then(function (yes) {
          if (yes) busy(b, function () { S.tries = {}; return api('POST', '/api/ble/forget'); }, t('painel.caixa.esquecida'));
        });
      }
    });
  }

  /* ================= 3. PLANTEL ================= */
  function groupSelect(id, cur, withGeral) {
    var opts = (withGeral ? '<option value="geral"' + (cur === 'geral' ? ' selected' : '') + '>' + t('painel.geral_todos') + '</option>' : '') +
      S.groups.map(function (g) { return '<option value="' + esc(g.id) + '"' + (g.id === cur ? ' selected' : '') + '>' + esc(groupLabel(g)) + '</option>'; }).join('');
    return '<select id="' + id + '">' + opts + '</select>';
  }

  function renderPlantel() {
    var root = $('#plantel');
    if (!S.plantelGid || !groupById(S.plantelGid)) S.plantelGid = (S.draft && S.draft.group_id) || (S.groups[0] && S.groups[0].id) || null;
    var gid = S.plantelGid, g = groupById(gid);
    var html = '<div class="card"><div class="row">' +
      (S.groups.length ? '<label class="field grow"><span>' + t('painel.jogo.escalao') + '</span>' + groupSelect('pGroup', gid) + '</label>' : '<p class="grow">' + t('painel.plantel.sem_escaloes') + '</p>') +
      '<form class="row" id="pNewGroup"><label class="field"><span>' + t('painel.plantel.novo_escalao') + '</span><input id="pNewGroupName" placeholder="' + t('painel.plantel.novo_escalao_ex') + '"></label><button class="btn" type="submit">' + t('painel.atalho.criar') + '</button><span class="msg"></span></form>' +
      '</div></div>';
    var fpb = fpbOffered();
    if (fpb && !S.groups.some(function (x) { return x.fpb_team_id; })) {
      var c = S.status && S.status.club_setup, run = c && c.running;
      html += '<div class="card"><h2>' + t('painel.plantel.equipas_clube') + '</h2><p class="hint">' + t('painel.plantel.equipas_clube_dica') + '</p>' +
        '<div class="row" style="margin-top:12px"><button class="btn dark" data-act="club-setup"' + (run ? ' disabled' : '') + '>' + t('painel.plantel.importar_equipas') + '</button>' +
        '<span class="msg" id="clubMsg">' + (run ? esc(clubProgress(c)) : '') + '</span></div></div>';
    }
    if (!g) { root.innerHTML = html; return; }

    html += '<div class="cols">';
    html += '<div class="card"><h2>' + t('painel.jogo.escalao') + '</h2><div class="stack">' +
      '<label class="field"><span>' + t('painel.nome') + '</span><input id="pGName" value="' + esc(g.name) + '"></label>' +
      '<label class="field"><span>' + t('painel.plantel.treinador') + '</span><input id="pCoach" value="' + esc(g.coach || '') + '" placeholder="' + t('painel.plantel.treinador_ex') + '"></label>' +
      '<label class="field"><span>' + t('painel.clube.modalidade') + '</span><select id="pGSport">' + SPORTS.map(function (x) {
        return '<option value="' + x[0] + '"' + (x[2] ? '' : ' disabled') + (groupSport(g) === x[0] ? ' selected' : '') + '>' + (x[2] ? x[1] : t('painel.clube.em_breve', { modalidade: x[1] })) + '</option>';
      }).join('') + '</select></label>' +
      '<div class="row"><button class="btn primary" data-act="save-group">' + t('painel.guardar') + '</button><span class="msg"></span><span style="flex:1"></span>' +
      '<button class="btn quiet" data-act="del-group">' + t('painel.plantel.apagar_escalao') + '</button></div></div></div>';

    if (fpb && fpbForGroup(g)) {
      html += '<div class="card"><h2>FPB</h2>';
      if (g.fpb_team_id) {
        html += '<p>' + t('painel.plantel.ligado_a', { equipa: '<b>' + esc(g.fpb_team_name || t('painel.plantel.equipa_n', { id: g.fpb_team_id })) + '</b>' }) + '</p>' +
          (g.needs_team ? '<p class="warn" style="margin:8px 0">' + t('painel.plantel.epoca_nova') + '</p>' : '') +
          (g.last_sync ? '<p class="hint" style="margin:8px 0">' + t('painel.plantel.atualizado', { quando: esc(since(g.last_sync)), mudancas: esc(syncSummary(g.last_changes)) }) + '</p>' : '') +
          '<div class="row"><button class="btn dark" data-act="import">' + t('painel.plantel.importar_fpb') + '</button><span class="msg"></span>' +
          '<button class="btn quiet" data-act="fpb-change">' + (g.needs_team ? t('painel.plantel.escolher_equipa') : t('painel.plantel.mudar_equipa')) + '</button></div>' +
          '<p class="hint" style="margin-top:8px">' + t('painel.plantel.importar_dica') + '</p>';
      }
      if (!g.fpb_team_id || S.fpbTeams) {
        html += (g.fpb_team_id ? '<hr style="border:0;border-top:1px solid var(--line-soft);margin:16px 0">' : '<p class="hint">' + t('painel.plantel.ligue_fpb') + '</p>') +
          '<form class="row" id="pFpbSearch"><label class="field grow"><span>' + t('painel.plantel.procurar_equipa') + '</span><input type="search" id="pFpbName" value="' + esc((S.settings && S.settings.club_search) || '') + '" placeholder="' + esc(t('painel.clube.nome_fpb_ex')) + '"></label>' +
          '<button class="btn dark" type="submit">' + t('painel.procurar') + '</button><span class="msg"></span></form>';
        if (S.fpbTeams) {
          html += '<div class="stack" style="margin-top:12px">' + (S.fpbTeams.length ? S.fpbTeams.map(function (tx, i) {
            return '<button class="team-pick" data-act="fpb-pick" data-i="' + i + '"><span><b>' + esc(tx.name) + '</b><br><small>' +
              esc([tx.age, genderLabel(tx.gender), tx.squad_label].filter(Boolean).join(' · ')) + '</small></span><span class="btn small dark" aria-hidden="true">' + t('painel.escolher') + '</span></button>';
          }).join('') : '<p class="hint">' + t('painel.plantel.nenhuma_equipa') + '</p>') + '</div>';
        }
      }
      html += '</div>';
    }
    html += '</div>';

    if (S.importResult && S.importResult.gid === gid) html += renderImport();

    var all = S.players[gid], ph = (S.settings && S.settings.photos) || {};
    var list = all && all.filter(function (p) { return !p.inactive; });
    var gone = all ? all.filter(function (p) { return p.inactive; }) : [];
    html += '<div class="card"><h2>' + t('painel.plantel.jogadores') + (list ? ' <span class="count">' + list.length + '</span>' : '') + '</h2>';
    html += '<div class="row photo-sw"><label class="switch"><input type="checkbox" data-photo="squad"' + (ph.squad ? ' checked' : '') + '><i></i>' + t('painel.plantel.fotos_plantel') + '</label>' +
      '<label class="switch"><input type="checkbox" data-photo="lower_third"' + (ph.lower_third ? ' checked' : '') + '><i></i>' + t('painel.plantel.foto_rodape') + '</label><span class="msg"></span></div>' +
      '<p class="hint" style="margin-bottom:12px">' + (fpbForGroup(g) ? t('painel.plantel.fotos_dica') : t('painel.plantel.fotos_dica_sem_fpb')) + '</p>';
    if (!list) html += '<p class="hint">' + t('painel.a_carregar') + '</p>';
    else {
      html += '<table class="players"><thead><tr><th>' + t('painel.plantel.numero_curto') + '</th><th>' + t('painel.nome') + '</th><th></th></tr></thead><tbody>' + list.map(function (p) {
        var differs = p.fpb_name && p.fpb_name.toLowerCase() !== String(p.display_name).toLowerCase();
        return '<tr data-pid="' + esc(p.id) + '">' +
          '<td class="n"><input type="text" inputmode="numeric" maxlength="2" data-f="number" value="' + esc(p.number) + '" aria-label="' + t('painel.plantel.numero') + '"></td>' +
          '<td><div class="pw">' + thumb(p.photo_url, p.display_name) + '<div><input data-f="display_name" value="' + esc(p.display_name) + '" aria-label="' + t('painel.nome') + '">' +
            (p.fpb_player_id ? '<div class="fpb"><span class="badge">FPB</span>' + (differs ? '<span>' + esc(p.fpb_name) + '</span>' : '') + '</div>' : '') + '</div></div></td>' +
          '<td class="act"><span class="msg"></span> ' +
            '<label class="btn quiet small filebtn">' + t('painel.plantel.foto') + '<input type="file" data-photo-file accept="image/png,image/jpeg"></label>' +
            (p.photo_by_hand ? '<button class="btn quiet small" data-act="photo-remove">' + t('painel.plantel.tirar_foto') + '</button>' : '') +
            (p.fpb_player_id ? '<button class="btn quiet small" data-act="unlink">' + t('painel.desligar') + '</button>' : '') +
            '<button class="btn danger small" data-act="del-player">' + t('painel.apagar') + '</button></td></tr>';
      }).join('') + '</tbody></table>';
      if (!list.length) html += '<p class="hint">' + (g.fpb_team_id && fpbForGroup(g) ? t('painel.plantel.sem_jogadores_fpb') : t('painel.plantel.sem_jogadores')) + '</p>';
      if (gone.length) {
        html += '<details style="margin-top:16px"><summary>' + t('painel.plantel.ja_nao_estao') + ' <span class="count">' + gone.length + '</span></summary>' +
          '<p class="hint" style="margin:8px 0">' + (fpbForGroup(g) ? t('painel.plantel.ja_nao_estao_dica') : t('painel.plantel.ja_nao_estao_dica_sem_fpb')) + '</p>' +
          gone.map(function (p) {
            return '<div class="row" data-pid="' + esc(p.id) + '" style="margin-top:8px"><span class="grow">' + esc((p.number ? p.number + ' · ' : '') + p.display_name) + '</span>' +
              '<button class="btn small" data-act="unhide">' + t('painel.plantel.voltar_mostrar') + '</button><span class="msg"></span></div>';
          }).join('') + '</details>';
      }
    }
    html += '<form class="row" id="pAdd" style="margin-top:16px;padding-top:16px;border-top:1px solid var(--line-soft)">' +
      '<label class="field" style="width:84px"><span>' + t('painel.plantel.numero_curto') + '</span><input id="pAddNum" inputmode="numeric" maxlength="2"></label>' +
      '<label class="field grow"><span>' + t('painel.plantel.nome_jogador') + '</span><input id="pAddName" autocomplete="off"></label>' +
      '<button class="btn primary" type="submit">' + t('painel.plantel.adicionar') + '</button><span class="msg"></span></form>';
    html += csvRow('pCsv', 'plantel.csv', t('painel.csv.modelo_plantel'), t('painel.csv.dica_plantel')) + csvResult('players', gid);
    html += '</div>';
    root.innerHTML = html;
    if (!list) loadPlayers(gid).then(function () { if (S.tab === 'plantel') renderPlantel(); }, showError);
  }

  function renderImport() {
    var r = S.importResult, list = S.players[r.gid] || [];
    var html = '<div class="card"><h2>' + t('painel.importar.titulo') + '</h2>';
    var nu = r.updated.length;
    html += '<p>' + (nu ? plural(nu, t('painel.importar.atualizados.um', { n: nu }), t('painel.importar.atualizados.outros', { n: nu })) : t('painel.importar.nenhum')) + '</p>';
    if (r.photoErrors) html += '<p class="hint">' + plural(r.photoErrors, t('painel.importar.fotos_falharam.um', { n: r.photoErrors }), t('painel.importar.fotos_falharam.outros', { n: r.photoErrors })) + '</p>';
    if (!r.suggestions.length) return html + '<p class="hint">' + t('painel.importar.sem_novos') + '</p></div>';
    html += '<p class="hint">' + t('painel.importar.sugestoes') + '</p>';
    html += r.suggestions.map(function (s, i) {
      var linking = S.linking[s.fpb_player_id];
      var opts = list.filter(function (p) { return !p.fpb_player_id; });
      var best = linking ? linking.choice : s.best_match;
      var bestP = list.filter(function (p) { return String(p.id) === String(s.best_match); })[0];
      return '<div class="sugg" data-si="' + i + '"><div class="pw">' + thumb(s.photo_url, s.name) + '<div class="who"><b>' + esc(s.number || '–') + '</b>' + esc(s.name) +
        '<small>' + t('painel.importar.jogos', { n: esc(s.games) }) + (bestP ? ' · ' + t('painel.importar.parece', { nome: '<b>' + esc(bestP.display_name) + '</b>' }) : '') + '</small></div></div>' +
        '<div class="row"><button class="btn small" data-act="sug-add">' + t('painel.adicionar') + '</button>' +
        '<button class="btn small dark" data-act="sug-link"' + (opts.length ? '' : ' disabled') + '>' + t('painel.importar.ligar_a') + '</button><span class="msg"></span></div>' +
        (linking ? '<div class="linkbox"><label class="field"><span>' + t('painel.importar.ligar_jogador') + '</span><select data-link-choice>' +
          '<option value="">' + t('painel.escolha') + '</option>' + opts.map(function (p) {
            return '<option value="' + esc(p.id) + '"' + (String(p.id) === String(best) ? ' selected' : '') + '>' + esc((p.number ? p.number + ' · ' : '') + p.display_name) + '</option>';
          }).join('') + '</select></label><button class="btn small primary" data-act="sug-confirm">' + t('painel.confirmar') + '</button>' +
          '<button class="btn small quiet" data-act="sug-cancel">' + t('painel.cancelar') + '</button><span class="msg"></span></div>' : '') +
        '</div>';
    }).join('');
    return html + '</div>';
  }

  function plantelEvents() {
    var root = $('#plantel');
    function gid() { return S.plantelGid; }
    function base() { return '/api/groups/' + encodeURIComponent(gid()); }
    function refresh() { return loadPlayers(gid()).then(function () { if (S.tab === 'plantel') renderPlantel(); }); }

    // A photo that does not load (offline, gone from the FPB) leaves the initials.
    root.addEventListener('error', function (e) { if (e.target.closest && e.target.closest('.thumb')) e.target.remove(); }, true);

    root.addEventListener('change', function (e) {
      var tx = e.target;
      if (tx.id === 'pGroup') { S.plantelGid = tx.value; S.fpbTeams = null; renderPlantel(); return; }
      if (tx.dataset.photo) {
        var s = clone(S.settings), pm = tx.closest('.row').querySelector('.msg');
        s.photos = Object.assign({ squad: false, lower_third: false }, s.photos);
        s.photos[tx.dataset.photo] = tx.checked;
        tx.disabled = true; pm.className = 'msg'; pm.textContent = '';
        api('PUT', '/api/settings', s).then(function (r) {
          S.settings = r || s; pm.className = 'msg ok'; pm.textContent = t('painel.guardado');
        }, function (err) { tx.checked = !tx.checked; pm.className = 'msg err'; pm.textContent = err.message; })
          .then(function () { tx.disabled = false; });
        return;
      }
      if (tx.hasAttribute('data-link-choice')) {
        var si = +tx.closest('[data-si]').dataset.si;
        S.linking[S.importResult.suggestions[si].fpb_player_id].choice = tx.value;
        return;
      }
      var tr = tx.closest('tr[data-pid]');
      if (tr && tx.dataset.f) {
        var pid = tr.dataset.pid;
        var body = { display_name: $('[data-f="display_name"]', tr).value.trim(), number: $('[data-f="number"]', tr).value.replace(/\D/g, '') };
        if (!body.display_name) { var m0 = $('.msg', tr); m0.className = 'msg err'; m0.textContent = t('api.nome_vazio'); return; }
        var msg = $('.msg', tr);
        msg.className = 'msg'; msg.textContent = t('painel.a_guardar');
        api('PUT', base() + '/players/' + encodeURIComponent(pid), body).then(function (r) {
          var list = S.players[gid()] || [];
          list.forEach(function (p, i) { if (String(p.id) === pid) list[i] = r || Object.assign(p, body); });
          msg.className = 'msg ok'; msg.textContent = t('painel.guardado');
          setTimeout(function () { if (msg.textContent === t('painel.guardado')) msg.textContent = ''; }, 2500);
        }, function (err) { msg.className = 'msg err'; msg.textContent = err.message; });
      }
    });

    root.addEventListener('submit', function (e) {
      e.preventDefault();
      var f = e.target, btn = f.querySelector('button[type="submit"]');
      if (f.id === 'pNewGroup') {
        var name = $('#pNewGroupName').value.trim();
        if (!name) return;
        busy(btn, function () {
          return api('POST', '/api/groups', { name: name }).then(function (g) {
            return loadGroups().then(function () { S.plantelGid = g && g.id; if (S.draft && !S.draft.group_id) S.draft.group_id = g.id; renderPlantel(); });
          });
        }, t('painel.criado'));
      } else if (f.id === 'pFpbSearch') {
        var q = $('#pFpbName').value.trim();
        busy(btn, function () {
          return api('GET', '/api/fpb/teams?name=' + encodeURIComponent(q)).then(function (r) { S.fpbTeams = r || []; renderPlantel(); });
        }, ' ');
      } else if (f.id === 'pAdd') {
        var body = { display_name: $('#pAddName').value.trim(), number: $('#pAddNum').value.replace(/\D/g, '') };
        if (!body.display_name) { $('#pAddName').focus(); return; }
        busy(btn, function () {
          return api('POST', base() + '/players', body).then(refresh).then(function () { $('#pAddName').focus(); });
        }, t('painel.adicionado'));
      }
    });

    root.addEventListener('click', function (e) {
      var b = e.target.closest('[data-act]'); if (!b) return;
      var act = b.dataset.act, g = groupById(gid());
      if (act === 'club-setup') {
        var cm = $('#clubMsg');
        b.disabled = true; cm.className = 'msg'; cm.textContent = clubProgress(null);
        setTimeout(loadStatus, 500);
        api('POST', '/api/club/setup').then(function (r) {
          S.clubErr = '';
          return groupsArrived().then(function () {
            S.plantelGid = null; renderPlantel();
            var nj = plural(r.imported_players, t('painel.clube.jogadores.um', { n: r.imported_players }), t('painel.clube.jogadores.outros', { n: r.imported_players }));
            confirmBox(t('painel.plantel.equipas_clube'), '<p>' + (r.created
              ? t('painel.clube.criados', { escaloes: plural(r.created, t('painel.clube.escaloes.um', { n: r.created }), t('painel.clube.escaloes.outros', { n: r.created })), jogadores: nj })
              : t('painel.clube.nada_novo', { jogadores: nj })) + '</p>' +
              (r.errors && r.errors.length ? '<p class="hint">' + t('painel.clube.nao_correu_bem') + '</p><ul>' + r.errors.map(function (e) { return '<li>' + esc(e) + '</li>'; }).join('') + '</ul>' : '') +
              '<p class="hint">' + t('painel.clube.confira') + '</p>', { yes: t('painel.ok'), noCancel: true });
          });
        }, function (err) { cm.className = 'msg err'; cm.textContent = err.message; b.disabled = false; });
        return;
      }
      if (act === 'unhide') {
        var row = b.closest('[data-pid]');
        busy(b, function () {
          return api('PUT', base() + '/players/' + encodeURIComponent(row.dataset.pid), { inactive: false }).then(refresh);
        });
        return;
      }
      if (act === 'save-group') {
        busy(b, function () {
          // Name, coach and sport only: the FPB link may have moved since this page loaded.
          return api('PUT', base(), { name: $('#pGName').value.trim(), coach: $('#pCoach').value.trim(), sport: $('#pGSport').value })
            .then(function () { return loadGroups(); });
        });
      } else if (act === 'del-group') {
        confirmBox(t('painel.plantel.apagar_escalao_pergunta', { nome: groupLabel(g) }), '<p>' + t('painel.plantel.apagar_escalao_texto') + '</p>', { yes: t('painel.apagar'), danger: true }).then(function (ok) {
          if (!ok) return;
          api('DELETE', base()).then(function () { S.plantelGid = null; return loadGroups(); }).then(renderPlantel, showError);
        });
      } else if (act === 'fpb-change') {
        S.fpbTeams = S.fpbTeams ? null : []; renderPlantel();
      } else if (act === 'fpb-pick') {
        var tx = S.fpbTeams[+b.dataset.i];
        busy(b, function () {
          return api('PUT', base(), { fpb_team_id: tx.id, fpb_team_name: tx.name + (tx.age ? ' · ' + tx.age : ''), fpb_team: tx })
            .then(function () { S.fpbTeams = null; return loadGroups(); }).then(renderPlantel);
        });
      } else if (act === 'import') {
        busy(b, function () {
          return api('POST', base() + '/players/import').then(function (r) {
            r = r || {};
            S.importResult = { gid: gid(), updated: r.updated || [], suggestions: r.suggestions || [], photoErrors: r.photo_errors || 0 };
            S.linking = {};
            return loadGroups().then(refresh);
          });
        }, t('painel.importado'));
      } else if (act === 'unlink' || act === 'del-player') {
        var tr = b.closest('tr'), pid = tr.dataset.pid;
        var p = (S.players[gid()] || []).filter(function (x) { return String(x.id) === pid; })[0];
        if (act === 'unlink') {
          busy(b, function () { return api('DELETE', base() + '/players/' + encodeURIComponent(pid) + '/link').then(refresh); });
        } else {
          confirmBox(t('painel.apagar_pergunta', { nome: p.display_name }), '<p>' + t('painel.plantel.apagar_jogador_texto') + '</p>', { yes: t('painel.apagar'), danger: true }).then(function (ok) {
            if (ok) busy(b, function () { return api('DELETE', base() + '/players/' + encodeURIComponent(pid)).then(refresh); });
          });
        }
      } else if (act.indexOf('sug-') === 0) {
        var si = +b.closest('[data-si]').dataset.si, s = S.importResult.suggestions[si];
        var drop = function () { S.importResult.suggestions.splice(si, 1); delete S.linking[s.fpb_player_id]; return refresh(); };
        if (act === 'sug-add') {
          busy(b, function () { return api('POST', base() + '/players/from-fpb', { fpb_player_id: s.fpb_player_id, fpb_athlete_id: s.fpb_athlete_id || 0, name: s.name, number: s.number, photo_url: s.photo_url || '' }).then(drop); });
        } else if (act === 'sug-link') {
          S.linking[s.fpb_player_id] = { choice: s.best_match || '' }; renderPlantel();
        } else if (act === 'sug-cancel') {
          delete S.linking[s.fpb_player_id]; renderPlantel();
        } else if (act === 'sug-confirm') {
          var choice = S.linking[s.fpb_player_id].choice;
          var m = b.parentElement.querySelector('.msg');
          if (!choice) { m.className = 'msg err'; m.textContent = t('painel.importar.escolha_jogador'); return; }
          busy(b, function () {
            return api('POST', base() + '/players/' + encodeURIComponent(choice) + '/link', { fpb_player_id: s.fpb_player_id, fpb_athlete_id: s.fpb_athlete_id || 0, fpb_name: s.name, photo_url: s.photo_url || '' }).then(drop);
          });
        }
      }
    });
  }

  /* ================= 4. PATROCINADORES ================= */
  function renderSponsors() {
    var root = $('#patrocinadores'), gid = S.sponsorGid;
    var list = S.sponsors[gid];
    var html = '<div class="card"><label class="field" style="max-width:420px"><span>' + t('painel.patrocinadores.de_quem') + '</span>' + groupSelect('spGroup', gid, true) + '</label></div>';
    html += '<div class="card"><h2>' + t('painel.patrocinadores.logotipos_de', { nome: esc(groupName(gid)) }) + (list ? ' <span class="count">' + list.length + '</span>' : '') + '</h2>';
    if (!list) html += '<p class="hint">' + t('painel.a_carregar') + '</p>';
    else if (!list.length) html += '<p class="hint">' + t('painel.patrocinadores.vazio') + '</p>';
    else {
      html += '<p class="hint" style="margin-bottom:6px">' + t('painel.patrocinadores.ordem') + '</p><ul class="spons">' + list.map(function (s, i) {
        return '<li data-sid="' + esc(s.id) + '"><span class="logo">' + (s.url ? '<img src="' + esc(s.url) + '" alt="">' : '') + '</span>' +
          '<span><b>' + esc(s.name) + '</b><br><label class="princ"><input type="radio" name="princ" data-act="princ"' + (s.principal ? ' checked' : '') + '>' + t('painel.patrocinadores.principal') + '</label></span>' +
          '<span class="acts"><button class="btn icon small" data-act="up" aria-label="' + t('painel.subir') + '"' + (i === 0 ? ' disabled' : '') + '>↑</button>' +
          '<button class="btn icon small" data-act="down" aria-label="' + t('painel.descer') + '"' + (i === list.length - 1 ? ' disabled' : '') + '>↓</button>' +
          '<button class="btn danger small" data-act="del">' + t('painel.apagar') + '</button></span></li>';
      }).join('') + '</ul><p class="msg" id="spMsg"></p>';
    }
    html += '</div>';
    html += '<div class="card"><h2>' + t('painel.patrocinadores.adicionar') + '</h2><form class="row" id="spAdd">' +
      '<label class="field grow"><span>' + t('painel.patrocinadores.nome') + '</span><input id="spName" autocomplete="off"></label>' +
      '<div class="grow"><span class="label">' + t('painel.patrocinadores.ficheiro') + '</span><div class="row" style="align-items:center">' +
        '<label class="btn filebtn">' + t('painel.escolher_ficheiro') + '<input type="file" id="spFile" accept="image/png,image/jpeg,image/svg+xml"></label>' +
        '<span class="filename" id="spFileName">' + t('painel.nenhum_escolhido') + '</span></div></div>' +
      '<button class="btn primary" type="submit">' + t('painel.adicionar') + '</button><span class="msg"></span></form></div>';
    root.innerHTML = html;
    if (!list) loadSponsors(gid).then(function () { if (S.tab === 'patrocinadores') renderSponsors(); }, showError);
  }

  function sponsorEvents() {
    var root = $('#patrocinadores');
    function base() { return '/api/groups/' + encodeURIComponent(S.sponsorGid) + '/sponsors'; }
    function saveOrder(list) {
      var msg = $('#spMsg');
      $all('#patrocinadores .spons button, #patrocinadores .spons input').forEach(function (x) { x.disabled = true; });
      msg.className = 'msg'; msg.textContent = t('painel.a_guardar');
      return api('PUT', base(), list.map(function (s) { return { id: s.id, principal: !!s.principal }; })).then(function (r) {
        S.sponsors[S.sponsorGid] = Array.isArray(r) ? r : list;
        renderSponsors();
        var m = $('#spMsg'); if (m) { m.className = 'msg ok'; m.textContent = t('painel.guardado'); }
      }, function (err) {
        renderSponsors();
        var m = $('#spMsg'); if (m) { m.className = 'msg err'; m.textContent = err.message; }
      });
    }
    root.addEventListener('change', function (e) {
      var tx = e.target;
      if (tx.id === 'spGroup') { S.sponsorGid = tx.value; renderSponsors(); return; }
      if (tx.id === 'spFile') { $('#spFileName').textContent = tx.files[0] ? tx.files[0].name : t('painel.nenhum_escolhido'); return; }
      if (tx.dataset.act === 'princ') {
        var sid = tx.closest('li').dataset.sid;
        var list = S.sponsors[S.sponsorGid].map(function (s) { return Object.assign({}, s, { principal: String(s.id) === sid }); });
        saveOrder(list);
      }
    });
    root.addEventListener('click', function (e) {
      var b = e.target.closest('button[data-act]'); if (!b) return;
      var li = b.closest('li'), sid = li.dataset.sid;
      var list = S.sponsors[S.sponsorGid].slice();
      var i = list.map(function (s) { return String(s.id); }).indexOf(sid);
      if (b.dataset.act === 'up' && i > 0) { list.splice(i - 1, 0, list.splice(i, 1)[0]); saveOrder(list); }
      else if (b.dataset.act === 'down' && i < list.length - 1) { list.splice(i + 1, 0, list.splice(i, 1)[0]); saveOrder(list); }
      else if (b.dataset.act === 'del') {
        confirmBox(t('painel.apagar_pergunta', { nome: list[i].name }), '<p>' + t('painel.patrocinadores.apagar_texto') + '</p>', { yes: t('painel.apagar'), danger: true }).then(function (ok) {
          if (!ok) return;
          api('DELETE', base() + '/' + encodeURIComponent(sid)).then(function () { return loadSponsors(S.sponsorGid); }).then(renderSponsors, showError);
        });
      }
    });
    root.addEventListener('submit', function (e) {
      e.preventDefault();
      var file = $('#spFile').files[0], name = $('#spName').value.trim();
      var btn = e.target.querySelector('button[type="submit"]'), msg = btn.parentElement.querySelector('.msg');
      if (!file) { msg.className = 'msg err'; msg.textContent = t('painel.patrocinadores.escolha_ficheiro'); return; }
      if (!/\.(png|jpe?g|svg)$/i.test(file.name)) { msg.className = 'msg err'; msg.textContent = t('painel.patrocinadores.tipo'); return; }
      var fd = new FormData();
      fd.append('file', file);
      fd.append('name', name || file.name.replace(/\.[^.]+$/, ''));
      busy(btn, function () {
        return api('POST', base(), fd).then(function () { return loadSponsors(S.sponsorGid); }).then(renderSponsors);
      }, t('painel.adicionado'));
    });
  }

  /* ================= 5. PROMO ================= */
  var PROMO_MAX = 200 * 1024 * 1024;
  function loadPromo() {
    return api('GET', '/api/promo').then(function (p) {
      S.promo = p || { clips: [], timeout_clip: '' };
      S.promo.clips = S.promo.clips || [];
      if (!clipById(S.promoSel)) S.promoSel = S.promo.clips.length ? S.promo.clips[0].id : null;
      S.promo.clips.forEach(function (c) { if (!c.orientation) measureClip(c); });
    });
  }
  var prTimer = null; // a text edit waiting to be saved
  // Put the program's copy of a clip in the list, found by id.
  function keepClip(r) {
    var i = S.promo.clips.indexOf(clipById(r.id));
    if (i >= 0) S.promo.clips[i] = r;
  }
  function clipById(id) { return S.promo ? S.promo.clips.filter(function (c) { return c.id === id; })[0] || null : null; }
  function mmss(s) { s = Math.max(0, Math.round(s || 0)); return Math.floor(s / 60) + ':' + pad(s % 60); }
  function promoOnAir() {
    var st = S.state || {};
    return st.screen && st.screen.current === 'promo' && st.promo && st.promo.clip ? st.promo.clip : null;
  }
  // The browser measures each new clip (size, length) and tells the program, which lays it out from that.
  var measuring = {};
  function measureClip(c) {
    if (measuring[c.id]) return;
    measuring[c.id] = true;
    var v = document.createElement('video');
    v.preload = 'metadata';
    v.muted = true;
    v.onloadedmetadata = function () {
      // Only the measured fields: the program keeps the rest as last saved.
      var body = { width: v.videoWidth, height: v.videoHeight, duration: v.duration,
        orientation: v.videoWidth > v.videoHeight ? 'horizontal' : 'vertical' };
      v.removeAttribute('src'); v.load();
      api('PUT', '/api/promo/' + encodeURIComponent(c.id), body).then(function (r) {
        keepClip(r);
        var a = document.activeElement;
        if (S.tab === 'promo' && !prTimer && !(a && a.closest && a.closest('#prForm'))) renderPromo();
      }, function () { measuring[c.id] = false; });
    };
    v.onerror = function () { measuring[c.id] = false; };
    v.src = '/promo/' + c.file;
  }

  function renderPromo() {
    var root = $('#promo'), p = S.promo;
    if (!p) { root.innerHTML = '<p class="hint">' + t('painel.a_carregar') + '</p>'; loadPromo().then(renderPromo, showError); return; }
    var c = clipById(S.promoSel);
    var html = '<div id="prAir"></div><div class="promo-grid"><div class="card"><h2>' + t('painel.promo.videos') + ' <span class="count">' + p.clips.length + '</span></h2>';
    if (!p.clips.length) html += '<p class="hint">' + t('painel.promo.vazio') + '</p>';
    html += '<ul class="clips">' + p.clips.map(function (x) {
      var o = x.orientation === 'horizontal' ? t('painel.promo.horizontal') : x.orientation === 'vertical' ? t('painel.promo.vertical') : '';
      return '<li class="clip' + (x.id === S.promoSel ? ' sel' : '') + '" data-clip="' + esc(x.id) + '">' +
        '<button class="pick" type="button" data-act="pr-pick" aria-pressed="' + (x.id === S.promoSel) + '">' +
        '<span class="vthumb"><video muted preload="metadata" src="/promo/' + esc(x.file) + '#t=1"></video></span>' +
        '<span class="who"><b>' + esc(x.name) + '</b><small>' + (x.duration ? mmss(x.duration) : '–:––') + (o ? ' · <span class="badge">' + o + '</span>' : '') + '</small></span></button>' +
        '<button class="btn icon" type="button" data-act="pr-show" aria-label="' + t('painel.promo.mostrar_nome', { nome: esc(x.name) }) + '" title="' + t('painel.promo.mostrar') + '">▶</button></li>';
    }).join('') + '</ul>';
    html += '<div class="row" style="margin-top:14px;align-items:center">' +
      '<label class="btn dark filebtn">' + t('painel.promo.carregar') + '<input type="file" id="prFile" accept="video/mp4,.mp4"></label>' +
      '<span class="hint">' + t('painel.promo.limite') + '</span><span class="msg" id="prUp" role="status"></span></div></div>';

    html += '<div>';
    if (!c) {
      html += '<div class="card"><p class="hint">' + t('painel.promo.escolha') + '</p></div>';
    } else {
      var vert = c.orientation === 'vertical';
      html += '<form class="card" id="prForm" autocomplete="off"><h2>' + t('painel.promo.texto') + '</h2><div class="stack">' +
        '<label class="field"><span>' + t('painel.promo.nome_lista') + '</span><input id="prName" maxlength="60" value="' + esc(c.name) + '"></label>' +
        '<div class="cols2"><label class="field"><span>' + t('painel.promo.etiqueta') + '</span><input id="prKicker" maxlength="40" value="' + esc(c.kicker) + '"></label>' +
        '<label class="field"><span>' + t('painel.promo.titulo') + '</span><input id="prHeadline" maxlength="60" value="' + esc(c.headline) + '"></label></div>' +
        '<label class="field"><span>' + t('painel.promo.linha') + '</span><input id="prLine" maxlength="120" value="' + esc(c.line) + '"></label>' +
        '<div class="row" style="align-items:flex-end"><label class="field grow"><span>' + t('painel.promo.link_qr') + '</span><input type="url" id="prLink" maxlength="300" placeholder="https://…" value="' + esc(c.link) + '"></label>' +
        '<label class="switch"><input type="checkbox" id="prQR"' + (c.show_qr ? ' checked' : '') + (c.link ? '' : ' disabled') + '><i></i>' + t('painel.promo.mostrar_qr') + '</label></div>' +
        '</div></form>' +
        '<div class="card" id="prPlay"><h2>' + t('painel.promo.reproducao') + '</h2><div class="stack">' +
        '<div class="row" style="align-items:center"><label class="switch"><input type="checkbox" id="prSound"' + (c.sound ? ' checked' : '') + '><i></i>' + t('painel.promo.som') + '</label>' +
        '<input type="range" id="prVol" min="0" max="100" step="5" value="' + esc(c.volume) + '" aria-label="' + t('painel.promo.volume') + '" class="grow"' + (c.sound ? '' : ' disabled') + '><b class="vol" id="prVolTxt">' + esc(c.volume) + '%</b></div>' +
        '<p class="hint">' + t('painel.promo.som_dica') + '</p>' +
        '<div><span class="label">' + t('painel.promo.no_fim') + '</span><div class="seg" role="group" aria-label="' + t('painel.promo.no_fim') + '">' +
          '<button type="button" data-end="back" aria-pressed="' + (c.end !== 'loop') + '">' + t('painel.promo.voltar') + '</button>' +
          '<button type="button" data-end="loop" aria-pressed="' + (c.end === 'loop') + '">' + t('painel.promo.repetir') + '</button></div></div>' +
        '<label class="switch"><input type="checkbox" id="prMini"' + (p.timeout_clip === c.id ? ' checked' : '') + (vert ? '' : ' disabled') + '><i></i>' + t('painel.promo.pequeno') + '</label>' +
        (vert ? '' : '<p class="hint" style="margin-top:-6px">' + t('painel.promo.so_vertical') + '</p>') +
        '<p class="msg" id="prMsg" role="status"></p></div></div>' +
        '<div class="row"><button class="btn primary big grow" type="button" data-act="pr-show" data-id="' + esc(c.id) + '">' + t('painel.promo.mostrar_botao', { nome: esc(c.name) }) + '</button></div>' +
        '<div class="row" style="margin-top:10px"><button class="btn danger small" type="button" data-act="pr-del">' + t('painel.promo.apagar') + '</button></div>';
    }
    html += '</div></div>';
    root.innerHTML = html;
    S.promoAir = undefined;
    renderPromoAir();
  }
  // "No ar" with the stop button, redrawn only when the clip on air changes, so typing is never cut.
  function renderPromoAir() {
    var el = $('#prAir'); if (!el) return;
    var air = promoOnAir(), key = air ? air.id : '';
    if (key === S.promoAir) return;
    S.promoAir = key;
    var ac = air && clipById(air.id);
    el.innerHTML = air ? '<div class="onscreen"><b>' + t('painel.stream.no_ar') + '</b><span>' + esc(ac ? ac.name : t('promo.nome_omissao')) + '</span><span style="flex:1"></span>' +
      '<button class="btn small" type="button" data-act="pr-stop">' + t('painel.promo.parar') + '</button></div>' : '';
  }

  function promoEvents() {
    var root = $('#promo');
    function msg(cls, text) { var m = $('#prMsg'); if (m) { m.className = 'msg ' + cls; m.textContent = text; } }
    function save() {
      var c = clipById(S.promoSel); if (!c) return Promise.resolve();
      var body = Object.assign({}, c, {
        name: $('#prName').value, kicker: $('#prKicker').value, headline: $('#prHeadline').value, line: $('#prLine').value,
        link: $('#prLink').value, show_qr: $('#prQR').checked, sound: $('#prSound').checked, volume: +$('#prVol').value
      });
      msg('', t('painel.a_guardar'));
      return api('PUT', '/api/promo/' + encodeURIComponent(c.id), body).then(function (r) {
        keepClip(r);
        // Show what the program kept (a link gets https://), without losing the field being typed in.
        var link = $('#prLink'); if (link && document.activeElement !== link) link.value = r.link;
        var qr = $('#prQR'); if (qr) { qr.disabled = !r.link; qr.checked = r.show_qr; }
        var name = root.querySelector('.clip.sel .who b'); if (name) name.textContent = r.name;
        msg('ok', t('painel.guardado'));
      }, function (err) { msg('err', err.message); });
    }
    function later() { clearTimeout(prTimer); prTimer = setTimeout(function () { prTimer = null; save(); }, 500); }
    // Save an edit still waiting, before anything that leaves this clip or puts one on air.
    function flush() {
      if (!prTimer) return Promise.resolve();
      clearTimeout(prTimer);
      prTimer = null;
      return save();
    }
    root.addEventListener('input', function (e) {
      var tx = e.target;
      if (tx.id === 'prVol') { $('#prVolTxt').textContent = tx.value + '%'; later(); return; }
      if (tx.id === 'prLink') { var qr = $('#prQR'); qr.disabled = !tx.value.trim(); if (!tx.value.trim()) qr.checked = false; }
      if (tx.closest('#prForm')) later();
    });
    root.addEventListener('change', function (e) {
      var tx = e.target;
      if (tx.id === 'prFile') { upload(tx.files[0]); tx.value = ''; return; }
      if (tx.id === 'prSound') { $('#prVol').disabled = !tx.checked; save(); return; }
      if (tx.id === 'prQR') { save(); return; }
      if (tx.id === 'prMini') {
        tx.disabled = true;
        api('PUT', '/api/promo', { timeout_clip: tx.checked ? S.promoSel : '' }).then(function (p) {
          S.promo.timeout_clip = p.timeout_clip; msg('ok', t('painel.guardado'));
        }, function (err) { tx.checked = !tx.checked; msg('err', err.message); }).then(function () { tx.disabled = false; });
      }
    });
    root.addEventListener('submit', function (e) { e.preventDefault(); save(); });
    root.addEventListener('click', function (e) {
      var b = e.target.closest('button'); if (!b) return;
      var li = b.closest('[data-clip]');
      if (b.dataset.end) {
        var c = clipById(S.promoSel);
        $all('[data-end]', root).forEach(function (x) { x.setAttribute('aria-pressed', x === b ? 'true' : 'false'); });
        c.end = b.dataset.end;
        save();
        return;
      }
      var act = b.dataset.act;
      if (act === 'pr-pick') { var pick = li.dataset.clip; flush().then(function () { S.promoSel = pick; renderPromo(); }); return; }
      if (act === 'pr-show') {
        var id = b.dataset.id || li.dataset.clip;
        b.disabled = true;
        // Save pending edits first, so the clip goes on air with the text on screen here.
        (id === S.promoSel && $('#prForm') ? (clearTimeout(prTimer), prTimer = null, save()) : flush()).then(function () {
          return api('POST', '/api/promo/' + encodeURIComponent(id) + '/show');
        }).then(null, showError).then(function () { b.disabled = false; });
        return;
      }
      if (act === 'pr-stop') { b.disabled = true; api('POST', '/api/promo/stop').then(null, showError); return; }
      if (act === 'pr-del') {
        var d = clipById(S.promoSel);
        confirmBox(t('painel.apagar_pergunta', { nome: d.name }), '<p>' + t('painel.promo.apagar_texto') + '</p>', { yes: t('painel.apagar'), danger: true }).then(function (ok) {
          if (!ok) return;
          api('DELETE', '/api/promo/' + encodeURIComponent(d.id)).then(function () { S.promoSel = null; return loadPromo(); }).then(renderPromo, showError);
        });
      }
    });
  }

  // XMLHttpRequest, not fetch, so the volunteer sees how far a big file has gone.
  function upload(file) {
    var out = $('#prUp');
    function say(cls, tx) { out.className = 'msg ' + cls; out.textContent = tx; }
    if (!file) return;
    if (!/\.mp4$/i.test(file.name)) return say('err', t('api.promo.tem_de_ser_mp4'));
    if (file.size > PROMO_MAX) return say('err', t('api.promo.grande'));
    var fd = new FormData();
    fd.append('file', file);
    if (MOCK) {
      return api('POST', '/api/promo', fd).then(function (c) { S.promoSel = c.id; return loadPromo(); }).then(renderPromo, function (err) { say('err', err.message); });
    }
    var x = new XMLHttpRequest();
    x.open('POST', '/api/promo');
    x.upload.onprogress = function (e) { if (e.lengthComputable) say('', t('painel.promo.a_carregar_pct', { pct: Math.round(e.loaded / e.total * 100) })); };
    x.onload = function () {
      var data = null; try { data = JSON.parse(x.responseText); } catch (e) {}
      if (x.status === 401) { askPin(data && data.error).then(function () { upload(file); }); return; }
      if (x.status !== 201) { say('err', (data && data.error) || t('painel.api.erro', { codigo: x.status })); return; }
      S.promoSel = data.id;
      loadPromo().then(function () { if (S.tab === 'promo') renderPromo(); });
    };
    x.onerror = function () { say('err', t('painel.api.sem_ligacao')); };
    say('', t('painel.promo.a_carregar_pct', { pct: 0 }));
    x.send(fd);
  }

  /* ================= 6. DEFINIÇÕES ================= */
  // From /i18n.js, so a list is whole from its first draw.
  function langOptions() {
    var cur = S.settings.lang || 'pt';
    return window.HS_LANGS.map(function (l) { return '<option value="' + esc(l.code) + '"' + (l.code === cur ? ' selected' : '') + '>' + esc(l.name) + '</option>'; }).join('');
  }

  // autoWords are the words of the "open at sign-in" switch on this system.
  function autoWords(os) {
    return os === 'darwin' ? { label: t('painel.definicoes.abrir_mac'), hint: t('painel.definicoes.abrir_mac_dica'), on: t('painel.definicoes.abre_mac'), off: t('painel.definicoes.nao_abre_mac') } :
      os === 'linux' ? { label: t('painel.definicoes.abrir_linux'), hint: t('painel.definicoes.abrir_linux_dica'), on: t('painel.definicoes.abre_linux'), off: t('painel.definicoes.nao_abre_linux') } :
      { label: t('painel.definicoes.abrir_windows'), hint: t('painel.definicoes.abrir_windows_dica'), on: t('painel.definicoes.abre_windows'), off: t('painel.definicoes.nao_abre_windows') };
  }

  function renderDefinicoes() {
    var root = $('#definicoes'), s = S.settings;
    if (!s) { root.innerHTML = '<p class="hint">' + t('painel.a_carregar') + '</p>'; return; }
    var o = s.obs || {};
    var url = (S.status && S.status.overlay_url) || (location.origin + '/overlay');
    var html = '';
    var fs = S.setup;
    if (fs) {
      html += '<div class="card"><h2>' + t('painel.inicio.titulo') + '</h2>' + (fs.done
        ? '<div class="row" style="align-items:center"><p class="grow">' + t('painel.definicoes.setup_concluida', { data: '<b>' + esc(longDate(fs.done)) + '</b>' }) + '</p>' +
          '<button class="btn" type="button" data-act="setup-review">' + t('painel.rever') + '</button></div>'
        : '<div class="row" style="align-items:center"><p class="hint grow">' + t('painel.definicoes.setup_dica') + '</p>' +
          '<button class="btn primary" type="button" data-act="setup-open">' + (Object.keys(fs.steps || {}).length ? t('painel.continuar') : t('painel.comecar')) + '</button></div>') + '</div>';
    }
    html += '<div class="card"><h2>' + t('painel.definicoes.idioma') + '</h2>' +
      '<p class="hint">' + t('painel.definicoes.idioma_dica') + '</p>' +
      '<div class="row" style="align-items:center"><select id="dLang" style="max-width:420px" aria-label="' + t('painel.definicoes.idioma') + '">' +
      langOptions() +
      '</select><span class="msg" role="status"></span></div></div>';
    html += '<div class="card"><h2>' + t('painel.atualizacao.titulo') + '</h2>' +
      '<div class="row" style="align-items:center"><label class="switch"><input type="checkbox" id="dUpdates"' + (s.update_check ? ' checked' : '') + '><i></i>' + t('painel.atualizacao.avisar') + '</label><span class="msg" role="status"></span></div>' +
      '<p class="hint">' + t('painel.atualizacao.avisar_dica') + '</p></div>';
    html += '<div class="card"><h2>' + t('painel.definicoes.obs') + '</h2>' +
      '<p class="hint">' + t('painel.definicoes.obs_dica') + '</p>' +
      '<div class="row" style="margin-top:12px;align-items:center"><button class="btn primary" type="button" data-act="obs-setup">' + t('painel.configurar_obs') + '</button><span class="msg" id="obsSetupMsg" role="status"></span></div>' +
      '<div id="obsResult">' + setupHtml(S.obsSetup) + '</div>' +
      '<div class="cols" style="margin-top:12px">' +
      '<label class="field"><span>' + t('painel.definicoes.enquadramento') + '</span><select id="dObsFit">' +
      '<option value="contain"' + (o.camera_fit !== 'fill' ? ' selected' : '') + '>' + t('painel.definicoes.imagem_inteira') + '</option>' +
      '<option value="fill"' + (o.camera_fit === 'fill' ? ' selected' : '') + '>' + t('painel.definicoes.encher') + '</option></select></label>' +
      '</div><p class="hint">' + t('painel.definicoes.enquadramento_dica') + '</p>' +
      '<div class="row" style="margin-top:12px"><button class="btn" data-act="obs-fit">' + t('painel.definicoes.ajustar') + '</button><span class="msg" id="dObsMsg"></span></div>' +
      (S.status && S.status.obs_app ?
        '<label class="switch" style="margin-top:12px"><input type="checkbox" id="dObsLaunch"' + (o.launch ? ' checked' : '') + '><i></i>' + t('painel.definicoes.abrir_obs') + '</label>' +
        '<p class="hint">' + t('painel.definicoes.abrir_obs_dica') + '</p>' +
        (S.status.obs_close ?
          '<label class="switch" style="margin-top:8px"><input type="checkbox" id="dObsClose"' + (o.close_on_exit ? ' checked' : '') + '><i></i>' + t('painel.definicoes.fechar_obs') + '</label>' +
          '<p class="hint">' + t('painel.definicoes.fechar_obs_dica') + '</p>' : '') : '') +
      '<details style="margin-top:12px"><summary class="hint">' + t('painel.definicoes.obs_mao') + '</summary>' +
      '<p class="hint">' + t('painel.definicoes.obs_mao_dica') + '</p>' +
      '<label class="switch"><input type="checkbox" id="dObsOn"' + (o.enabled ? ' checked' : '') + '><i></i>' + t('painel.definicoes.ligar_obs') + '</label>' +
      '<div class="cols" style="margin-top:8px">' +
      '<label class="field"><span>' + t('painel.definicoes.endereco') + '</span><input id="dObsHost" value="' + esc(o.host || '127.0.0.1') + '"></label>' +
      '<label class="field"><span>' + t('painel.definicoes.porta') + '</span><input id="dObsPort" inputmode="numeric" value="' + esc(o.port || 4455) + '"></label>' +
      '<label class="field"><span>' + t('painel.definicoes.palavra_passe') + '</span><input type="password" id="dObsPass" value="' + esc(o.password || '') + '" autocomplete="off"></label>' +
      '</div>' +
      '<div class="row" style="margin-top:12px"><button class="btn" data-act="obs-test">' + t('painel.definicoes.testar') + '</button><span class="msg" id="dObsTestMsg"></span></div>' +
      '<span class="label" style="margin-top:12px">' + t('painel.definicoes.endereco_grafismo') + '</span><div class="urlbox"><input id="dUrl" readonly value="' + esc(url) + '" aria-label="' + t('painel.definicoes.endereco_grafismo') + '">' +
      '<button class="btn dark" data-act="copy">' + t('painel.copiar') + '</button><span class="msg" style="align-self:center"></span></div>' +
      '<p class="hint">' + t('painel.definicoes.grafismo_mao') + '</p>' +
      '</details>' +
      '<details style="margin-top:12px"><summary class="hint">' + t('painel.definicoes.modo_antigo') + '</summary>' +
      '<p class="hint">' + t('painel.definicoes.modo_antigo_dica') + '</p><div class="cols">' +
      '<label class="field"><span>' + t('painel.definicoes.cena_jogo') + '</span><input id="dObsGame" value="' + esc(o.game_scene || 'Jogo') + '"></label>' +
      '<label class="field"><span>' + t('painel.definicoes.cena_desconto') + '</span><input id="dObsTimeout" value="' + esc(o.timeout_scene || '') + '" placeholder="' + t('painel.definicoes.em_branco') + '"></label>' +
      '</div></details></div>';
    // A list the server did not save stays as typed.
    if (!S.camRowsKeep) S.camRows = savedRows();
    S.camRowsKeep = false;
    html += '<div class="card" id="dCams">' + camCardHtml() + '</div>';

    html += '<div class="card"><h2>' + t('painel.destino.titulo') + '</h2>' + destHtml() + '</div>';
    html += '<div class="card" id="ytSetup">' + ytSetupHtml() + '</div>';

    html += '<div class="card"><h2>' + t('painel.definicoes.telemovel') + '</h2>' +
      '<p class="hint">' + t('painel.definicoes.telemovel_dica') + '</p>' +
      '<label class="switch"><input type="checkbox" id="dPhone"' + (s.phone_access ? ' checked' : '') + '><i></i>' + t('painel.definicoes.permitir_telemovel') + '</label>' +
      '<p class="hint" id="dPhoneLater"' + (S.status && S.status.lan_restart ? ' hidden' : '') + '>' + t('painel.definicoes.telemovel_depois') + '</p>' +
      '<div class="row" style="margin-top:8px"><label class="field" style="width:160px"><span>' + t('painel.definicoes.pin') + '</span><input id="dPin" inputmode="numeric" maxlength="4" value="' + esc(s.pin || '') + '" autocomplete="off"></label>' +
      '<div class="grow" id="dPhoneNet" role="status">' + phoneNetHtml() + '</div></div></div>';

    html += clubCard(s);

    html += lookCard(s.overlay || {}) +
      '<div class="card"><h2>' + t('painel.definicoes.grafismo') + '</h2>' +
      sponsorCornerFields(s.overlay || {}) +
      '<label class="switch" style="margin-top:16px"><input type="checkbox" id="dCredit"' + (s.credit !== false ? ' checked' : '') + '><i></i>' + t('painel.definicoes.credito') + '</label>' +
      '<p class="hint">' + t('painel.definicoes.credito_dica') + '</p></div>';

    html += '<div class="savebar"><button class="btn primary" data-act="save-settings">' + t('painel.definicoes.guardar') + '</button><span class="msg"></span></div>';

    html += '<div class="card" style="margin-top:16px"><h2>' + t('painel.topo.demo') + '</h2>' +
      '<p class="hint">' + t('painel.definicoes.demo_dica') + '</p>' +
      '<div class="row" style="align-items:center"><label class="switch"><input type="checkbox" id="setDemo"' + (S.state && S.state.demo ? ' checked' : '') + '><i></i>' + t('app.bandeja.demo') + '</label><span class="msg"></span></div>' +
      (S.status && S.status.version ? '<p class="hint" style="margin-top:12px">' + t('painel.definicoes.versao', { versao: esc(S.status.version), porta: esc(S.status.port) }) + '</p>' : '') +
      (S.status && S.status.data_dir ? '<p class="hint">' + t('painel.definicoes.dados_em', { pasta: '<code>' + esc(S.status.data_dir) + '</code>' }) + '</p>' : '') + '</div>';

    if (S.setup && S.setup.pc) {
      html += '<div class="card"><h2>' + t('painel.definicoes.copia') + '</h2>' +
        '<p class="hint">' + t('painel.definicoes.copia_dica') + '</p>' +
        '<div class="row" style="align-items:center;margin-top:12px"><a class="btn" id="dBackup" href="/api/system/backup" download>' + t('painel.definicoes.guardar_copia') + '</a>' +
        '<button class="btn quiet" type="button" data-help="ajuda-pc-novo">' + t('painel.ajuda.pc.titulo') + '</button></div></div>';
    }

    if (S.status && (S.status.shortcut || S.status.autostart)) {
      var aw = autoWords(S.status.os);
      html += '<div class="card"><h2>' + t('painel.definicoes.neste_pc') + '</h2>' +
        '<p class="hint">' + t('painel.definicoes.fechar_dica') + '</p>' +
        (S.status.shortcut ? '<div class="row" style="align-items:center;margin-top:12px"><button class="btn" id="dShortcut" data-act="shortcut">' + t('painel.definicoes.criar_atalho') + '</button><span class="msg"></span></div>' +
          (s.desktop_shortcut === 'created' ? '<p class="hint" style="margin-top:8px">' + t('painel.definicoes.atalho_criado') + '</p>' : '') : '') +
        (S.status.autostart ? '<div class="row" style="align-items:center;margin-top:12px"><label class="switch"><input type="checkbox" id="dAutostart"' + (s.start_with_windows ? ' checked' : '') + '><i></i>' + aw.label + '</label><span class="msg"></span></div>' +
          '<p class="hint">' + aw.hint + '</p>' : '') + '</div>';
    }
    root.innerHTML = html;
    fillCamLinks();
    startLook();
    if (o.enabled && !S.obsCams) loadObsCameras();
  }

  /* Club profile (settings.club): what the overlay shows for the home side, in the club's colours.
     SPORTS follows club.Sports in internal/club; basketball, futsal, handball, soccer and volleyball work so far. */
  var SPORTS = [['basketball', t('painel.desporto.basketball'), true], ['futsal', t('painel.desporto.futsal'), true], ['handball', t('painel.desporto.handball'), true],
    ['volleyball', t('painel.desporto.volleyball'), true], ['soccer', t('painel.desporto.soccer'), true]];
  var COUNTRIES = [['PT', t('painel.pais.pt')], ['ES', t('painel.pais.es')], ['FR', t('painel.pais.fr')], ['LU', t('painel.pais.lu')], ['CH', t('painel.pais.ch')],
    ['BR', t('painel.pais.br')], ['AO', t('painel.pais.ao')], ['CV', t('painel.pais.cv')], ['MZ', t('painel.pais.mz')]];
  // The FPB import is for Portuguese basketball clubs only.
  function anyBasketballGroup() {
    return (S.groups || []).some(function (g) { return g.id !== 'geral' && groupSport(g) === 'basketball'; });
  }
  function fpbFor(c) { c = c || {}; return (c.country || 'PT') === 'PT' && ((c.sport || 'basketball') === 'basketball' || anyBasketballGroup()); }
  function fpbForGroup(g) { return !!g && ((S.settings && S.settings.club && S.settings.club.country) || 'PT') === 'PT' && groupSport(g) === 'basketball'; }
  function fpbOffered() { return fpbFor(S.settings && S.settings.club); }
  // Every zone the browser knows, after "from the country"; the club's saved zone stays listed even if it doesn't.
  function zoneOptions(cur) {
    var all = (Intl.supportedValuesOf && Intl.supportedValuesOf('timeZone')) || [];
    if (cur && all.indexOf(cur) < 0) all = [cur].concat(all);
    // With no zone picked, the status names the country's.
    var auto = !cur && S.status && S.status.timezone ? t('painel.clube.fuso_pais_n', { fuso: S.status.timezone.replace(/_/g, ' ') }) : t('painel.clube.fuso_pais');
    return '<option value=""' + (cur ? '' : ' selected') + '>' + esc(auto) + '</option>' +
      all.map(function (z) { return '<option value="' + esc(z) + '"' + (z === cur ? ' selected' : '') + '>' + esc(z.replace(/_/g, ' ')) + '</option>'; }).join('');
  }
  function clubCard(s) {
    var c = s.club || {}, crest = c.crest || '/assets/crest.svg', country = c.country || 'PT';
    var countries = COUNTRIES.some(function (x) { return x[0] === country; }) ? COUNTRIES : COUNTRIES.concat([[country, country]]);
    function colour(id, label, v) {
      v = /^#[0-9a-f]{6}$/i.test(v || '') ? v.toLowerCase() : '#2f4b7c';
      return '<label class="field"><span>' + label + '</span><span class="colour"><input type="color" id="' + id + '" value="' + esc(v) + '">' +
        '<code id="' + id + 'Hex">' + esc(v.toUpperCase()) + '</code></span></label>';
    }
    return '<div class="card"><h2>' + t('painel.clube.titulo') + '</h2><div class="club">' +
      '<div><div class="crest-tile club-crest"><img id="dCrestImg" src="' + esc(crest) + '" alt="' + t('painel.clube.emblema_alt') + '"></div>' +
        '<div class="stack" style="margin-top:10px">' +
        '<label class="btn small filebtn" style="width:100%">' + t('painel.jogo.carregar_emblema') + '<input type="file" id="dCrestFile" accept="image/png,image/jpeg,image/svg+xml"></label>' +
        '<button class="btn quiet small" type="button" data-act="crest-remove" style="width:100%"' + (crest.indexOf('/media/') === 0 ? '' : ' hidden') + '>' + t('painel.clube.remover_emblema') + '</button>' +
        '<span class="msg" id="dCrestMsg" role="status"></span></div></div>' +
      '<div class="cols">' +
        '<label class="field"><span>' + t('painel.clube.nome') + '</span><input id="dHome" maxlength="12" value="' + esc(c.name || '') + '"></label>' +
        '<label class="field"><span>' + t('painel.jogo.sigla') + '</span><input id="dHomeShort" maxlength="4" value="' + esc(c.short || '') + '"></label>' +
        colour('dPrimary', t('painel.clube.cor_principal'), c.primary) +
        colour('dSecondary', t('painel.clube.cor_secundaria'), c.secondary || '#1c1a17') +
        '<label class="field"><span>' + t('painel.clube.modalidade') + '</span><select id="dSport">' + SPORTS.map(function (x) {
          return '<option value="' + x[0] + '"' + (x[2] ? '' : ' disabled') + ((c.sport || 'basketball') === x[0] ? ' selected' : '') + '>' + (x[2] ? x[1] : t('painel.clube.em_breve', { modalidade: x[1] })) + '</option>';
        }).join('') + '</select></label>' +
        '<label class="field"><span>' + t('painel.clube.pais') + '</span><select id="dCountry">' + countries.map(function (x) {
          return '<option value="' + esc(x[0]) + '"' + (x[0] === country ? ' selected' : '') + '>' + esc(x[1]) + '</option>';
        }).join('') + '</select></label>' +
        '<label class="field"><span>' + t('painel.clube.fuso') + '</span><select id="dTz">' + zoneOptions(c.timezone || '') + '</select></label>' +
      '</div></div>' +
      '<p class="hint" style="margin-top:12px">' + t('painel.clube.cores_dica') + '</p>' +
      '<div class="cols" style="margin-top:8px">' +
        '<label class="field"><span>Instagram</span><input id="dInsta" value="' + esc(s.instagram || '') + '" placeholder="@clube"></label>' +
        '<label class="field" data-fpb' + (fpbFor(c) ? '' : ' hidden') + '><span>' + t('painel.clube.nome_fpb') + '</span><input id="dClubSearch" value="' + esc(s.club_search || '') + '" placeholder="' + t('painel.clube.nome_fpb_ex') + '"></label>' +
        '<label class="field" data-fpb' + (fpbFor(c) ? '' : ' hidden') + '><span>' + t('painel.clube.endereco_fpb') + '</span><input type="url" id="dFpb" value="' + esc(s.fpb_base_url || '') + '"></label>' +
      '</div><label class="switch" style="margin-top:8px"><input type="checkbox" id="dAuto"' + (s.auto_screens ? ' checked' : '') + '><i></i>' + t('painel.clube.ecras_auto') + '</label></div>';
  }
  function setCrest(c) {
    S.settings.club = Object.assign({}, S.settings.club, { crest: c.crest });
    $('#dCrestImg').src = c.crest;
    $('[data-act="crest-remove"]').hidden = c.crest.indexOf('/media/') !== 0;
  }

  /* YouTube: the program's own login to the club's channel (set up once, on the PC). */
  /* Where OBS sends the picture: the YouTube stream the program manages, or a custom RTMP server.
     Drawn in Definições and in the setup's destination step; PUT /api/stream saves it. */
  function streamDest() { return (S.settings && S.settings.stream) || {}; }
  function destHtml() {
    var d = streamDest(), rt = d.service === 'rtmp', off = S.setup && !S.setup.pc ? ' disabled' : '';
    var opt = function (v, on, label, hint) {
      return '<label><input type="radio" name="dest" value="' + v + '"' + (on ? ' checked' : '') + off + '><span><b>' + label + '</b><small>' + hint + '</small></span></label>';
    };
    return '<div data-dest><p class="hint">' + t('painel.destino.texto') + '</p><div class="cx-in">' +
      opt('youtube', !rt, 'YouTube', t('painel.destino.youtube_dica')) + opt('rtmp', rt, t('painel.destino.rtmp'), t('painel.destino.rtmp_dica')) + '</div>' +
      '<div class="cols" data-rtmp' + (rt ? '' : ' hidden') + '>' +
        '<label class="field"><span>' + t('painel.destino.servidor') + '</span><input data-f="server" placeholder="rtmp://" value="' + esc(d.server || '') + '"' + off + '></label>' +
        '<label class="field"><span>' + t('painel.destino.chave') + '</span><input type="password" data-f="key" autocomplete="off" value="' + esc(d.key || '') + '"' + off + '></label></div>' +
      (off ? '' : '<div class="row" style="margin-top:12px;align-items:center"><button class="btn" type="button" data-act="dest-save">' + t('painel.destino.guardar') + '</button><span class="msg" role="status"></span></div>') +
      '</div>';
  }
  function destEvents() {
    var main = $('main');
    main.addEventListener('change', function (e) {
      var box = e.target.closest('[data-dest]');
      if (box && e.target.name === 'dest') box.querySelector('[data-rtmp]').hidden = e.target.value !== 'rtmp';
    });
    main.addEventListener('click', function (e) {
      var b = e.target.closest('[data-act="dest-save"]'); if (!b) return;
      var box = b.closest('[data-dest]'), msg = b.parentNode.querySelector('.msg'), pick = box.querySelector('input[name="dest"]:checked');
      var body = { service: pick ? pick.value : 'youtube', server: box.querySelector('[data-f="server"]').value, key: box.querySelector('[data-f="key"]').value };
      b.disabled = true; msg.className = 'msg'; msg.textContent = '';
      api('PUT', '/api/stream', body).then(function (r) {
        S.settings.stream = r.stream;
        var o = r.obs;
        msg.className = 'msg ' + (o && o.result === 'failed' ? 'err' : 'ok');
        msg.textContent = o ? o.detail : t('painel.marcar.guardado');
        if (S.tab === 'inicio') { renderWzBody(); refreshInicio(true); }
      }, function (err) { msg.className = 'msg err'; msg.textContent = err.message; })
        .then(function () { b.disabled = false; });
    });
  }

  function ytSetupHtml(bare) {
    var y = S.yt || (S.status && S.status.youtube);
    var html = bare ? '' : '<h2>YouTube</h2>';
    if (!y) return html + '<p class="hint">' + t('painel.a_carregar') + '</p>';
    if (y.connected) {
      var ch = y.channel || {};
      html += '<div class="yt-channel">' + (ch.thumbnail ? '<img src="' + esc(ch.thumbnail) + '" alt="" width="48" height="48" onerror="this.remove()">' : '') +
        '<p><span class="hint">' + t('painel.yt.ligado_como') + '</span><b>' + esc(ch.title || t('painel.yt.canal')) + '</b></p></div>';
      html += y.expired ? '<p class="alert">' + t('painel.yt.expirou') + '</p>' :
        '<p class="hint">' + t('painel.yt.ligado_dica') + '</p>';
      if (y.error && !y.expired) html += '<p class="msg err">' + esc(y.error) + '</p>';
      if (!y.setup) return html + '<p class="hint">' + t('painel.yt.so_no_pc') + '</p>';
      return html + '<div class="row" style="margin-top:12px;align-items:center">' +
        (y.expired ? '<button class="btn primary" type="button" data-act="yt-connect">' + t('painel.definicoes.ligar_yt') + '</button>' : '') +
        '<button class="btn danger" type="button" data-act="yt-disconnect">' + t('painel.desligar') + '</button><span class="msg" id="ytMsg" role="status"></span></div>';
    }
    if (!y.setup) return html + '<p class="hint">' + t('painel.yt.ainda_nao') + '</p>';
    if (!ytOwnShown()) {
      // Which account to use comes before the button: it decides whether the login works.
      html += '<p>' + t('painel.wz.yt_builtin') + '</p>' +
        '<p class="hint" style="margin-top:8px">' + t('painel.wz.yt_conta') + '</p>' +
        '<div class="row" style="margin-top:12px;align-items:center">' +
        '<button class="btn primary" type="button" data-act="yt-connect"' + (y.connecting ? ' disabled' : '') + '>' + t('painel.definicoes.ligar_yt') + '</button>' +
        '<span class="msg" id="ytMsg" role="status"></span></div>';
    } else {
      html += (y.builtin ? '<p class="hint">' + t('painel.yt.proprio_dica') + '</p>' : '') +
        (bare ? '' : '<p class="hint">' + t('painel.yt.cole') + '</p>') +
        '<div class="cols" style="margin-top:12px">' +
        '<label class="field"><span>' + t('painel.yt.id') + '</span><input id="ytId" autocomplete="off" spellcheck="false" value="' + esc(y.client_id || '') + '" placeholder="…apps.googleusercontent.com"></label>' +
        '<label class="field"><span>' + t('painel.yt.segredo') + '</span><input type="password" id="ytSecret" autocomplete="off" value="" placeholder="' + (y.has_secret ? t('painel.yt.segredo_guardado') : '') + '"></label>' +
        '</div><div class="row" style="margin-top:12px;align-items:center">' +
        '<button class="btn" type="button" data-act="yt-save">' + t('painel.guardar') + '</button>' +
        '<button class="btn primary" type="button" data-act="yt-connect"' + (y.configured && y.use === 'own' && !y.connecting ? '' : ' disabled') + '>' + t('painel.definicoes.ligar_yt') + '</button>' +
        (y.builtin ? '<button class="btn quiet" type="button" data-act="yt-builtin">' + t('painel.yt.usar_hallstream') + '</button>' : '') +
        '<span class="msg" id="ytMsg" role="status"></span></div>';
    }
    if (y.connecting) html += '<p class="hint" style="margin-top:8px">' + t('painel.yt.a_espera') +
      (S.ytAuth ? ' <a href="' + esc(S.ytAuth) + '" target="_blank" rel="noopener">' + t('painel.yt.abrir') + '</a>' : '') + '</p>';
    else if (y.error) html += '<p class="msg err" style="margin-top:8px">' + esc(y.error) + '</p>';
    if (!ytOwnShown()) {
      html += '<div class="row" style="margin-top:12px"><button class="btn quiet" type="button" data-act="yt-own">' + t('painel.yt.usar_proprio') + '</button></div>';
    } else if (!bare) {
      html += '<p class="hint" style="margin-top:12px">' + t('painel.wz.yt_conta') + '</p>'; // the wizard says it below the box
    }
    return html;
  }
  // The club's own client fields show on a build without the built-in client,
  // when the club picked its own, or while it is opening them (S.ytOwnOpen).
  function ytOwnShown() {
    var y = S.yt || (S.status && S.status.youtube) || {};
    return !y.builtin || y.use === 'own' || !!S.ytOwnOpen;
  }
  function renderYtSetup() { var el = $('#ytSetup'); if (el) el.innerHTML = ytSetupHtml(!!el.dataset.bare); }
  function loadYt() {
    return api('GET', '/api/youtube').then(function (y) {
      S.yt = y; if (S.status) S.status.youtube = y;
      if (!y || !y.connecting) S.ytAuth = '';
      renderYtSetup(); renderChips(); refreshInicio();
      clearTimeout(S.ytTimer);
      // After the login the program still reads the channel and sets up OBS.
      if (y && (y.connecting || S.ytWas && y.connected && !y.stream_ready && !y.error && (S.ytTries = (S.ytTries || 0) + 1) < 15)) S.ytTimer = setTimeout(loadYt, 2000);
      else if (S.ytWas && y && y.connected) { S.ytWas = false; S.ytTries = 0; loadStream(); }
      return y;
    }, function () {});
  }
  function ytEvents(root) {
    root.addEventListener('click', function (e) {
      var b = e.target.closest('[data-act^="yt-"]'); if (!b) return;
      var msg = $('#ytMsg');
      function say(cls, tx) { if (msg) { msg.className = 'msg ' + cls; msg.textContent = tx; } }
      // The step's text around the box changes with the client, so the wizard redraws too.
      function redraw() { renderYtSetup(); if (S.tab === 'inicio') renderWzBody(); }
      if (b.dataset.act === 'yt-own') {
        S.ytOwnOpen = true; redraw();
        var id = $('#ytId'); if (id) id.focus();
      } else if (b.dataset.act === 'yt-builtin') {
        S.ytOwnOpen = false;
        if ((S.yt || {}).use !== 'own') { redraw(); return; }
        b.disabled = true;
        api('PUT', '/api/youtube/client', { use: 'builtin' }).then(function (y) { S.yt = y; redraw(); },
          function (err) { b.disabled = false; say('err', err.message); });
      } else if (b.dataset.act === 'yt-save') {
        b.disabled = true; say('', t('painel.a_guardar'));
        api('PUT', '/api/youtube/client', { use: 'own', client_id: $('#ytId').value.trim(), client_secret: $('#ytSecret').value.trim() })
          .then(function (y) {
            S.yt = y; S.ytOwnOpen = false; redraw();
            var m = $('#ytMsg'); if (m) { m.className = 'msg ok'; m.textContent = t('painel.guardado'); }
          }, function (err) { b.disabled = false; say('err', err.message); });
      } else if (b.dataset.act === 'yt-connect') {
        // Opened now, while the click counts, so the browser doesn't block it.
        // No tab (the app's own window, or a blocked popup): the program opens it.
        var win = window.open('', '_blank');
        b.disabled = true; say('', t('painel.yt.a_abrir'));
        var n = S.ytSeq = (S.ytSeq || 0) + 1;
        S.ytAuth = '';
        api('POST', '/api/youtube/connect', { open: !win }).then(function (r) {
          if (win) win.location.href = r.auth_url;
          else { say('', ''); if (n === S.ytSeq) S.ytAuth = r.auth_url; }
          S.ytWas = true;
          return loadYt();
        }, function (err) { if (win) win.close(); b.disabled = false; say('err', err.message); });
      } else if (b.dataset.act === 'yt-disconnect') {
        confirmBox(t('painel.yt.desligar_pergunta'), '<p>' + t('painel.yt.desligar_texto') + '</p>' +
          '<p>' + t('painel.yt.desligar_texto2') + '</p>',
        { yes: t('painel.desligar'), danger: true }).then(function (yes) {
          if (!yes) return;
          b.disabled = true;
          api('POST', '/api/youtube/disconnect', {}).then(function (y) { S.yt = y; renderYtSetup(); renderChips(); loadStream(); },
            function (err) { b.disabled = false; say('err', err.message); });
        });
      }
    });
  }

  // Aparência no ar: the on-air style and setup, with a live preview. The preview gets each change
  // straight away (overlay.js look()); the air gets it on Guardar.
  var LOOK = {
    styles: ['classico', 'lombada', 'cor', 'placa', 'pavilhao'],
    bugs: ['top-left', 'top-center', 'top-right', 'bottom-left', 'bottom-center', 'bottom-right'],
    sides: ['left', 'center', 'right'],
    accents: { gold: '#D6BD2F', white: '#F2F1EC', orange: '#F5A23A', lime: '#C3D93B', cyan: '#62CDE3' },
    hide: ['fouls', 'shot', 'strip']
  };
  function lookCard(ov) {
    var style = LOOK.styles.indexOf(ov.style) >= 0 ? ov.style : 'classico';
    var bug = LOOK.bugs.indexOf(ov.bug_position) >= 0 ? ov.bug_position : 'top-left';
    var side = LOOK.sides.indexOf(ov.lower_third) >= 0 ? ov.lower_third : 'left';
    var accent = LOOK.accents[ov.accent] ? ov.accent : 'gold';
    var hide = ov.hide || [];
    var L = {
      ver_marcador: t('painel.aparencia.ver.marcador'), ver_rodape: t('painel.aparencia.ver.rodape'), ver_final: t('painel.aparencia.ver.final'),
      classico: t('painel.aparencia.estilo.classico'), classico_dica: t('painel.aparencia.estilo.classico_dica'),
      lombada: t('painel.aparencia.estilo.lombada'), lombada_dica: t('painel.aparencia.estilo.lombada_dica'),
      cor: t('painel.aparencia.estilo.cor'), cor_dica: t('painel.aparencia.estilo.cor_dica'),
      placa: t('painel.aparencia.estilo.placa'), placa_dica: t('painel.aparencia.estilo.placa_dica'),
      pavilhao: t('painel.aparencia.estilo.pavilhao'), pavilhao_dica: t('painel.aparencia.estilo.pavilhao_dica'),
      'top-left': t('painel.aparencia.canto.cima_esquerda'), 'top-center': t('painel.aparencia.canto.cima_centro'),
      'top-right': t('painel.aparencia.canto.cima_direita'), 'bottom-left': t('painel.aparencia.canto.baixo_esquerda'),
      'bottom-center': t('painel.aparencia.canto.baixo_centro'), 'bottom-right': t('painel.aparencia.canto.baixo_direita'),
      left: t('painel.aparencia.lado.esquerda'), center: t('painel.aparencia.lado.centro'), right: t('painel.aparencia.lado.direita'),
      gold: t('painel.aparencia.destaque.ouro'), white: t('painel.aparencia.destaque.branco'), orange: t('painel.aparencia.destaque.laranja'),
      lime: t('painel.aparencia.destaque.lima'), cyan: t('painel.aparencia.destaque.ciano'),
      fouls: t('painel.aparencia.mostrar.faltas'), shot: t('painel.aparencia.mostrar.relogio_24'), strip: t('painel.aparencia.mostrar.faixa')
    };
    var radio = function (name, value, on, label, extra) {
      return '<label class="opt"><input type="radio" name="' + name + '" value="' + value + '"' + (on ? ' checked' : '') + '>' + label + (extra || '') + '</label>';
    };
    var html = '<div class="card aparencia"><h2>' + t('painel.aparencia.titulo') + '</h2>' +
      '<p class="hint">' + t('painel.aparencia.dica') + '</p>' +
      '<div class="ap-grid"><div class="ap-ver">' +
        '<div class="preview" id="lookPreview"><iframe id="lookFrame" title="' + t('painel.ecras.previsualizacao_titulo') + '" tabindex="-1"></iframe></div>' +
        '<div class="seg" role="group" aria-label="' + t('painel.aparencia.ver') + '" id="lookView">' +
          ['marcador', 'rodape', 'final'].map(function (v, i) {
            return '<button type="button" data-view="' + v + '" aria-pressed="' + (i === 1) + '">' + L['ver_' + v] + '</button>';
          }).join('') + '</div></div>' +
      '<div class="ap-form">' +
        '<fieldset class="ap-estilos"><legend>' + t('painel.aparencia.estilo') + '</legend>' +
          LOOK.styles.map(function (k) {
            return radio('dStyle', k, k === style, '<b>' + L[k] + '</b>', '<small>' + L[k + '_dica'] + '</small>');
          }).join('') + '</fieldset>' +
        '<fieldset><legend>' + t('painel.definicoes.posicao') + '</legend>' +
          '<div class="cantos">' + LOOK.bugs.map(function (k) {
            return '<label><input type="radio" name="dBugPos" value="' + k + '"' + (k === bug ? ' checked' : '') + ' aria-label="' + L[k] + '"><i></i></label>';
          }).join('') + '</div></fieldset>' +
        '<fieldset><legend>' + t('painel.aparencia.rodape') + '</legend><div class="opts">' +
          LOOK.sides.map(function (k) { return radio('dLtSide', k, k === side, L[k]); }).join('') +
          '</div><p class="hint">' + t('painel.aparencia.rodape_dica') + '</p></fieldset>' +
        '<label class="field"><span>' + t('painel.aparencia.tamanho') + ' <output id="dScaleOut">' + (ov.scale || 100) + ' %</output></span>' +
          '<input type="range" id="dScale" min="85" max="125" step="5" value="' + (ov.scale || 100) + '"></label>' +
        '<label class="field"><span>' + t('painel.aparencia.margem') + ' <output id="dMarginOut">' + (ov.margin || 64) + ' px</output></span>' +
          '<input type="range" id="dMargin" min="32" max="96" step="8" value="' + (ov.margin || 64) + '"></label>' +
        '<p class="hint">' + t('painel.aparencia.margem_dica') + '</p>' +
        '<fieldset><legend>' + t('painel.aparencia.destaque') + '</legend><div class="opts amostras">' +
          Object.keys(LOOK.accents).map(function (k) {
            return radio('dAccent', k, k === accent, '<i style="background:' + LOOK.accents[k] + '"></i>' + L[k]);
          }).join('') + '</div><p class="hint">' + t('painel.aparencia.destaque_dica') + '</p></fieldset>' +
        '<fieldset><legend>' + t('painel.aparencia.adversario') + '</legend><div class="opts">' +
          radio('dAway', 'own', ov.away_color !== 'neutral', t('painel.aparencia.adversario.dele')) +
          radio('dAway', 'neutral', ov.away_color === 'neutral', t('painel.aparencia.adversario.cinzento')) + '</div></fieldset>' +
        '<fieldset><legend>' + t('painel.aparencia.mostrar') + '</legend>' +
          LOOK.hide.map(function (k) {
            return '<label class="switch"><input type="checkbox" data-show="' + k + '"' + (hide.indexOf(k) < 0 ? ' checked' : '') + '><i></i>' + L[k] + '</label>';
          }).join('') + '</fieldset>' +
        '<fieldset><legend>' + t('painel.aparencia.foto') + '</legend>' +
          '<p class="hint">' + t('painel.aparencia.foto_dica') + '</p>' +
          '<div class="row" style="align-items:center">' +
          '<label class="btn small filebtn">' + t('painel.aparencia.foto.escolher') + '<input type="file" id="dHallFile" accept="image/png,image/jpeg"></label>' +
          '<button class="btn quiet small" type="button" data-act="hall-remove"' + (ov.photo ? '' : ' hidden') + '>' + t('painel.aparencia.foto.tirar') + '</button>' +
          '<span class="msg" id="dHallMsg" role="status"></span></div></fieldset>' +
      '</div></div></div>';
    return html;
  }
  // The setup as the form has it now, in the overlay's query words.
  function lookForm() {
    var val = function (n) { var el = $('input[name="' + n + '"]:checked'); return el ? el.value : ''; };
    return {
      style: val('dStyle'), bug: val('dBugPos'), lt: val('dLtSide'), accent: val('dAccent'), away: val('dAway'),
      scale: $('#dScale').value, margin: $('#dMargin').value,
      hide: LOOK.hide.filter(function (k) { var c = $('[data-show="' + k + '"]'); return c && !c.checked; })
    };
  }
  function lookView() {
    var b = $('#lookView [aria-pressed="true"]');
    return b ? b.dataset.view : 'rodape';
  }
  function lookSrc() {
    var v = lookView();
    var base = MOCK ? '/overlay/index.html' : '/overlay';
    return base + '?painel=1&anim=0&screen=' + (v === 'final' ? 'final' : 'marcador') + (v === 'rodape' ? '&rodape=1' : '');
  }
  function postLook() {
    var fr = $('#lookFrame'); if (!fr || !fr.contentWindow) return;
    var f = lookForm();
    var qs = 'style=' + f.style + '&bug=' + f.bug + '&lt=' + f.lt + '&accent=' + f.accent + '&scale=' + f.scale + '&margin=' + f.margin + '&away=' + f.away + '&hide=' + f.hide.join(',');
    fr.contentWindow.postMessage({ look: qs }, location.origin);
    $('#dScaleOut').textContent = f.scale + ' %';
    $('#dMarginOut').textContent = f.margin + ' px';
  }
  function fitLook() {
    var box = $('#lookPreview'), fr = $('#lookFrame');
    if (box && fr) fr.style.transform = 'scale(' + (box.clientWidth / 1920) + ')';
  }
  function startLook() {
    var fr = $('#lookFrame'); if (!fr) return;
    fr.addEventListener('load', postLook);
    fr.src = lookSrc();
    fitLook();
  }
  function setHall(ov) {
    S.settings.overlay = Object.assign({}, S.settings.overlay, { photo: ov.photo });
    $('[data-act="hall-remove"]').hidden = !ov.photo;
    var fr = $('#lookFrame'); if (fr) fr.src = lookSrc(); // the photo comes with the state
  }

  // Sponsor corner on the scoreboard: on by default, every 4 minutes.
  function sponsorCornerFields(ov) {
    return '<label class="switch" style="margin-top:16px"><input type="checkbox" id="dCorner"' + (ov.sponsor_corner !== false ? ' checked' : '') + '><i></i>' + t('painel.canto.ligar') + '</label>' +
      '<div class="row" style="margin-top:8px"><label class="field" style="width:280px;max-width:100%"><span>' + t('painel.canto.minutos') + '</span>' +
      '<input id="dCornerEvery" type="number" inputmode="numeric" min="1" max="30" value="' + esc(ov.sponsor_every || 4) + '"></label></div>' +
      '<p class="hint">' + t('painel.canto.dica') + '</p>';
  }

  // The time-out camera's options; a saved camera that is gone stays chosen, so a save keeps it.
  // While the list has changes they are the saved cameras, named by their source rather than a number the rows no longer match.
  function tcamOptions(cams, cur, changed) {
    var opt = function (v, label) { return '<option value="' + v + '"' + (v === cur ? ' selected' : '') + '>' + esc(label) + '</option>'; };
    var html = opt(0, t('painel.definicoes.desconto_nenhuma')) + cams.map(function (c, i) {
      return opt(i + 1, c.label || (changed && c.source) || t('painel.camaras.camara', { n: i + 1 }));
    }).join('');
    return cur > cams.length ? html + opt(cur, t('painel.definicoes.desconto_sem_camara', { n: cur })) : html;
  }

  /* Definições > Câmaras: the camera list, sent through Configurar OBS. A row is { choice, label, was }:
     choice is a camera choice value ("vdo:<id>" for a saved phone), was the saved camera it came from, 0 for a new one. */
  var MOCK_QR = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 29 29"><rect width="29" height="29" fill="#fff"/>' +
    '<path fill="#14060A" d="M4 4h7v7H4zM18 4h7v7h-7zM4 18h7v7H4zM13 13h3v3h-3zM19 19h5v5h-5z"/></svg>');
  // A saved phone camera's row names it by its source; the server keeps its stream id while the source stays.
  function savedRows() {
    var o = (S.settings && S.settings.obs) || {};
    var cams = o.cameras && o.cameras.length ? o.cameras.slice(0, MAX_CAMS) : [{ source: o.camera_source || '' }];
    return cams.map(function (c, i) {
      return { choice: c.source ? 'source:' + c.source : '', label: c.label || '', was: i + 1, show: !c.clean };
    });
  }
  // The choice value of the saved phone camera the row came from, while the row still picks it; else "".
  function savedPhone(row) {
    var c = row.was && ((S.settings.obs || {}).cameras || [])[row.was - 1];
    return c && c.has_vdo && c.source && row.choice === 'source:' + c.source ? row.choice : '';
  }
  // The cameras OBS has, the devices it could add, and a phone (tel: the saved phone's value, else "vdo" for a new one);
  // "" lets the program pick camera 1 (DroidCam first).
  function camRowOptions(cur, n, tel) {
    var found = cur === tel, adds = '', html = '';
    var opt = function (v, label) { if (v === cur) found = true; return '<option value="' + esc(v) + '"' + (v === cur ? ' selected' : '') + '>' + esc(label) + '</option>'; };
    if (n === 1) html += opt('', t('painel.camara.automatica'));
    else if (!cur) { html += '<option value="" selected disabled>' + t('painel.camaras.escolha') + '</option>'; found = true; }
    (S.obsCams || []).forEach(function (c) {
      if (c.value === tel) return;
      if (c.type === 'source') html += opt(c.value, c.label); else adds += opt(c.value, c.label);
    });
    if (/^source:/.test(cur) && !found) html += opt(cur, S.obsCams ? t('painel.camara.fora_obs', { camara: cur.slice(7) }) : cur.slice(7));
    if (adds) html += '<optgroup label="' + t('painel.camara.juntar') + '">' + adds + '</optgroup>';
    return html + opt(tel, t('painel.camaras.telemovel'));
  }
  // A saved phone camera's QR code and push link. Both come from routes behind the PIN, never from the settings:
  // the link is the secret. S.qrVer changes after each setup, so the image is fetched again.
  function phoneHtml(was, n, idp) {
    var qr = MOCK ? MOCK_QR : '/api/obs/cameras/' + was + '/qr.svg?v=' + S.qrVer;
    return '<div class="cx-qr"><img src="' + qr + '" width="148" height="148" alt="' + esc(t('painel.camaras.qr_alt', { n: n })) + '"><p class="hint">' + t('painel.camaras.qr_dica') + '</p></div>' +
      '<p class="hint cam-link-dica">' + t('painel.camaras.link_dica') + '</p>' +
      '<div class="urlbox"><input id="' + idp + 'Link' + n + '" data-cam-link="' + was + '" readonly value="' + esc(S.camLinks[was] || '') + '" aria-label="' + esc(t('painel.camaras.link', { n: n })) + '">' +
      '<button class="btn dark" type="button" data-act="cam-copy">' + t('painel.copiar') + '</button><span class="msg" style="align-self:center"></span></div>';
  }
  // Fills each phone link box drawn empty; one request per camera at a time.
  function fillCamLinks() {
    $all('[data-cam-link]').forEach(function (el) {
      var was = el.dataset.camLink, ver = S.qrVer;
      if (el.value || S.camLinkWait === was + ':' + ver) return;
      if (S.camLinks[was]) { el.value = S.camLinks[was]; return; }
      S.camLinkWait = was + ':' + ver;
      api('GET', '/api/obs/cameras/' + was + '/link').then(function (r) {
        if (ver !== S.qrVer) return;
        S.camLinks[was] = r.link;
        $all('[data-cam-link="' + was + '"]').forEach(function (x) { x.value = r.link; });
      }, function () {}).then(function () { if (S.camLinkWait === was + ':' + ver) S.camLinkWait = ''; });
    });
  }
  function camRowHtml(row, n, idp, removable) {
    var name = row.label || t('painel.camaras.camara', { n: n }), phone = savedPhone(row), tel = phone || 'vdo';
    return '<div class="cam-row">' +
      '<div class="cam-row-head"><h3>' + t('painel.camaras.camara', { n: n }) + '</h3>' +
      (removable ? '<button class="btn quiet small" type="button" data-act="cam-remove" aria-label="' + esc(t('painel.camaras.tirar_nome', { camara: name })) + '">' + t('painel.camaras.tirar') + '</button>' : '') + '</div>' +
      '<div class="cols">' +
      '<label class="field"><span>' + t('painel.camaras.fonte') + '</span><select id="' + idp + n + '" data-cam-choice>' + camRowOptions(row.choice, n, tel) + '</select></label>' +
      '<label class="field"><span>' + t('painel.camaras.nome') + '</span><input id="' + idp + 'Nome' + n + '" data-cam-label maxlength="24" value="' + esc(row.label) + '" placeholder="' + esc(t('painel.camaras.camara', { n: n })) + '"></label>' +
      '</div>' +
      (idp === 'dCam' ? '<label class="switch"><input type="checkbox" id="' + idp + 'Show' + n + '" data-cam-show' + (row.show !== false ? ' checked' : '') + '><i></i>' + t('painel.camaras.mostrar_marcador') + '</label>' +
        '<p class="hint">' + t('painel.camaras.mostrar_marcador_dica') + '</p>' : '') +
      (row.choice === tel ? '<p class="hint cam-net">' + t('painel.camaras.internet') + '</p>' +
        (phone ? phoneHtml(row.was, n, idp) : '<p class="hint">' + t('painel.camaras.guarde_qr') + '</p>') : '') +
      '</div>';
  }
  function camCardHtml() {
    var rows = S.camRows, o = S.settings.obs || {}, saved = (o.cameras || []).slice(0, MAX_CAMS);
    // The time-out camera's options are the saved cameras, so it waits while the list has changes.
    var changed = JSON.stringify(rows.map(function (r) { return [r.choice, r.was]; })) !== JSON.stringify(savedRows().map(function (r) { return [r.choice, r.was]; }));
    return '<h2>' + t('painel.camaras.titulo') + '</h2><p class="hint">' + t('painel.camaras.dica') + '</p>' +
      '<div class="cam-rows">' + rows.map(function (r, i) { return camRowHtml(r, i + 1, 'dCam', rows.length > 1); }).join('') + '</div>' +
      (rows.length < MAX_CAMS ? '<button class="btn quiet small cam-add" type="button" data-act="cam-add">' + t('painel.camaras.adicionar') + '</button>' : '<p class="hint">' + t('painel.camaras.maximo') + '</p>') +
      (saved.length > 1 ? scamHtml('dObsTcam', t('painel.definicoes.desconto_camara'), changed ? t('painel.camaras.desconto_guarde') : t('painel.definicoes.desconto_dica'), saved, o.timeout_camera || 0, changed) +
        scamHtml('dObsNcam', t('painel.definicoes.nada_camara'), changed ? t('painel.camaras.nada_guarde') : t('painel.definicoes.nada_dica'), saved, (o.screen_cameras || {}).nada || 0, changed) : '') +
      '<div class="row" style="margin-top:20px;align-items:center"><button class="btn primary" type="button" data-act="cam-save">' + t('painel.camaras.guardar') + '</button>' +
      '<span class="msg" id="camSetupMsg" role="status"></span></div>' +
      '<p class="hint">' + t('painel.camaras.guia') + '</p>';
  }
  // A screen's camera: a select of the saved cameras, disabled while the list has changes.
  function scamHtml(id, label, hint, saved, cur, changed) {
    return '<label class="field cam-tcam" id="' + id + 'Field"><span>' + label + '</span><select id="' + id + '"' + (changed ? ' disabled' : '') + '>' +
      tcamOptions(saved, cur, changed) + '</select></label><p class="hint cam-tcam-dica">' + hint + '</p>';
  }
  function readCamRows(root, rows) {
    $all('.cam-row', root).forEach(function (el, i) {
      if (!rows[i]) return;
      rows[i].choice = el.querySelector('[data-cam-choice]').value;
      rows[i].label = el.querySelector('[data-cam-label]').value;
      var sw = el.querySelector('[data-cam-show]');
      if (sw) rows[i].show = sw.checked;
    });
  }
  // Draws the card again from S.camRows, keeping the screen cameras picked and the focus; a redraw with no focus to give keeps the message.
  function drawCams(focus) {
    var card = $('#dCams'); if (!card) return;
    var tc = $('#dObsTcam'), tv = tc && tc.value, nc = $('#dObsNcam'), nv = nc && nc.value, a = document.activeElement, said = !focus && $('#camSetupMsg').outerHTML;
    if (!focus && a && a.id && card.contains(a)) focus = '#' + a.id;
    card.innerHTML = camCardHtml();
    fillCamLinks();
    if (tv && $('#dObsTcam')) $('#dObsTcam').value = tv;
    if (nv && $('#dObsNcam')) $('#dObsNcam').value = nv;
    if (said) $('#camSetupMsg').outerHTML = said;
    var f = focus && $(focus); if (f) f.focus();
  }
  // The list as Configurar OBS takes it; the number of a row after the first with no camera chosen, else 0.
  function camList(rows) {
    var missing = 0;
    rows.forEach(function (r, i) { if (i > 0 && !r.choice && !missing) missing = i + 1; });
    return { missing: missing, list: rows.map(function (r) { return { choice: r.choice, label: r.label.trim(), was: r.was, clean: r.show === false }; }) };
  }
  function loadObsCameras() {
    if (S.obsCamsLoading) return;
    S.obsCamsLoading = true;
    return api('POST', '/api/obs/cameras', {}).then(function (r) { S.obsCams = (r && r.cameras) || []; }, function () { S.obsCams = S.obsCams || []; }).then(function () {
      S.obsCamsLoading = false;
      if ($('#dCams')) { readCamRows($('#dCams'), S.camRows); drawCams(); }
      if (S.wzCamRow && $('#wzBody .cam-row')) {
        var a = document.activeElement, id = a && a.id && $('#wzBody').contains(a) && a.id;
        readCamRows($('#wzBody'), [S.wzCamRow]); renderWzBody();
        if (id && $('#' + id)) $('#' + id).focus();
      }
    });
  }

  function readSettingsForm() {
    var s = clone(S.settings);
    s.obs = Object.assign({}, s.obs, {
      enabled: $('#dObsOn').checked, host: $('#dObsHost').value.trim(), port: parseInt($('#dObsPort').value, 10) || 4455,
      password: $('#dObsPass').value, game_scene: $('#dObsGame').value.trim(), timeout_scene: $('#dObsTimeout').value.trim(),
      camera_fit: $('#dObsFit').value
    });
    if ($('#dObsTcam')) {
      s.obs.timeout_camera = parseInt($('#dObsTcam').value, 10) || 0;
      s.obs.screen_cameras = Object.assign({}, s.obs.screen_cameras, { desconto: s.obs.timeout_camera, nada: parseInt($('#dObsNcam').value, 10) || 0 });
    }
    if ($('#dObsLaunch')) { s.obs.launch = $('#dObsLaunch').checked; s.obs.close_on_exit = $('#dObsClose').checked; }
    s.phone_access = $('#dPhone').checked;
    s.pin = $('#dPin').value.trim();
    s.club = Object.assign({}, s.club, {
      name: $('#dHome').value.trim(), short: $('#dHomeShort').value.trim().toUpperCase(),
      primary: $('#dPrimary').value.toUpperCase(), secondary: $('#dSecondary').value.toUpperCase(),
      sport: $('#dSport').value, country: $('#dCountry').value, timezone: $('#dTz').value
    });
    s.instagram = $('#dInsta').value.trim();
    s.club_search = $('#dClubSearch').value.trim();
    s.fpb_base_url = $('#dFpb').value.trim();
    s.auto_screens = $('#dAuto').checked;
    var lk = lookForm();
    s.overlay = Object.assign({}, s.overlay, { style: lk.style, bug_position: lk.bug, lower_third: lk.lt, accent: lk.accent,
      away_color: lk.away, scale: +lk.scale, margin: +lk.margin, hide: lk.hide });
    s.overlay.sponsor_corner = $('#dCorner').checked;
    s.overlay.sponsor_every = Math.min(30, Math.max(1, parseInt($('#dCornerEvery').value, 10) || 4));
    s.credit = $('#dCredit').checked;
    return s;
  }

  function defsEvents() {
    var root = $('#definicoes');
    // Aparência no ar: every change goes to the preview at once.
    root.addEventListener('input', function (e) { if (e.target.closest('.aparencia')) postLook(); });
    root.addEventListener('click', function (e) {
      var v = e.target.closest('#lookView [data-view]');
      if (v) {
        $all('#lookView [data-view]').forEach(function (x) { x.setAttribute('aria-pressed', String(x === v)); });
        $('#lookFrame').src = lookSrc();
      }
    });
    root.addEventListener('click', function (e) {
      var b = e.target.closest('[data-act]'); if (!b) return;
      if (b.dataset.act === 'hall-remove') {
        busy(b, function () { return api('DELETE', '/api/overlay/photo').then(setHall); }, t('painel.aparencia.foto.tirada'));
        return;
      }
      if (b.dataset.act === 'setup-open' || b.dataset.act === 'setup-review') {
        if (b.dataset.act === 'setup-review') S.setupStep = 0;
        showTab('inicio');
      } else if (b.dataset.act === 'copy') {
        busy(b, function () { $('#dUrl').select(); return copyText($('#dUrl').value); }, t('painel.copiado'));
      } else if (b.dataset.act === 'crest-remove') {
        busy(b, function () { return api('DELETE', '/api/club/crest').then(setCrest); }, t('painel.clube.emblema_removido'));
      } else if (b.dataset.act === 'save-settings') {
        var s = readSettingsForm();
        if (s.phone_access && !/^\d{4}$/.test(s.pin)) {
          var m = b.parentElement.querySelector('.msg'); m.className = 'msg err'; m.textContent = t('painel.definicoes.pin_telemovel'); return;
        }
        busy(b, function () {
          var zoneWas = S.status && S.status.timezone;
          return api('PUT', '/api/settings', s).then(function (r) {
            S.settings = r || s; renderChips();
            // The pages read the club's zone once, from /i18n.js: a new zone means a reload.
            return api('GET', '/api/status').then(function (st) { if (zoneWas && st.timezone !== zoneWas) location.reload(); else loadStatus(); });
          });
        });
      } else if (b.dataset.act === 'shortcut') {
        busy(b, function () { return createShortcut(true); }, t('painel.definicoes.atalho_ok'));
      } else if (b.dataset.act === 'obs-test') {
        var s2 = readSettingsForm();
        var msg = $('#dObsTestMsg');
        b.disabled = true; msg.className = 'msg'; msg.textContent = t('painel.definicoes.a_testar');
        api('POST', '/api/obs/test', s2.obs).then(function (r) {
          if (r && r.connected) { msg.className = 'msg ok'; msg.textContent = t('painel.definicoes.obs_funciona'); S.obsCams = null; loadObsCameras(); }
          else { msg.className = 'msg err'; msg.textContent = (r && r.error) || t('painel.definicoes.obs_nao_respondeu'); }
        }, function (err) { msg.className = 'msg err'; msg.textContent = err.message; }).then(function () { b.disabled = false; });
      } else if (b.dataset.act === 'cam-copy') {
        var li = b.parentElement.querySelector('input');
        busy(b, function () { li.select(); return copyText(li.value); }, t('painel.copiado'));
      } else if (b.dataset.act === 'cam-add' || b.dataset.act === 'cam-remove') {
        readCamRows($('#dCams'), S.camRows);
        var ci = S.camRows.length;
        if (b.dataset.act === 'cam-add') S.camRows.push({ choice: '', label: '', was: 0, show: true });
        else { ci = $all('#dCams .cam-row').indexOf(b.closest('.cam-row')); S.camRows.splice(ci, 1); ci = Math.min(ci, S.camRows.length - 1); }
        drawCams('#dCam' + (ci + 1));
      } else if (b.dataset.act === 'cam-save') {
        readCamRows($('#dCams'), S.camRows);
        var cl = camList(S.camRows);
        if (cl.missing) { var cm = $('#camSetupMsg'); cm.className = 'msg err'; cm.textContent = t('painel.camaras.falta_escolha', { n: cl.missing }); $('#dCam' + cl.missing).focus(); return; }
        runSetup(b, '', cl.list);
      } else if (b.dataset.act === 'obs-setup') {
        runSetup(b, '');
      } else if (b.dataset.act === 'obs-pick') {
        var pk = root.querySelector('input[name="obsPick"]:checked');
        if (pk) runSetup($('[data-act="obs-setup"]'), pk.value);
      } else if (b.dataset.act === 'obs-fit') {
        // Saves first, so the camera and fit chosen here are the ones used.
        var s3 = readSettingsForm(), fm = $('#dObsMsg');
        b.disabled = true; fm.className = 'msg'; fm.textContent = t('painel.definicoes.a_ajustar');
        api('PUT', '/api/settings', s3).then(function (r) {
          S.settings = r || s3;
          return api('POST', '/api/obs/camera/fit', {});
        }).then(function (r) {
          var f = (r && r.fit) || {};
          fm.className = r && r.warning ? 'msg err' : 'msg ok';
          fm.textContent = r && r.warning ? r.warning : t('painel.definicoes.ajustada', { fonte: f.source || '', largura: f.source_width, altura: f.source_height });
        }, function (err) { fm.className = 'msg err'; fm.textContent = err.message; }).then(function () { b.disabled = false; });
      }
    });
    root.addEventListener('change', function (e) {
      var tx = e.target;
      if (tx.matches('#dCams [data-cam-choice]')) { readCamRows($('#dCams'), S.camRows); drawCams('#' + tx.id); return; }
      if (tx.id === 'dPin') tx.value = tx.value.replace(/\D/g, '').slice(0, 4);
      if (tx.id === 'dUpdates') {
        var um = tx.closest('.row').querySelector('.msg');
        tx.disabled = true; um.className = 'msg'; um.textContent = '';
        api('PUT', '/api/settings', Object.assign({}, S.settings, { update_check: tx.checked })).then(function (saved) {
          S.settings = saved; um.className = 'msg ok'; um.textContent = t('painel.marcar.guardado');
          setTimeout(loadStatus, 3000);
        }, function (err) { tx.checked = !tx.checked; um.className = 'msg err'; um.textContent = err.message; })
          .then(function () { tx.disabled = false; });
        return;
      }
      if (tx.id === 'dLang') {
        // Every page reads its words once, from /i18n.js, so a new language means a reload.
        var lm = tx.closest('.row').querySelector('.msg');
        tx.disabled = true;
        api('PUT', '/api/settings', Object.assign({}, S.settings, { lang: tx.value })).then(function () { location.reload(); },
          function (err) { tx.disabled = false; tx.value = S.settings.lang || 'pt'; lm.className = 'msg err'; lm.textContent = err.message; });
        return;
      }
      if (tx.id === 'dSport' || tx.id === 'dCountry') {
        var on = fpbFor({ sport: $('#dSport').value, country: $('#dCountry').value });
        $all('[data-fpb]', root).forEach(function (el) { el.hidden = !on; });
        return;
      }
      if (tx.id === 'dPrimary' || tx.id === 'dSecondary') { $('#' + tx.id + 'Hex').textContent = tx.value.toUpperCase(); return; }
      if (tx.id === 'dHallFile' && tx.files && tx.files[0]) {
        var hf = new FormData(); hf.append('file', tx.files[0]);
        busy(tx.closest('label'), function () { return api('POST', '/api/overlay/photo', hf).then(setHall); }, t('painel.aparencia.foto.guardada'));
        tx.value = '';
        return;
      }
      if (tx.id === 'dCrestFile' && tx.files && tx.files[0]) {
        var fd = new FormData(); fd.append('file', tx.files[0]);
        busy(tx.closest('label'), function () { return api('POST', '/api/club/crest', fd).then(setCrest); }, t('painel.clube.emblema_guardado'));
        tx.value = '';
        return;
      }
      if (tx.id === 'dAutostart') {
        var am = tx.closest('.row').querySelector('.msg');
        tx.disabled = true; am.className = 'msg'; am.textContent = '';
        api('POST', '/api/system/autostart', { on: tx.checked }).then(function () {
          S.settings.start_with_windows = tx.checked;
          var aw = autoWords(S.status && S.status.os);
          am.className = 'msg ok'; am.textContent = tx.checked ? aw.on : aw.off;
        }, function (err) { tx.checked = !tx.checked; am.className = 'msg err'; am.textContent = err.message; })
          .then(function () { tx.disabled = false; });
        return;
      }
      if (tx.id !== 'setDemo') return;
      var msg = tx.closest('.row').querySelector('.msg');
      tx.disabled = true; msg.textContent = '';
      api('POST', '/api/demo', { on: tx.checked }).then(function () {
        msg.className = 'msg ok'; msg.textContent = tx.checked ? t('painel.definicoes.demo_ligada') : t('painel.definicoes.demo_desligada');
      }, function (err) { tx.checked = !tx.checked; msg.className = 'msg err'; msg.textContent = err.message; })
        .then(function () { tx.disabled = false; });
    });
  }

  /* ================= TRANSMISSÕES ================= */
  var PRIVACY = { 'public': t('painel.hist.publico'), unlisted: t('painel.hist.nao_listado'), 'private': t('painel.hist.privado') };
  function loadHistory(refresh) {
    var f = S.histF || {}, q = [];
    if (f.escalao) q.push('escalao=' + encodeURIComponent(f.escalao));
    if (f.season) q.push('season=' + encodeURIComponent(f.season));
    if (refresh) q.push('refresh=1');
    return api('GET', '/api/youtube/history' + (q.length ? '?' + q.join('&') : '')).then(function (h) {
      S.hist = h; S.histErr = '';
    }, function (err) { S.histErr = err.message; }).then(function () { if (S.tab === 'transmissoes') renderHistory(); });
  }
  function renderTransmissoes() {
    $('#transmissoes').innerHTML = '<div class="card hist-bar"><div class="row">' +
      '<label class="field"><span>' + t('painel.jogo.escalao') + '</span><select id="hEscalao"></select></label>' +
      '<label class="field"><span>' + t('painel.hist.epoca') + '</span><select id="hSeason"></select></label>' +
      '<button class="btn" type="button" data-act="hist-refresh">' + t('painel.hist.atualizar') + '</button></div></div><div id="histList"></div>';
    renderHistory();
    loadHistory();
  }
  function renderHistory() {
    var list = $('#histList'); if (!list) return;
    // The lists come from every stream, whatever the filters.
    var f = S.histF || {}, h = S.hist, all = h || { escaloes: [], seasons: [] };
    function opts(vals, cur, none) {
      return '<option value="">' + none + '</option>' + vals.map(function (v) {
        return '<option value="' + esc(v) + '"' + (v === cur ? ' selected' : '') + '>' + esc(v) + '</option>';
      }).join('');
    }
    $('#hEscalao').innerHTML = opts(all.escaloes, f.escalao, t('painel.hist.todos'));
    $('#hSeason').innerHTML = opts(all.seasons, f.season, t('painel.hist.todas'));
    if (S.histErr) { list.innerHTML = '<p class="alert">' + esc(S.histErr) + '</p>'; return; }
    if (!h) { list.innerHTML = '<p class="hint">' + t('painel.a_carregar') + '</p>'; return; }
    var html = '';
    if (!h.connected) html += '<p class="warn">' + t('painel.hist.sem_yt') + '</p>';
    if (h.remote_error) html += '<p class="alert">' + t('painel.hist.erro_canal', { erro: esc(h.remote_error) }) + '</p>';
    if (!h.items.length) {
      html += '<div class="card"><p class="hint">' + (f.escalao || f.season ? t('painel.hist.sem_filtro') : t('painel.hist.vazio')) + '</p></div>';
      list.innerHTML = html; return;
    }
    html += '<ul class="hist">' + h.items.map(function (it) {
      var d = new Date(it.date), when = isNaN(d) ? '' : d.toLocaleDateString(t('data.locale'), { day: 'numeric', month: 'short', year: 'numeric' });
      var tag = it.external ? '<span class="badge">' + t('yt.fora_hallstream') + '</span>' : it.test ? '<span class="badge">' + t('painel.hist.teste') + '</span>' : '';
      var priv = PRIVACY[it.privacy] || it.privacy || '';
      return '<li><div class="who"><b>' + esc(it.result || it.title) + '</b>' +
        '<small>' + esc([when, it.result ? it.title : it.escalao].filter(Boolean).join(' · ')) + '</small>' +
        '<span class="tags"><span class="badge priv-' + esc(it.privacy) + '">' + esc(priv) + '</span>' + tag + '</span></div>' +
        '<div class="acts"><button class="btn small" type="button" data-act="hist-copy" data-url="' + esc(it.link) + '">' + t('painel.copiar') + '</button>' +
        '<a class="btn small" href="' + esc(it.link) + '" target="_blank" rel="noopener">' + t('painel.abrir') + '</a>' +
        (it.privacy !== 'unlisted' && !it.test && h.connected ? '<button class="btn small dark" type="button" data-act="hist-unlist" data-id="' + esc(it.broadcast_id) + '">' + t('painel.hist.tornar_nao_listado') + '</button>' : '') +
        '<span class="msg" role="status"></span></div></li>';
    }).join('') + '</ul>';
    list.innerHTML = html;
  }
  function transmissoesEvents() {
    var root = $('#transmissoes');
    root.addEventListener('change', function (e) {
      if (e.target.id !== 'hEscalao' && e.target.id !== 'hSeason') return;
      S.histF = { escalao: $('#hEscalao').value, season: $('#hSeason').value };
      loadHistory();
    });
    root.addEventListener('click', function (e) {
      var b = e.target.closest('[data-act]'); if (!b) return;
      if (b.dataset.act === 'hist-refresh') busy(b, function () { return loadHistory(true); }, t('painel.hist.atualizado'));
      if (b.dataset.act === 'hist-copy') busy(b, function () { return copyText(b.dataset.url); }, t('painel.copiado'));
      if (b.dataset.act === 'hist-unlist') {
        busy(b, function () { return api('POST', '/api/youtube/unlist', { broadcast_id: b.dataset.id }); }, t('painel.feito'))
          .then(function (r) { if (r) loadHistory(); });
      }
    });
  }

  /* ================= CONFIGURAÇÃO INICIAL ================= */
  // Seven steps, one card at a time. The status comes from what the panel
  // already reads (status, settings, YouTube); ticks, choices and "Saltar" from /api/setup.
  var WZ = [
    { id: 'idioma', title: t('painel.wz.idioma') }, { id: 'clube', title: t('painel.wz.clube') }, { id: 'entrada', title: t('painel.nav.caixa') },
    { id: 'obs', title: t('painel.wz.obs') }, { id: 'youtube', title: t('painel.wz.destino') },
    { id: 'canal', title: t('painel.wz.canal') }, { id: 'ensaio', title: t('painel.wz.ensaio') }
  ];
  function wzIndex(id) { for (var i = 0; i < WZ.length; i++) if (WZ[i].id === id) return i; return -1; }
  var WZ_TAG = { ok: ['on', t('painel.feito')], todo: ['wait', t('painel.wz.falta')], bad: ['off', t('painel.wz.com_problema')], skip: ['', t('painel.wz.saltado')], wait: ['wait', t('painel.wz.a_verificar')] };
  var ENSAIO = [
    ['ensaio-demo', t('app.bandeja.demo'), t('painel.ensaio.demo')],
    ['ensaio-previa', t('painel.ecras.previsualizacao'), t('painel.ensaio.previa')],
    ['ensaio-desconto', t('painel.ecra.desconto'), t('painel.ensaio.desconto')],
    ['ensaio-promo', t('painel.ensaio.promo_titulo'), t('painel.ensaio.promo')],
    ['ensaio-teste', t('painel.stream.teste'), t('painel.ensaio.teste')]
  ];

  function longDate(iso) {
    var d = new Date(iso);
    return isNaN(d) ? '' : d.toLocaleDateString(t('data.locale'), { day: 'numeric', month: 'long', year: 'numeric' });
  }
  function loadSetup() {
    return api('GET', '/api/setup').then(function (f) { S.setup = f; renderSetupAsk(); }, function () {});
  }
  function setupSaid(f) { S.setup = f; renderSetupAsk(); refreshInicio(); }
  function wzTicked(id) { return !!(S.setup && S.setup.steps && S.setup.steps[id] === 'done'); }

  // The banner above every tab, on the PC, until the setup is done or put off.
  function renderSetupAsk() {
    var f = S.setup;
    $('#setupAsk').hidden = !(f && f.pc && !f.done && !f.later) || S.tab === 'inicio' || !!(S.stream && S.stream.active);
  }

  // A tick ("Já fiz") or what the channel check found: yes, no, blocked or "".
  function canalItem(k) {
    var c = S.chk || {};
    var v = k === 'diretos' ? { on: 'yes', off: 'no' }[c.live] : c.verified;
    return v || (wzTicked('canal-' + k) ? 'yes' : '');
  }
  // The box as it is, not the one the demo pretends to have.
  function realBox() {
    var st = S.state || {};
    return st.demo ? {} : st.box || (S.status && S.status.box) || {};
  }
  // What the selected source still lacks, or that it is ready.
  function sourceStatus() {
    var st = S.status || {}, set = S.settings || {};
    // By phone it is not ready while no phone can reach the panel.
    if (set.input === 'manual') return !set.phone_access || !st.lan_url ? { s: 'todo', why: t('painel.wz.entrada_sem_acesso') } : { s: 'ok', why: t('painel.wz.entrada_mao_ok') };
    if (set.input === 'serial') return (set.serial || {}).port ? { s: 'ok', why: t('painel.wz.cabo_ok', { porta: set.serial.port }) } : { s: 'todo', why: t('painel.wz.cabo_falta') };
    var box = realBox();
    if (boxSilent()) return { s: 'bad', why: t('painel.aviso.caixa_muda') };
    if (!set.box_address && !box.connected) return { s: 'todo', why: t('painel.wz.clube_sem_caixa') };
    return { s: 'ok', why: box.connected ? t('painel.wz.caixa_agora') : t('painel.wz.caixa_ja') };
  }
  function wzStatus(id) {
    var st = S.status || {}, set = S.settings || {}, y = S.yt || st.youtube || {};
    if (id === 'idioma') {
      var lang = (window.HS_LANGS.filter(function (l) { return l.code === (set.lang || 'pt'); })[0] || {}).name || t('data.nome');
      return wzTicked('idioma') ? { s: 'ok', why: t('painel.wz.idioma_ok', { lingua: lang }) } : { s: 'todo', why: t('painel.wz.idioma_falta') };
    }
    if (id === 'clube') {
      if (clubBusy()) return { s: 'wait', why: clubProgress(st.club_setup) };
      if (S.clubErr) return { s: 'bad', why: S.clubErr };
      if (fpbOffered() && set.club_setup === 'pending') return { s: 'bad', why: t('painel.wz.clube_fpb_pendente') };
      if (!wzTicked('clube')) return { s: 'todo', why: t('painel.wz.clube_falta') };
      // A name the FPB never answered for, typed offline beside teams made by hand or none.
      if (fpbOffered() && set.club_search && !set.club_setup && !fpbLinked()) return { s: 'bad', why: t('painel.wz.clube_fpb_pendente') };
      return { s: 'ok', why: t('painel.wz.clube_ok_nome', { clube: (set.club && set.club.name) || '' }) };
    }
    if (id === 'entrada') {
      // settings.input has a default, so a ready source still asks to be confirmed, like the language.
      var src = sourceStatus();
      return src.s === 'ok' && !wzTicked('entrada') ? { s: 'todo', why: t('painel.wz.entrada_confirme') } : src;
    }
    if (id === 'obs') {
      var o = st.obs || {}, h = o.health || {};
      if (!obsOn()) return { s: 'todo', why: t('painel.wz.obs_por_configurar') };
      if (!o.connected) return { s: 'bad', why: o.error || t('painel.wz.obs_nao_responde') };
      if (!h.checked) return { s: 'wait', why: t('painel.wz.obs_a_ver') };
      if (h.ready) return { s: 'ok', why: t('painel.obs.pronto') };
      return { s: 'bad', why: (h.problems || [])[0] || t('painel.wz.obs_reparar') };
    }
    if (id === 'youtube' && streamDest().service === 'rtmp') return { s: 'ok', why: t('painel.wz.destino_rtmp', { servidor: streamDest().server }) };
    if (id === 'canal' && streamDest().service === 'rtmp') return { s: 'skip', why: t('painel.wz.canal_so_yt') };
    if (id === 'youtube') {
      if (y.connected && y.expired) return { s: 'bad', why: t('painel.wz.yt_expirou') };
      if (y.connected) return { s: 'ok', why: t('painel.wz.yt_ligado', { canal: (y.channel && y.channel.title) || t('painel.wz.yt_canal') }) };
      if (y.error) return { s: 'bad', why: y.error };
      if (S.setup && S.setup.steps.youtube === 'skipped') return { s: 'skip', why: t('painel.wz.yt_depois') };
      return { s: 'todo', why: t('painel.wz.yt_falta') };
    }
    if (id === 'canal') {
      var l = canalItem('diretos'), v = canalItem('verificado');
      if (S.chkBusy) return { s: 'wait', why: t('painel.wz.canal_a_perguntar') };
      if (v === 'blocked') return { s: 'bad', why: t('painel.wz.canal_bloqueado') };
      if (l === 'yes' && v === 'yes') return { s: 'ok', why: t('painel.wz.canal_ok') };
      if (l === 'no') return { s: 'todo', why: t('painel.wz.canal_sem_diretos') };
      if (v === 'no') return { s: 'todo', why: t('painel.wz.canal_por_verificar') };
      return { s: 'todo', why: t('painel.wz.canal_confirme') };
    }
    var n = ENSAIO.filter(function (e) { return wzTicked(e[0]); }).length;
    return n === ENSAIO.length ? { s: 'ok', why: t('painel.wz.ensaio_feito') } : { s: 'todo', why: t('painel.wz.ensaio_faltam', { n: ENSAIO.length - n, total: ENSAIO.length }) };
  }
  function fpbLinked() { return S.groups.some(function (g) { return g.fpb_team_id; }); }
  function clubBusy() { var c = S.status && S.status.club_setup; return !!(S.clubFetching || c && c.running); }
  // Teams typed by hand are no sign that the FPB was asked.
  function clubFetched() {
    var done = S.settings.club_setup;
    return S.groups.length > 0 && done !== 'pending' && (!!done || fpbLinked());
  }
  function clubHint() {
    return (clubFetched() ? plural(S.groups.length, t('painel.wz.escaloes_no_plantel.um', { n: S.groups.length }), t('painel.wz.escaloes_no_plantel.outros', { n: S.groups.length })) :
      t('painel.wz.escaloes_sozinho')) + ' <a href="#plantel" data-goto="plantel">' + t('painel.ajuda.problemas.abrir_plantel') + '</a>';
  }
  // Drawn in place, so what is being typed on the step stays.
  function drawClubHint() {
    var list = $('#wzBody #wClubSearch') && $('#wzBody .wz-list');
    if (!list) return;
    list.querySelector('.dot').className = 'dot ' + (clubFetched() ? 'on' : 'wait');
    list.querySelector('p.hint').innerHTML = clubHint();
  }
  function wzOpen(i) { var s = wzStatus(WZ[i].id).s; return s !== 'ok' && s !== 'skip'; }

  // Opens on the first step not done yet, or on the done card.
  function firstStep() {
    // Where the volunteer was going when a new language reloaded the page.
    try {
      var kept = sessionStorage.getItem('painel.step');
      if (kept !== null) { sessionStorage.removeItem('painel.step'); return +kept; }
    } catch (e) {}
    if (S.setup.done) return 'fim';
    for (var i = 0; i < WZ.length; i++) if (wzOpen(i)) return i;
    return WZ.length - 1;
  }
  function openInicio() {
    if (S.setupStep == null && S.setup && S.settings) S.setupStep = firstStep();
    renderInicio();
    // Fresh settings: the box, the club import and OBS change them meanwhile.
    Promise.all([api('GET', '/api/settings').then(function (s) { S.settings = s; }), loadSetup(), loadYt()]).then(function () {
      if (S.setupStep == null && S.setup) S.setupStep = firstStep();
      // Not over something already chosen while this was on its way.
      if ($('#wzBody') && wzDirty()) refreshInicio(); else renderInicio();
      if (S.setup && S.setup.pc && S.yt && S.yt.connected && !S.chk && !S.chkBusy) checkChannel();
    }, function () {});
  }

  function renderInicio() {
    var root = $('#inicio');
    if (S.tab !== 'inicio') return;
    if (!S.setup || !S.settings || S.setupStep == null) { root.innerHTML = '<p class="hint">' + t('painel.a_carregar') + '</p>'; return; }
    root.innerHTML = '<ol class="wz-steps" id="wzSteps" aria-label="' + t('painel.wz.passos') + '"></ol>' +
      (S.setup.pc ? '' : '<p class="warn">' + t('painel.wz.so_no_pc') + '</p>') +
      '<div class="card wz" id="wzCard"><div id="wzHead"></div><div id="wzBody"></div><div class="wz-nav" id="wzNav"></div></div>';
    renderWzBody();
    refreshInicio(true);
  }

  // The parts that follow the live status: the step list, the card head and its buttons.
  function refreshInicio(force) {
    var el = $('#wzSteps'); if (!el || S.tab !== 'inicio') return;
    var cur = S.setupStep;
    var steps = WZ.map(function (w, i) {
      var s = wzStatus(w.id).s, tx = WZ_TAG[s];
      return '<li><button type="button" class="st-' + s + '" data-wz="' + i + '"' + (i === cur ? ' aria-current="step"' : '') + '>' +
        '<span class="mk" aria-hidden="true"></span><span class="n">' + (i + 1) + '</span><span class="t">' + esc(w.title) + '</span>' +
        '<span class="sr">' + esc(tx[1]) + '</span></button></li>';
    }).join('');
    if (force || el.dataset.h !== steps) { el.dataset.h = steps; el.innerHTML = steps; }
    var head = $('#wzHead'), nav = $('#wzNav'), h, n;
    if (cur === 'fim') {
      h = '<h2>' + t('painel.wz.concluida') + '</h2>';
      n = '<a class="btn primary" href="#ecras" data-goto="ecras">' + t('painel.wz.ir_ecras') + '</a><button class="btn" type="button" data-wz="0">' + t('painel.wz.rever') + '</button>';
    } else {
      var w = WZ[cur], st = wzStatus(w.id), tag = WZ_TAG[st.s], y = S.yt || {};
      h = '<div class="wz-top"><span class="wz-count">' + t('painel.wz.passo_n', { n: cur + 1, total: WZ.length }) + '</span>' +
        '<span class="wz-state st-' + st.s + '"><span class="dot ' + tag[0] + '"></span>' + tag[1] + '</span></div>' +
        '<h2>' + esc(w.title) + '</h2><p class="wz-why' + (st.s === 'bad' ? ' bad' : '') + '">' + (saidBelow(st.why) ? '' : esc(st.why)) + '</p>';
      n = (cur > 0 ? '<button class="btn" type="button" data-wz="' + (cur - 1) + '">' + t('painel.anterior') + '</button>' : '') + '<span class="grow"></span>' +
        (w.id === 'youtube' && S.setup.pc && !y.connected && streamDest().service !== 'rtmp' && st.s !== 'skip' ? '<button class="btn quiet" type="button" data-wz-act="yt-skip">' + t('painel.wz.saltar') + '</button>' : '') +
        (cur < WZ.length - 1 ? '<button class="btn primary" type="button" data-wz="' + (cur + 1) + '">' + nextLabel() + '</button>' :
          S.setup.pc ? '<button class="btn primary" type="button" data-wz-act="done">' + t('painel.wz.concluida') + '</button>' : '') +
        '<span class="msg" id="wzNavMsg" role="status"></span>';
    }
    if (force || head.dataset.h !== h) { head.dataset.h = h; head.innerHTML = h; }
    var clubSave = $('#wzBody [data-wz-act="club"]'), clubName = $('#wClubSearch');
    if (clubSave && clubName) {
      clubSave.disabled = clubName.disabled = clubBusy();
      clubSave.parentElement.hidden = !clubBusy() && !canRetryFetch();
    }
    var yc = !!(S.yt && S.yt.connected);
    $all('#wzBody .wz-how').forEach(function (x) { x.hidden = yc; });
    if (force || nav.dataset.h !== n) { nav.dataset.h = n; nav.innerHTML = n; }
  }

  // The import's error beside "Guardar o clube", while that row shows.
  function saidBelow(why) {
    var m = $('#wzSaveMsg');
    return !!m && m.textContent === why && canRetryFetch();
  }

  // Changed on screen and not saved yet: every draw starts from the saved values.
  function wzDirty() {
    return $all('#wLang, #wHome, #wHomeShort, #wPrimary, #wSecondary, #wSport, #wCountry, #wClubSearch, #wzBody input[name="wInput"]').some(function (el) {
      if (el.tagName === 'SELECT') return !(el.options[el.selectedIndex] || {}).defaultSelected;
      return el.type === 'radio' ? el.checked !== el.defaultChecked : el.value !== el.defaultValue;
    });
  }
  // A name just typed or changed, or one the FPB never answered for.
  function willFetch(name, state) {
    return !!name && fpbOffered() && !clubBusy() && (name !== (S.settings.club_search || '') || state === 'pending' || !fpbLinked());
  }
  // Saving keeps the step open when something is left to see on it: an import, or phone access to turn on.
  function wzStays(act) {
    if (act === 'club') return !!$('#wClubSearch') && willFetch($('#wClubSearch').value.trim(), S.settings.club_setup);
    var pick = $('#wzBody input[name="wInput"]:checked');
    return act === 'input' && !!pick && pick.value === 'manual' && !(S.settings.phone_access && S.status && S.status.lan_url);
  }
  var WZ_ACT = { idioma: 'lang', clube: 'club', entrada: 'input' };
  // Seguinte has something to save: a step never saved, or one changed since.
  function wzToSave() {
    var w = WZ[S.setupStep];
    return !!(w && WZ_ACT[w.id] && S.setup.pc && (!wzTicked(w.id) || wzDirty()));
  }
  function nextLabel() {
    if (!wzToSave()) return t('painel.seguinte');
    return wzStays(WZ_ACT[WZ[S.setupStep].id]) ? t('painel.guardar') : t('painel.wz.guardar_seguir');
  }
  // The club is saved and the FPB never answered for its name.
  function canRetryFetch() {
    return !wzDirty() && wzTicked('clube') && fpbOffered() && !!S.settings.club_search && (S.settings.club_setup === 'pending' || !fpbLinked());
  }

  function wzTick(id, label) {
    return '<label class="switch wz-tick"><input type="checkbox" data-tick="' + id + '"' + (wzTicked(id) ? ' checked' : '') +
      (S.setup.pc ? '' : ' disabled') + '><i></i>' + (label || t('painel.wz.ja_fiz')) + '</label>';
  }
  function wzItem(dot, title, html) {
    return '<li><span class="dot ' + dot + '" aria-hidden="true"></span><div><b>' + title + '</b>' + html + '</div></li>';
  }

  function renderWzBody() {
    var el = $('#wzBody'); if (!el) return;
    var cur = S.setupStep, pc = S.setup.pc, html = '';
    if (cur === 'fim') {
      html = '<p>' + t('painel.wz.concluida_em', { data: '<b>' + esc(longDate(S.setup.done)) + '</b>' }) + '</p>';
      var left = WZ.filter(function (w, i) { return wzOpen(i); }).map(function (w) { return w.title; });
      if (left.length) html += '<p class="hint">' + t('painel.wz.por_fazer', { lista: esc(left.join(', ')) }) + '</p>';
      el.innerHTML = html;
      return;
    }
    var id = WZ[cur].id, set = S.settings, off = pc ? '' : ' disabled';
    if (id === 'idioma') {
      html = '<p>' + t('painel.wz.idioma_texto') + '</p><select id="wLang" style="max-width:420px" aria-label="' + t('painel.wz.idioma') + '"' + off + '>' + langOptions() + '</select>' +
        '';
    } else if (id === 'clube') {
      var c = set.club || {};
      var colour = function (cid, label, v) {
        v = /^#[0-9a-f]{6}$/i.test(v || '') ? v.toLowerCase() : '#2f4b7c';
        return '<label class="field"><span>' + label + '</span><span class="colour"><input type="color" id="' + cid + '" value="' + esc(v) + '"' + off + '></span></label>';
      };
      html = '<p>' + t('painel.wz.clube_texto') + '</p><div class="cols">' +
        '<label class="field"><span>' + t('painel.clube.nome') + '</span><input id="wHome" maxlength="12" value="' + esc(c.name || '') + '"' + off + '></label>' +
        '<label class="field"><span>' + t('painel.jogo.sigla') + '</span><input id="wHomeShort" maxlength="4" value="' + esc(c.short || '') + '"' + off + '></label>' +
        colour('wPrimary', t('painel.clube.cor_principal'), c.primary) +
        colour('wSecondary', t('painel.clube.cor_secundaria'), c.secondary || '#1c1a17') +
        '<label class="field"><span>' + t('painel.clube.modalidade') + '</span><select id="wSport"' + off + '>' + SPORTS.map(function (x) {
          return '<option value="' + x[0] + '"' + (x[2] ? '' : ' disabled') + ((c.sport || 'basketball') === x[0] ? ' selected' : '') + '>' + (x[2] ? x[1] : t('painel.clube.em_breve', { modalidade: x[1] })) + '</option>';
        }).join('') + '</select></label>' +
        '<label class="field"><span>' + t('painel.clube.pais') + '</span><select id="wCountry"' + off + '>' + COUNTRIES.map(function (x) {
          return '<option value="' + esc(x[0]) + '"' + (x[0] === (c.country || 'PT') ? ' selected' : '') + '>' + esc(x[1]) + '</option>';
        }).join('') + '</select></label></div>';
      if (fpbOffered()) {
        html += '<ul class="wz-list">' + wzItem(clubFetched() ? 'on' : 'wait', t('painel.wz.escaloes_fpb'),
          '<label class="field" style="margin:8px 0 4px"><span>' + t('painel.clube.nome_fpb') + '</span><input id="wClubSearch" maxlength="80" autocomplete="off" value="' + esc(set.club_search || '') + '" placeholder="' + t('painel.clube.nome_fpb_ex') + '"' + off + '></label>' +
          '<p class="hint">' + clubHint() + '</p>') + '</ul>';
      } else {
        html += '<p class="hint">' + t('painel.wz.plantel_csv') + ' <a href="#plantel" data-goto="plantel">' + t('painel.ajuda.problemas.abrir_plantel') + '</a></p>';
      }
      if (pc) html += '<div class="row" style="margin-top:12px;align-items:center" hidden><button class="btn" type="button" data-wz-act="club">' + t('painel.wz.clube_guardar') + '</button>' +
        '<span class="msg" id="wzSaveMsg" role="status"></span></div>';
    } else if (id === 'entrada') {
      var manual = set.input === 'manual', cable = set.input === 'serial', box = realBox();
      var opt = function (v, title, hint, on) {
        return '<label><input type="radio" name="wInput" value="' + v + '"' + (on ? ' checked' : '') + off + '><span><b>' + title + '</b><small>' + hint + '</small></span></label>';
      };
      html = '<p>' + t('painel.wz.entrada_texto') + '</p><div class="cx-in">' +
        opt('console', t('painel.marcar.consola'), t('painel.marcar.consola_dica'), !manual && !cable) +
        opt('serial', t('painel.marcar.cabo'), t('painel.marcar.cabo_dica'), cable) +
        opt('manual', t('painel.marcar.telemovel'), t('painel.marcar.telemovel_dica'), manual) + '</div>';
      if (cable) {
        html += '<ul class="wz-list">' + wzItem(box.connected ? 'on' : 'wait', t('painel.marcar.cabo'), '<p class="hint">' +
          ((set.serial || {}).port ? t('painel.wz.cabo_ok', { porta: esc(set.serial.port) }) : t('painel.wz.cabo_falta')) + ' <a href="#caixa" data-goto="caixa">' + t('painel.ajuda.problemas.abrir_caixa') + '</a></p>') + '</ul>';
      } else if (!manual || wzTicked('entrada')) {
        // Scoring by phone is saved first, so the footer's button is the only one until then.
        html += manual
          ? (set.phone_access && S.status && S.status.lan_url
            ? '<p class="hint">' + t('painel.wz.entrada_qr') + ' <a href="#caixa" data-goto="caixa">' + t('painel.ajuda.problemas.abrir_caixa') + '</a></p>'
            : '<div id="wzPhoneNet">' + phoneHtmlScore() + '</div>')
          : '<ul class="wz-list">' + wzItem(boxSilent() ? 'off' : set.box_address || box.connected ? 'on' : 'wait', t('painel.wz.caixa'), '<p class="hint">' + (boxSilent() ? t('painel.aviso.caixa_muda_dica') : box.connected ? t('painel.wz.caixa_agora') : set.box_address ? t('painel.wz.caixa_ja') :
            t('painel.wz.caixa_ligue')) + ' <a href="#caixa" data-goto="caixa">' + t('painel.ajuda.problemas.abrir_caixa') + '</a></p>') + '</ul>' + (wzTicked('entrada') ? '<p class="hint">' + t('painel.wz.caixa_depois') + '</p>' : ''); // "done once the box connects" holds for a saved step
      }
    } else if (id === 'obs') {
      html = '<p>' + t('painel.wz.obs_texto') + '</p>';
      if (pc) html += '<div class="row" style="margin-top:12px;align-items:center"><button class="btn primary" type="button" data-wz-act="obs-setup">' + t('painel.configurar_obs') + '</button>' +
        '<span class="msg" id="wzObsMsg" role="status"></span></div>';
      html += '<div id="wzObsResult">' + setupHtml(S.obsSetup) + '</div>';
      var nCams = savedRows().length;
      if (S.wzPhone && S.wzPhone <= nCams) {
        html += '<div class="wz-sub"><h3>' + t('painel.camaras.camara', { n: S.wzPhone }) + '</h3><p class="hint cam-net">' + t('painel.camaras.internet') + '</p>' +
          phoneHtml(S.wzPhone, S.wzPhone, 'wCam') + '</div>';
      }
      // A row being added stays drawn after a failed save, with its error.
      if (pc && nCams < MAX_CAMS && (S.wzCamRow || S.obsSetup && S.obsSetup.ok)) {
        html += S.wzCamRow
          ? '<div class="wz-sub">' + camRowHtml(S.wzCamRow, nCams + 1, 'wCam', false) +
            '<div class="row" style="margin-top:12px;align-items:center"><button class="btn primary" type="button" data-wz-act="cam-save">' + t('painel.camaras.guardar') + '</button>' +
            '<button class="btn quiet" type="button" data-wz-act="cam-cancel">' + t('painel.cancelar') + '</button><span class="msg" role="status"></span></div></div>'
          : '<div class="row" style="margin-top:12px"><button class="btn" type="button" data-wz-act="cam-add">' + t('painel.wz.outra_camara') + '</button></div>';
      }
    } else if (id === 'youtube' && streamDest().service === 'rtmp') {
      html = destHtml();
    } else if (id === 'youtube') {
      var own = ytOwnShown();
      // With the built-in client the box carries its own one-line instruction.
      html = destHtml() + (own ? '<div class="wz-how"><p>' + t('painel.wz.yt_precisa') + '</p>' +
        '<ol class="steps"><li>' + t('painel.wz.yt_passo1') + '</li>' +
        '<li>' + t('painel.wz.yt_passo2') + '</li>' +
        '<li>' + t('painel.wz.yt_passo3') + '</li></ol></div>' : '') +
        '<div class="wz-sub" id="ytSetup" data-bare="1">' + ytSetupHtml(true) + '</div>' +
        (own ? '<div class="wz-how"><p class="hint">' + t('painel.wz.yt_conta') + '</p>' +
          '<p class="hint">' + t('painel.wz.yt_sem_id') + '</p></div>' : '');
    } else if (id === 'canal') {
      var l = canalItem('diretos'), v = canalItem('verificado'), c = S.chk || {}, yc = (S.yt || {}).connected;
      var said = function (tx) { return '<p class="wz-said">' + tx + '</p>'; };
      html = '<p>' + t('painel.wz.canal_texto') + '</p><ul class="wz-list">' +
        wzItem(l === 'yes' ? 'on' : 'wait', t('painel.wz.diretos'), '<p class="hint">' + t('painel.wz.diretos_dica') + '</p>' +
          (c.live ? said(c.live === 'on' ? t('painel.wz.diretos_sim') : t('painel.wz.diretos_nao')) : wzTick('canal-diretos'))) +
        wzItem(v === 'yes' ? 'on' : v === 'blocked' ? 'off' : 'wait', t('painel.wz.verificado'), '<p class="hint">' + t('painel.wz.verificado_dica') + '</p>' +
          (c.verified ? said({ yes: t('painel.wz.verificado_sim'), no: t('painel.wz.verificado_nao'), blocked: t('painel.wz.verificado_bloqueado') }[c.verified]) : wzTick('canal-verificado'))) + '</ul>';
      if (pc && yc) html += '<div class="row" style="align-items:center"><button class="btn" type="button" data-wz-act="chk">' + t('painel.wz.perguntar') + '</button><span class="msg" id="wzChkMsg" role="status">' + esc(S.chkErr || '') + '</span></div>';
      else html += '<p class="hint">' + t('painel.wz.sem_yt') + '</p>';
    } else {
      html = '<p>' + t('painel.wz.ensaio_texto') + '</p><ul class="wz-list">' +
        ENSAIO.map(function (e) { return wzItem(wzTicked(e[0]) ? 'on' : 'wait', esc(e[1]), '<p class="hint">' + e[2] + '</p>' + wzTick(e[0])); }).join('') + '</ul>';
    }
    el.innerHTML = html;
    fillCamLinks();
  }

  function wzGo(i) {
    S.setupStep = i === 'fim' ? 'fim' : +i;
    renderInicio();
    if (S.setupStep === wzIndex('canal') && S.setup.pc && S.yt && S.yt.connected && !S.chk && !S.chkBusy) checkChannel();
    var card = $('#wzCard');
    if (card.getBoundingClientRect().top < 0) card.scrollIntoView();
  }

  function checkChannel() {
    S.chkBusy = true; S.chkErr = '';
    refreshInicio();
    api('POST', '/api/setup/channel', {}).then(function (r) { S.chk = r; }, function (err) { S.chk = null; S.chkErr = err.message; })
      .then(function () {
        S.chkBusy = false; refreshInicio();
        // Other steps may hold typing (the YouTube fields): only these two are drawn again.
        if (S.tab === 'inicio' && (S.setupStep === 'fim' || S.setupStep === wzIndex('canal'))) renderWzBody();
      });
  }

  // A new camera row stays, with the error, until the server saved it; a saved new phone shows its code here.
  function wzObs(btn, camera, cams) {
    var act = btn.dataset.wzAct || 'obs-setup', n = cams ? cams.length : 0;
    // A redraw replaces the button: write next to it, or next to Configurar OBS once the row is gone.
    var say = function (cls, text) {
      var b = $('[data-wz-act="' + act + '"]') || $('[data-wz-act="obs-setup"]'), m = b && b.parentElement.querySelector('.msg');
      if (m) { m.className = cls; m.textContent = text; }
    };
    var body = { camera: camera || '', old: (S.settings.obs && S.settings.obs.camera_source) || '' };
    if (cams) body.cameras = cams;
    btn.disabled = true; say('msg', t('painel.obs.a_configurar'));
    var done = function (saved) {
      if (cams && saved) S.wzCamRow = null;
      var c = n && saved && ((S.settings.obs || {}).cameras || [])[n - 1];
      if (n) S.wzPhone = c && c.has_vdo ? n : 0;
      loadStatus(); loadStream(); renderWzBody(); refreshInicio();
    };
    api('POST', '/api/obs/setup', body).then(function (r) {
      S.obsSetup = r; S.obsCams = null;
      return afterSetup().then(function () {
        done(r.saved);
        if (cams && !r.saved) say('msg err', t('painel.camaras.nao_guardada'));
        else say('msg', '');
      });
    }).then(null, function (err) {
      var saved = !!(cams && err.data && err.data.saved);
      return (saved ? afterSetup().then(null, function () {}) : Promise.resolve()).then(function () {
        if (saved) done(true);
        say('msg err', err.message);
      });
    }).then(function () { var b = $('[data-wz-act="' + act + '"]'); if (b) b.disabled = false; });
  }

  // Anterior, a step mark or a tab save what was chosen, like Seguinte. True when it took over.
  function wzLeave(to) {
    if (S.tab !== 'inicio' || !S.setup || !S.setup.pc || !wzDirty()) return false;
    wzSave(null, WZ_ACT[WZ[S.setupStep].id], to);
    return true;
  }
  // Why the step could not be saved, beside the empty field when there is one.
  function wzSay(text) {
    $all('#wzBody .wz-bad').forEach(function (x) { x.remove(); });
    var bad = $all('#wHome, #wHomeShort').filter(function (x) { return !x.value.trim(); })[0];
    var m = $('#wzNavMsg');
    if (bad) {
      bad.setAttribute('aria-invalid', 'true');
      bad.insertAdjacentHTML('afterend', '<span class="msg err wz-bad" role="alert">' + esc(text) + '</span>');
      bad.focus();
      bad.scrollIntoView({ block: 'center' });
    } else if (m) {
      m.className = 'msg err'; m.textContent = text;
      m.scrollIntoView({ block: 'nearest' });
    }
  }

  // Saves what the Idioma, Clube and Marcação steps ask and ticks the step. Then goes to `to`
  // (a step or a tab); without it, to the next step unless something is still to see here.
  function wzSave(btn, act, to) {
    if (S.wzSaving) return;
    var msg = $('#wzNavMsg'), set = S.settings, next = {};
    if (act === 'lang') next.lang = $('#wLang').value;
    if (act === 'club') {
      next.club = Object.assign({}, set.club, {
        name: $('#wHome').value.trim(), short: $('#wHomeShort').value.trim().toUpperCase(),
        primary: $('#wPrimary').value.toUpperCase(), secondary: $('#wSecondary').value.toUpperCase(),
        sport: $('#wSport').value, country: $('#wCountry').value
      });
      if ($('#wClubSearch')) next.club_search = $('#wClubSearch').value.trim();
    }
    if (act === 'input') {
      var pick = $('#wzBody input[name="wInput"]:checked');
      next.input = pick ? pick.value : 'console';
    }
    var id = WZ[S.setupStep].id, stays = wzStays(act);
    S.wzSaving = true;
    if (btn) btn.disabled = true;
    msg.className = 'msg'; msg.textContent = '';
    api('PUT', '/api/settings', Object.assign({}, set, next)).then(function (saved) {
      var reload = act === 'lang' && saved.lang !== (set.lang || 'pt');
      S.settings = saved;
      S.settings = set;
      var fetch = act === 'club' && willFetch(next.club_search, saved.club_setup);
      S.settings = saved;
      if (act === 'club') S.clubErr = '';
      return api('PUT', '/api/setup/steps/' + id, { state: 'done' }).then(function (f) {
        var dest = to !== undefined ? to : stays || fetch ? S.setupStep : S.setupStep + 1;
        // Every page reads its words once, so a new language means a reload.
        if (reload) {
          if (typeof dest === 'number') { try { sessionStorage.setItem('painel.step', dest); } catch (e) {} }
          history.replaceState(null, '', '#' + (typeof dest === 'number' ? 'inicio' : dest));
          location.reload();
          return;
        }
        S.wzSaving = false;
        setupSaid(f);
        // An import keeps the step open, where its progress and its errors show.
        if (fetch) fetchClub();
        if (typeof dest === 'number') { wzGo(dest); return; }
        $('#wzBody').innerHTML = ''; // saved, so nothing is left to hold the volunteer here
        showTab(dest);
      });
    }).then(null, function (err) {
      S.wzSaving = false;
      if (btn) btn.disabled = false;
      // The address bar had already moved to the tab that was asked for.
      if (typeof to === 'string') history.replaceState(null, '', '#inicio');
      wzSay(err.message);
    });
  }

  // The wizard's FPB import: never waited for, so Seguinte stays free.
  function fetchClub() {
    S.clubFetching = true;
    setTimeout(loadStatus, 500);
    api('POST', '/api/club/setup').then(function (r) {
      return groupsArrived().then(function () {
        S.clubErr = !r.created && !fpbLinked() ? t('painel.wz.fpb_sem_equipas') : (r.errors || [])[0] || '';
      });
    }).then(null, function (err) { S.clubErr = t('painel.wz.clube_guardado', { erro: err.message }); }).then(function () {
      S.clubFetching = false;
      // The last poll may still say it is running.
      if (S.status) S.status.club_setup = null;
      refreshInicio();
      // Said again beside the button, where the eyes are.
      var m = S.tab === 'inicio' && S.setupStep === wzIndex('clube') && $('#wzSaveMsg');
      if (m && S.clubErr) { m.className = 'msg err'; m.textContent = S.clubErr; refreshInicio(); }
    });
  }

  function setupEvents() {
    var root = $('#inicio');
    // A browser tab asks before a reload drops what was typed on a step.
    window.addEventListener('beforeunload', function (e) {
      if (S.tab === 'inicio' && !S.wzSaving && wzDirty()) { e.preventDefault(); e.returnValue = ''; }
    });
    ytEvents(root);
    root.addEventListener('input', function (e) {
      if (e.target.matches('[aria-invalid]')) {
        e.target.removeAttribute('aria-invalid');
        $all('#wzBody .wz-bad').forEach(function (x) { x.remove(); });
      }
      if (S.setupStep !== 'fim') refreshInicio();
    });
    root.addEventListener('click', function (e) {
      var go = e.target.closest('[data-goto]');
      if (go) { e.preventDefault(); showTab(go.dataset.goto); return; }
      var w = e.target.closest('[data-wz]');
      if (w && S.wzCamRow && $('#wzBody .wz-sub .cam-row')) {
        // The new camera row is not saved yet: say so and keep it.
        var sv = $('[data-wz-act="cam-save"]'), sm = sv && sv.parentElement.querySelector('.msg');
        if (sm) { sm.className = 'msg err'; sm.textContent = t('painel.wz.camara_por_guardar'); }
        if (sv) sv.focus();
        return;
      }
      // Seguinte saves what is new on the step first.
      if (w && w.matches('#wzNav .primary') && wzToSave()) { wzSave(w, WZ_ACT[WZ[S.setupStep].id]); return; }
      if (w) { if (!wzLeave(+w.dataset.wz)) wzGo(w.dataset.wz); return; }
      var on = e.target.closest('[data-act="phone-on"]');
      if (on) { phoneOn(on); return; }
      var b = e.target.closest('[data-wz-act], [data-act="obs-pick"], [data-act="cam-copy"]'); if (!b) return;
      var act = b.dataset.wzAct || b.dataset.act, msg = $('#wzNavMsg');
      if (act === 'obs-setup') wzObs(b, '');
      if (act === 'cam-copy') {
        var wli = b.parentElement.querySelector('input');
        busy(b, function () { wli.select(); return copyText(wli.value); }, t('painel.copiado'));
        return;
      }
      if (act === 'cam-add' || act === 'cam-cancel') {
        S.wzCamRow = act === 'cam-add' ? { choice: '', label: '', was: 0 } : null;
        if (act === 'cam-add') S.wzPhone = 0;
        if (S.wzCamRow && !S.obsCams) loadObsCameras();
        renderWzBody();
        var wf = $(act === 'cam-add' ? '#wzBody [data-cam-choice]' : '[data-wz-act="cam-add"]'); if (wf) wf.focus();
      }
      if (act === 'cam-save') {
        readCamRows($('#wzBody'), [S.wzCamRow]);
        var wl = camList(savedRows().concat([S.wzCamRow]));
        if (wl.missing) { var wm = b.parentElement.querySelector('.msg'); wm.className = 'msg err'; wm.textContent = t('painel.camaras.falta_escolha', { n: wl.missing }); return; }
        wzObs(b, '', wl.list);
      }
      if (act === 'obs-pick') {
        var pk = root.querySelector('input[name="obsPick"]:checked');
        if (pk) wzObs(b, pk.value);
      }
      if (act === 'chk') checkChannel();
      if (act === 'club') { wzSave(b, act); return; }
      if (act === 'yt-skip' || act === 'done') {
        b.disabled = true;
        var req = act === 'done' ? api('POST', '/api/setup/done', {}) : api('PUT', '/api/setup/steps/youtube', { state: 'skipped' });
        req.then(function (f) {
          setupSaid(f);
          wzGo(act === 'done' ? 'fim' : S.setupStep + 1);
        }, function (err) { b.disabled = false; if (msg) { msg.className = 'msg err'; msg.textContent = err.message; } });
      }
    });
    root.addEventListener('change', function (e) {
      var tx = e.target;
      if (tx.matches('#wzBody [data-cam-choice]')) { readCamRows($('#wzBody'), [S.wzCamRow]); renderWzBody(); var f = $('#' + tx.id); if (f) f.focus(); return; }
      if (!tx.dataset || !tx.dataset.tick) return;
      tx.disabled = true;
      api('PUT', '/api/setup/steps/' + encodeURIComponent(tx.dataset.tick), { state: tx.checked ? 'done' : '' }).then(function (f) {
        setupSaid(f); renderWzBody();
      }, function (err) { tx.checked = !tx.checked; tx.disabled = false; showError(err); });
    });
    $('#setupAsk').addEventListener('click', function (e) {
      var b = e.target.closest('[data-act]'); if (!b) return;
      if (b.dataset.act === 'setup-go') { showTab('inicio'); return; }
      busy(b, function () { return api('POST', '/api/setup/later', {}).then(setupSaid).then(focusAfterBanner); }, ' ');
    });
  }

  /* ================= 8. AJUDA ================= */
  // The text lives in index.html; only the data folder comes from the server.
  function renderAjudaDir() {
    var dir = S.status && S.status.data_dir, el = $('#ajudaDir');
    if (!dir || $('#aDir')) return;
    el.innerHTML = '<div class="urlbox"><input id="aDir" readonly value="' + esc(dir) + '" aria-label="' + t('painel.ajuda.pasta_dados') + '">' +
      '<button class="btn dark" data-act="copy-dir">' + t('painel.copiar') + '</button><span class="msg" style="align-self:center"></span></div>';
  }
  function showHelp(id) {
    showTab('ajuda');
    var el = document.getElementById(id);
    if (el) el.scrollIntoView();
  }
  // A new GitHub issue with what a report always needs already filled in; the person adds the rest there.
  function feedbackURL() {
    var st = S.status || {}, set = S.settings || {};
    var body = t('painel.feedback.corpo', {
      versao: st.version || '?', sistema: navigator.userAgent,
      marcacao: set.input === 'manual' ? t('painel.marcar.telemovel') : t('painel.marcar.consola'),
      desporto: (set.club && set.club.sport) || 'basketball'
    });
    return 'https://github.com/kauredo/hallstream/issues/new?body=' + encodeURIComponent(body);
  }
  // With a feedback worker in this build, Ajuda sends the form itself; the GitHub link stays below it.
  function renderFeedback() {
    var on = !!(S.status && S.status.feedback);
    $('#feedbackForm').hidden = !on;
    $('#feedbackOr').hidden = !on;
    $('#feedbackGh').hidden = on;
  }
  function feedbackEvents() {
    var form = $('#feedbackForm');
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var b = form.querySelector('button[type="submit"]'), msg = form.querySelector('.msg');
      var body = { type: form.elements.type.value, title: form.elements.title.value, description: form.elements.description.value };
      b.disabled = true; msg.className = 'msg'; msg.textContent = '';
      api('POST', '/api/feedback', body).then(function (r) {
        form.reset();
        msg.className = 'msg ok';
        msg.innerHTML = esc(t('painel.feedback.enviado')) + ' <a href="' + esc(r.issue_url) + '" target="_blank" rel="noopener">' + esc(r.issue_url.replace('https://github.com/', '')) + '</a>';
      }, function (err) { msg.className = 'msg err'; msg.textContent = err.message; })
        .then(function () { b.disabled = false; });
    });
  }
  function ajudaEvents() {
    $('main').addEventListener('click', function (e) {
      var h = e.target.closest('[data-help]');
      if (h) { showHelp(h.dataset.help); return; }
      if (!e.target.closest('#ajuda')) return;
      var go = e.target.closest('[data-goto]');
      if (go) { e.preventDefault(); showTab(go.dataset.goto); return; }
      if (e.target.closest('[data-act="feedback"]')) { window.open(feedbackURL(), '_blank', 'noopener'); return; }
      var b = e.target.closest('[data-act="copy-dir"]');
      if (b) busy(b, function () { $('#aDir').select(); return copyText($('#aDir').value); }, t('painel.copiado'));
    });
  }

  /* ---------------- a newer release ---------------- */
  // Shown while /api/status names a newer release, off air, until "Mais tarde" for that version (this browser
  // only). With "install" the PC can update itself; otherwise the box links to the release page.
  function laterVersion() { try { return localStorage.getItem('hs-update-later') || ''; } catch (e) { return ''; } }
  function updateRunning(u) { var st = u && u.state; return st === 'downloading' || st === 'installing' || st === 'restarting'; }
  function setText(el, text) { if (el.textContent !== text) el.textContent = text; } // a live region reads every write
  function renderUpdateOffer() {
    var u = S.status && S.status.update, box = $('#updateOffer');
    var state = (u && u.state) || '', working = S.restarting || updateRunning(u), failed = state === 'failed';
    box.hidden = !u || (!working && (laterVersion() === u.version || (S.stream && S.stream.active)));
    if (box.hidden) return;
    var title, hint, v = { versao: u.version };
    if (S.restarting || state === 'restarting') {
      title = t('painel.atualizacao.a_reiniciar_titulo');
      hint = S.updateLost ? t('painel.atualizacao.abrir_outra_vez') : t('painel.atualizacao.a_reiniciar');
    } else if (working) {
      title = t('painel.atualizacao.a_instalar_titulo', v);
      if (state === 'installing') hint = t('painel.atualizacao.a_instalar');
      else hint = t('painel.atualizacao.a_transferir');
    } else if (failed) {
      title = t('painel.atualizacao.falhou_titulo', v);
      hint = t('painel.atualizacao.falhou', { erro: u.error });
    } else {
      title = t('painel.atualizacao.disponivel', v);
      hint = u.install ? t('painel.atualizacao.dica_instalar') : u.on_pc ? t('painel.atualizacao.dica') : t('painel.atualizacao.no_pc');
    }
    if (S.updateErr && S.updateErr.version === u.version && !working && !failed) hint = S.updateErr.msg;
    setText($('#updateTxt'), title);
    setText($('#updateHint'), hint);
    box.classList.toggle('failed', failed);
    $('#updateActs').hidden = working;
    var now = $('[data-act="up-now"]', box), link = $('#updateLink');
    now.hidden = !u.install;
    setText(now, failed ? t('painel.atualizacao.tentar') : t('painel.atualizacao.agora'));
    link.href = u.url;
    link.className = 'btn ' + (u.install ? 'quiet' : 'primary');
    setText(link, failed ? t('painel.atualizacao.a_mao') : u.install ? t('painel.atualizacao.notas') : t('painel.atualizacao.ver'));
    // The percent stays out of the live region, so a screen reader hears the state changes, not every tick.
    var counting = state === 'downloading' && u.progress >= 0;
    setText($('#updatePct'), counting ? u.progress + '%' : '');
    var bar = $('#updateBar'), sweep = S.restarting || state === 'restarting', pct = state === 'installing' ? 100 : Math.max(u.progress, 0);
    bar.hidden = !(sweep || counting || state === 'installing');
    bar.classList.toggle('sweep', sweep);
    bar.firstChild.style.width = sweep ? '' : pct + '%';
    if (sweep) bar.removeAttribute('aria-valuenow'); else bar.setAttribute('aria-valuenow', pct);
  }
  // While an install runs, ask every 2 s. Once the old copy quits, a failed request means the new one isn't
  // listening yet; when another version answers, the page reloads on it.
  function followUpdate() {
    if (S.following || !S.status) return;
    S.following = true;
    var old = S.status.version, gone = 0;
    function again() { setTimeout(poll, 2000); }
    function poll() {
      api('GET', '/api/status').then(function (s) {
        if (!s) { again(); return; }
        if (s.version && s.version !== old) { location.reload(); return; }
        S.status = s; S.restarting = false; S.updateLost = false; gone = 0;
        try { renderUpdateOffer(); renderShortcutAsk(); } catch (e) { /* the next poll draws again */ }
        if (updateRunning(s.update)) again();
        else S.following = false;
      }, function () {
        if (!gone) gone = Date.now();
        S.restarting = true; S.updateLost = Date.now() - gone > 60000;
        renderUpdateOffer();
        again();
      });
    }
    poll();
  }
  // When a banner closes, the keyboard goes to the next question, else to the tab it sits above.
  function focusAfterBanner() {
    var next = $('#shortcutAsk [data-act="sc-yes"]');
    var tab = $('.nav [data-tab="' + S.tab + '"]');
    if (next && !$('#shortcutAsk').hidden) next.focus();
    else if (tab) tab.focus();
  }
  function updateEvents() {
    var box = $('#updateOffer');
    box.addEventListener('click', function (e) {
      var b = e.target.closest('[data-act]'); if (!b) return;
      if (b.dataset.act === 'up-later') {
        try { localStorage.setItem('hs-update-later', S.status.update.version); } catch (err) { /* hide for now only */ }
        box.hidden = true;
        renderShortcutAsk();
        focusAfterBanner();
        return;
      }
      if (b.dataset.act !== 'up-now' || b.dataset.sending) return;
      var asked = S.status.update; // a poll may replace S.status before the answer comes
      b.dataset.sending = '1'; S.updateErr = null;
      api('POST', '/api/update', {}).then(function () {
        delete b.dataset.sending;
        var u = S.status && S.status.update;
        if (u) { u.state = 'downloading'; u.progress = -1; }
        renderUpdateOffer();
        $('#updateTxt').focus(); // the buttons are gone: keep the keyboard on the banner
        followUpdate();
      }, function (err) {
        delete b.dataset.sending;
        // Kept for this version until the next click, so the 3 s stream poll doesn't wipe it.
        S.updateErr = { version: asked.version, msg: err.message };
        renderUpdateOffer();
      });
    });
    var ask = $('#checkAsk');
    ask.addEventListener('click', function (e) {
      var b = e.target.closest('[data-act]'); if (!b) return;
      busy(b, function () {
        return api('POST', '/api/update/ask', { check: b.dataset.act === 'check-yes' }).then(function (s) {
          S.settings = s; S.status.update_check_ask = false; renderCheckAsk(); renderShortcutAsk();
          focusAfterBanner();
        });
      });
    });
  }
  // Asked once, on the PC itself, before the shortcut question: one question at a time.
  function renderCheckAsk() { $('#checkAsk').hidden = !(S.status && S.status.update_check_ask); }

  /* ---------------- desktop shortcut ---------------- */
  // Asked once, on the PC itself (the status says so), until answered.
  function renderShortcutAsk() {
    var box = $('#shortcutAsk');
    if (box.dataset.closing) return;
    box.hidden = !(S.status && S.status.shortcut && !S.status.update_check_ask && $('#updateOffer').hidden && S.settings && !S.settings.desktop_shortcut);
  }
  function createShortcut(create) {
    return api('POST', '/api/system/desktop-shortcut', { create: create }).then(function (r) {
      S.settings.desktop_shortcut = create ? 'created' : 'declined';
      renderShortcutAsk();
      return r;
    });
  }
  function shortcutEvents() {
    var box = $('#shortcutAsk');
    box.addEventListener('click', function (e) {
      var b = e.target.closest('[data-act]'); if (!b) return;
      if (b.dataset.act === 'sc-no') {
        box.hidden = true;
        createShortcut(false).catch(function () {});
        return;
      }
      box.dataset.closing = '1'; // keep it up long enough to read the answer
      busy(b, function () { return createShortcut(true); }, t('painel.definicoes.atalho_ok')).then(function (r) {
        if (!r) { delete box.dataset.closing; return; }
        $all('button', box).forEach(function (x) { x.disabled = true; });
        setTimeout(function () { box.hidden = true; delete box.dataset.closing; }, 2500);
      });
    });
  }

  /* ---------------- boot ---------------- */
  function boot() {
    $all('.nav [data-tab]').forEach(function (b) { b.addEventListener('click', function () { showTab(b.dataset.tab); }); });
    gameEvents(); plantelEvents(); manualEvents(); sponsorEvents(); promoEvents(); defsEvents(); destEvents(); caixaEvents(); shortcutEvents(); updateEvents(); feedbackEvents(); ajudaEvents();
    transmissoesEvents(); ytEvents($('#definicoes'));
    streamEvents(); setupEvents();
    ['#chips', '#warnings'].forEach(function (id) {
      $(id).addEventListener('click', function (e) {
        var go = e.target.closest('[data-goto]');
        if (go) { e.preventDefault(); showTab(go.dataset.goto); }
      });
    });
    window.addEventListener('resize', function () { fitPreview(); fitLook(); stickWarnings(); });
    window.addEventListener('scroll', stickWarnings, { passive: true });
    $('#warnBar').addEventListener('click', function () { window.scrollTo(0, 0); });
    window.addEventListener('hashchange', function () { showTab(location.hash.slice(1)); });

    var start = location.hash.slice(1);
    if (TABS.indexOf(start) < 0) { try { start = localStorage.getItem('painel.tab') || 'jogo'; } catch (e) { start = 'jogo'; } }

    connectEvents();
    Promise.all([
      api('GET', '/api/settings').then(function (s) { S.settings = s; renderShortcutAsk(); loadStream(); }),
      loadGroups(),
      api('GET', '/api/game').then(function (g) { return g; }, function () { return null; }),
      loadSetup()
    ]).then(function (r) {
      setGame(r[2]);
      showTab(start);
      return loadPlayers(S.game.group_id).then(function () {
        refreshSquadCard();
        renderLtPlayers(); updateLowerThird();
      });
    }).catch(function (err) {
      showTab(start);
      showError(err);
    });
    loadStatus();
    setInterval(loadStatus, 10000);
    setInterval(renderChips, 5000);
    loadStream();
    setInterval(loadStream, 3000);
    setInterval(tickStream, 1000);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
