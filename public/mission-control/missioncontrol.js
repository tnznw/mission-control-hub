/* Mission Control dashboard v2 (2026-11-24): VS Code's look and layout, after Aletheia's Editor
   layout, built from the prototypes Tenzin chose. The open Claude Code sessions as a wall of tiles
   or on today's timeline (a switch between them), a row of figures that slides through today, the
   last 7 days and all time, a page per project with its lifetime and recent figures, VS Code's
   colour themes, sounds, a command palette (Ctrl or Cmd K), and on a phone one card at a time.
   Simple mode (Settings) strips all of it back to one column: what needs you and what is due today.
   Sounds (2026-11-25): the page keeps checking sessions while hidden, so one that needs you pings.
   Question boxes answered from here, and Claude usage limits in the status bar and panel (2026-11-25).
   A status line with warnings over the sessions: limits nearly reached, sessions stuck, n8n stopped.
   API value by day in Time, stacked by kind of work (the hub's own groups, personal, no project).
   Workers under the sessions: background agents and claude --bg sessions, their pace and cost.
   Reads /api/hub with the owner's journal session, or on a hub someone runs themselves (the published
   hub, mission-control docs/HUB-PORT.md) with their page link; that hub's /status says in `has` which
   parts of the owner's own setup it has not got, and the page leaves them out (HAS). The writes are Allow, Deny and Done on a
   session, Done, Dismiss and Undo on a task, Done on a report, and disconnecting an app. All
   person-written text goes in via textContent (see the note in index.html). */
(function () {
  'use strict';
  var ACCESS = 'auth_access_token', REFRESH = 'auth_refresh_token';
  var K = { look: 'mc_look', oldTheme: 'mc_theme', tabs: 'mc_tabs', mode: 'mc_sess_mode', phone: 'mc_phone_view', sounds: 'mc_sounds',
    slide: 'mc_slide', sumLen: 'mc_sum_len', voice: 'mc_sum_voice', speed: 'mc_sum_speed', panel: 'mc_panel', panelTab: 'mc_panel_tab', sort: 'mc_proj_sort', halfLife: 'mc_halflife', secS: 'mc_sec_s', secP: 'mc_sec_p', simple: 'mc_simple', treeShut: 'mc_tree_shut' };
  var CHOICES = [[3, '3 d'], [7, '1 w'], [14, '2 w']];
  var CHART_DAYS = 31, STUCK = 3 * 3600, LIVE_MS = 10000, ALL_MS = 10 * 60000, SLIDE_MS = 8000, CLOSED_SHOWN = 12 * 3600, SOON_DAYS = 3, UNDO_MS = 8000;
  var PERIODS = [['today', 'Today'], ['yesterday', 'Yesterday'], ['7d', '7 days'], ['30d', '30 days'], ['month', 'This month']];
  // Codicons by name (VS Code's icon font, codicon.ttf).
  var I = { sessions: 0xeb34, projects: 0xeaf0, time: 0xea82, graph: 0xeb03, settings: 0xeb51, search: 0xea6d, folder: 0xea83,
    folderOpen: 0xeaf7, close: 0xea76, check: 0xeab2, ext: 0xeb14, play: 0xeb2c, question: 0xeb32, pass: 0xeba4, comment: 0xeac7,
    sync: 0xea77, warning: 0xea6c, error: 0xea87, info: 0xea74, bell: 0xeb9a, chevD: 0xeab4, chevR: 0xeab6, chevL: 0xeab5,
    layout: 0xebeb, panel: 0xebf2, color: 0xeb5c, mute: 0xeb24, unmute: 0xeb75, dot: 0xea71, circle: 0xebb5, github: 0xea84,
    globe: 0xeb01, list: 0xeb84, passFilled: 0xebb3, refresh: 0xea77, cards: 0xeb84, screenFull: 0xeb4c, screenNormal: 0xeb4d,
    dashboard: 0xeacd, stop: 0xead7, refreshNow: 0xeb37, mail: 0xeb1c, calendar: 0xeab0, mobile: 0xeadb };

  function $(id) { return document.getElementById(id); }
  function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); return true; } catch (e) { return false; } }
  function lsDel(k) { try { localStorage.removeItem(k); } catch (e) { /* nothing to clear */ } }
  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  function add(parent) { for (var i = 1; i < arguments.length; i++) if (arguments[i]) parent.appendChild(arguments[i]); return parent; }
  function ic(code, color) {
    var i = el('i', 'ci'); i.setAttribute('aria-hidden', 'true'); i.textContent = String.fromCharCode(code);
    if (color) i.style.color = color;
    return i;
  }
  function button(cls, text, onclick, icon) {
    var b = el('button', cls); b.type = 'button';
    if (icon) b.appendChild(ic(icon));
    if (text) b.appendChild(document.createTextNode(text));
    if (onclick) b.onclick = onclick;
    return b;
  }
  function noop() { /* nothing */ }

  /* A 401 refreshes the sign-in once and tries again (2026-11-24). One refresh at a time, shared
     by every call that got the 401: the dashboard makes several at once, and refresh tokens are
     single-use, so several refreshes would be one that works and the rest that fail. A refresh
     that fails because another tab already renewed it (the saved token changed) uses theirs. */
  var refreshing = null;
  function refresh(used) {
    if ((lsGet(ACCESS) || '') !== used) return Promise.resolve(true); // already renewed
    if (!lsGet(REFRESH)) return Promise.resolve(false);
    if (!refreshing) {
      refreshing = fetch('/api/auth/refresh', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ refresh_token: lsGet(REFRESH) }) })
        .then(function (r) { return r.ok ? r.json() : null; })
        .then(function (t) { return !!(t && t.access_token && lsSet(ACCESS, t.access_token) && lsSet(REFRESH, t.refresh_token)); })
        .catch(function () { return false; })
        .then(function (ok) { refreshing = null; return ok || (lsGet(ACCESS) || '') !== used; });
    }
    return refreshing;
  }
  /** A call to the hub with the sign-in, renewed once if it has run out. */
  function hubFetch(path, body) {
    var used = '';
    function raw() {
      used = lsGet(ACCESS) || '';
      var init = { headers: { Authorization: 'Bearer ' + used } };
      if (body !== undefined) { init.method = 'POST'; init.headers['Content-Type'] = 'application/json'; init.body = JSON.stringify(body); }
      return fetch('/api/hub' + path, init);
    }
    return raw().then(function (res) {
      if (res.status !== 401) return res;
      return refresh(used).then(function (ok) { return ok ? raw() : res; });
    }).then(function (res) {
      if (res.status === 401) throw { gate: true };
      return res;
    });
  }
  function hubError(res) {
    return res.json().catch(function () { return {}; }).then(function (data) { throw new Error(data.error || ('hub answered ' + res.status)); });
  }
  function api(path, body) {
    return hubFetch(path, body).then(function (res) {
      if (!res.ok) return hubError(res);
      return res.json().catch(function () { return {}; });
    });
  }
  /** A file from the hub (a summary read aloud), as a Blob. */
  function apiBlob(path, body) {
    return hubFetch(path, body).then(function (res) { return res.ok ? res.blob() : hubError(res); });
  }
  /** For the calls the page can do without (an older hub, a hiccup): null, but a sign-in problem still stops the load. */
  function optional(p) { return p.catch(function (e) { if (e && e.gate) throw e; return null; }); }
  /** Whether this hub has a part of the owner's own setup (reminder emails, the calendar, connected apps,
   *  the graph, summaries, tasks done from here). Journal's hub lists nothing, so everything shows. */
  function HAS(part) { var h = last && last.status && last.status.has; return !h || h[part] !== false; }

  // link: [text, address], or [text, function] for a link that runs something first.
  function gate(text, link) {
    var g = $('gate');
    g.textContent = text + ' ';
    if (link) {
      var a = el('a', null, link[0]);
      if (typeof link[1] === 'function') {
        var run = link[1];
        a.href = SIGN_IN;
        a.addEventListener('click', function (ev) { ev.preventDefault(); run(); });
      } else a.href = link[1];
      g.appendChild(a);
    }
    g.hidden = false;
    $('app').hidden = true;
  }

  /* Signing in again (2026-11-24). The sign-in page (/?next=) forwards anyone with a saved
     sign-in straight on to the dashboard without asking whether it still works, so a sign-in
     the hub refuses is cleared here first. Linking there with it still saved was a loop. */
  var SIGN_IN = '/?next=/mission-control/';
  function signInAgain() { lsDel(ACCESS); lsDel(REFRESH); location.href = SIGN_IN; }
  // Someone else's sign-in: sign out on the server too, which ends the shared sign-in, so the
  // sign-in page shows its form instead of picking the same account straight back up.
  function switchAccount() {
    var rt = lsGet(REFRESH);
    fetch('/api/auth/signout', { method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin', body: JSON.stringify(rt ? { refresh_token: rt } : {}) })
      .catch(function () { /* signed out on this page regardless */ })
      .then(signInAgain);
  }
  // Why the hub said no: the saved sign-in no longer works, or it works but is not the owner's.
  function refused() {
    return fetch('/api/auth/me', { headers: { Authorization: 'Bearer ' + (lsGet(ACCESS) || '') } })
      .then(function (r) { return r.ok ? r.json() : null; })
      .catch(function () { return null; })
      .then(function (me) {
        if (me && me.email) gate('Signed in as ' + me.email + ', which is not the owner of this page.', ['Switch account', switchAccount]);
        else gate('Your sign-in has expired.', ['Sign in again', signInAgain]);
      });
  }

  // ── Dates: 'YYYY-MM-DD' strings in Melbourne; no Date('YYYY-MM-DD') arithmetic in local time.
  var TZ = 'Australia/Melbourne';
  var hmFmt = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: TZ });
  function dayMel(ts) { return new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(ts == null ? new Date() : new Date(ts * 1000)); }
  function addDays(d, n) { var x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); }
  function shortDate(d) { return new Date(d + 'T00:00:00Z').toLocaleDateString('en-AU', { day: 'numeric', month: 'short', timeZone: 'UTC' }); }
  function weekday(d) { return new Date(d + 'T00:00:00Z').toLocaleDateString('en-AU', { weekday: 'short', timeZone: 'UTC' }); }
  function longDay(d) { return new Date(d + 'T00:00:00Z').toLocaleDateString('en-AU', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }); }
  function clock(ts) { return new Date(ts * 1000).toLocaleTimeString('en-AU', { hour: 'numeric', minute: '2-digit', timeZone: TZ }).replace(/\s/g, ' '); }
  function hourOf(ts) { var p = hmFmt.format(new Date(ts * 1000)).split(':'); return Number(p[0]) + Number(p[1]) / 60; }
  function nowS() { return Math.floor(Date.now() / 1000); }
  /** "today 3:10 pm", "yesterday", "Thu", "21 Oct". */
  function lastWorked(ts, today, long) {
    if (!ts) return 'no time yet';
    var d = dayMel(ts);
    if (d === today) return long ? 'today ' + clock(ts) : 'today';
    if (d === addDays(today, -1)) return 'yesterday';
    if (d > addDays(today, -7)) return weekday(d);
    return shortDate(d);
  }
  function dueLabel(d, today) {
    if (d === today) return 'due today';
    if (d === addDays(today, 1)) return 'due tomorrow';
    return 'due ' + (d <= addDays(today, 6) ? weekday(d) : shortDate(d));
  }
  function ago(ts, now) {
    if (!ts) return 'never';
    var s = Math.max(0, now - ts);
    if (s < 90) return 'just now';
    if (s < 3600) return Math.round(s / 60) + ' min ago';
    if (s < 86400 * 2) return Math.round(s / 3600) + ' h ago';
    return Math.round(s / 86400) + ' days ago';
  }
  /** A stretch of seconds: "under a minute", "7 min", "1 h 5 min". */
  function dur(sec) {
    var m = Math.max(0, Math.round(sec / 60));
    return m < 1 ? 'under a minute' : m < 60 ? m + ' min' : Math.floor(m / 60) + ' h ' + (m % 60) + ' min';
  }
  function fmt1(n) { return (Math.round(n * 10) / 10).toFixed(1); }

  // AI use: what Claude Code's tokens would cost at API prices, in US$ (priced on the hub).
  var AI_NOTE = 'Not a charge. API value is what Claude Code\'s tokens would cost at API prices, in US$. Your seat isn\'t billed per token (only extra usage past your limits would be), and claude.ai, n8n and Awesomate credits aren\'t counted.';
  function money(n) { return n >= 100 ? '$' + Math.round(n).toLocaleString('en-AU') : '$' + (n || 0).toFixed(2); }
  function tokens(n) {
    if (!n) return '0';
    if (n >= 1e9) return (n / 1e9).toFixed(2) + ' B';
    if (n >= 1e6) return (n >= 1e8 ? Math.round(n / 1e6) : (n / 1e6).toFixed(1)) + ' M';
    if (n >= 1e3) return Math.round(n / 1e3) + ' K';
    return String(n);
  }
  /** Usage rows summed by a key: { key: { usd, tokens, cacheRead, unpriced } }. */
  function sumUsage(rows, keyOf, keep) {
    var out = {};
    (rows || []).forEach(function (r) {
      if (keep && !keep(r)) return;
      var k = keyOf(r), x = out[k] || (out[k] = { usd: 0, tokens: 0, cacheRead: 0, unpriced: 0 });
      x.usd += r.usd; x.tokens += r.tokens; x.cacheRead += r.cacheRead; x.unpriced += r.unpriced || 0;
    });
    return out;
  }
  function tokenTip(x) { return x && x.tokens ? tokens(x.tokens) + ' tokens, ' + Math.round(100 * x.cacheRead / x.tokens) + '% cache reads' : 'no tokens'; }

  // ── Sounds (2026-11-24): short tones made in the browser, no files, like VS Code's accessibility
  // signals. Each can be switched off in Settings; all of them with the speaker in the status bar.
  // Browsers only allow sound once the page has been clicked or typed in.
  var SIGS = [
    ['waiting', 'A session needs you', 'A session stops to ask, or finishes and waits for you'],
    ['allow', 'Allowed', 'You allow a command from here'],
    ['deny', 'Denied', 'You deny a command'],
    ['done', 'Done', 'You close a session, tick off a task or close a report'],
    ['cacheSoon', 'Cache closing soon', '10 minutes before a waiting session\'s prompt cache closes'],
    ['cacheClosed', 'Cache closed', 'A waiting session\'s cache has closed: its next message costs more'],
    ['tab', 'Tabs and views', 'You open a tab or switch view'],
    ['theme', 'Theme', 'You change the colour theme'],
  ];
  // Each note: [frequency Hz, start s, length s, wave, loudness].
  var TONES = {
    waiting: [[880, 0, 0.14, 'sine', 0.12], [1175, 0.13, 0.26, 'sine', 0.12]],
    allow: [[660, 0, 0.1, 'sine', 0.1], [990, 0.08, 0.2, 'sine', 0.1]],
    deny: [[392, 0, 0.12, 'triangle', 0.12], [262, 0.1, 0.22, 'triangle', 0.12]],
    done: [[1318, 0, 0.08, 'sine', 0.07], [1760, 0.05, 0.14, 'sine', 0.05]],
    cacheSoon: [[740, 0, 0.07, 'square', 0.03], [740, 0.13, 0.07, 'square', 0.03]],
    cacheClosed: [[523, 0, 0.12, 'triangle', 0.1], [415, 0.11, 0.14, 'triangle', 0.1], [330, 0.22, 0.28, 'triangle', 0.1]],
    tab: [[1600, 0, 0.03, 'sine', 0.035]],
    theme: [[523, 0, 0.09, 'sine', 0.08], [659, 0.06, 0.09, 'sine', 0.08], [784, 0.12, 0.18, 'sine', 0.08]],
  };
  function soundPrefs() {
    try {
      var s = JSON.parse(lsGet(K.sounds) || 'null');
      if (s && typeof s === 'object') return { on: s.on !== false, off: s.off && typeof s.off === 'object' ? s.off : {} };
    } catch (e) { /* junk: the defaults */ }
    return { on: true, off: {} };
  }
  function saveSounds(s) { lsSet(K.sounds, JSON.stringify(s)); }
  var ac = null;
  function audio() {
    try {
      var AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      if (!ac) ac = new AC();
      return ac;
    } catch (e) { return null; }
  }
  /** Browsers let a page start its sound (or start it again) only on a click or a key, so every one asks. */
  function unlock() { var a = audio(); if (a && a.state !== 'running') try { a.resume(); } catch (e) { /* not allowed yet */ } }
  document.addEventListener('pointerdown', unlock, { capture: true });
  document.addEventListener('keydown', unlock, { capture: true });
  /** A paused sound system (Safari after a while hidden, a sleep, new headphones) is started again
   *  first. A sound still waiting after 1.5 s is dropped, so nothing old plays on the next click. */
  function tone(kind) {
    var a = audio();
    if (!a) return;
    if (a.state === 'running') { notes(a, kind); return; }
    var asked = Date.now();
    try {
      a.resume().then(function () { if (a.state === 'running' && Date.now() - asked < 1500) notes(a, kind); }, function () { /* not allowed yet */ });
    } catch (e) { /* no sound in this browser */ }
  }
  function notes(a, kind) {
    try {
      var t0 = a.currentTime + 0.01;
      (TONES[kind] || []).forEach(function (n) {
        var o = a.createOscillator(), g = a.createGain();
        o.type = n[3];
        o.frequency.setValueAtTime(n[0], t0 + n[1]);
        g.gain.setValueAtTime(0.0001, t0 + n[1]);
        g.gain.exponentialRampToValueAtTime(n[4], t0 + n[1] + 0.012);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + n[1] + n[2]);
        o.connect(g); g.connect(a.destination);
        o.start(t0 + n[1]); o.stop(t0 + n[1] + n[2] + 0.03);
      });
    } catch (e) { /* no sound in this browser */ }
  }
  function beep(kind) { var s = soundPrefs(); if (s.on && !s.off[kind]) tone(kind); }

  // ── Looks: VS Code's colour themes (Aletheia's looks.css tokens, in missioncontrol.css). Per
  // browser (mc_look). mc_theme follows as light or dark for the graph's frame, which knows two grounds.
  var LOOKS = [
    ['light-2026', 'Light 2026', 'light'], ['light-visual-studio', 'Light (Visual Studio)', 'light'], ['light-modern', 'Light Modern', 'light'], ['light-plus', 'Light+', 'light'],
    ['quiet-light', 'Quiet Light', 'light'], ['solarized-light', 'Solarized Light', 'light'], ['kimbie-light', 'Kimbie Light', 'light'],
    ['dark-2026', 'Dark 2026', 'dark'], ['abyss', 'Abyss', 'dark'], ['dark-visual-studio', 'Dark (Visual Studio)', 'dark'], ['dark-modern', 'Dark Modern', 'dark'],
    ['dark-plus', 'Dark+', 'dark'], ['kimbie-dark', 'Kimbie Dark', 'dark'], ['monokai', 'Monokai', 'dark'], ['monokai-dimmed', 'Monokai Dimmed', 'dark'], ['red', 'Red', 'dark'],
    ['solarized-dark', 'Solarized Dark', 'dark'], ['tomorrow-night-blue', 'Tomorrow Night Blue', 'dark'],
    ['dark-high-contrast', 'Dark High Contrast', 'hc-dark'], ['light-high-contrast', 'Light High Contrast', 'hc-light'],
  ];
  function lookNow() { return document.documentElement.getAttribute('data-look') || 'kimbie-dark'; }
  function lookName(k) { var t = LOOKS.filter(function (x) { return x[0] === k; })[0]; return t ? t[1] : k; }
  function themeColor() {
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', getComputedStyle(document.documentElement).getPropertyValue('--s-sunk').trim() || '#362712');
  }
  function setLook(k) {
    var t = LOOKS.filter(function (x) { return x[0] === k; })[0];
    if (!t) return;
    var light = t[2] === 'light' || t[2] === 'hc-light';
    document.documentElement.setAttribute('data-look', k);
    document.documentElement.setAttribute('data-mode', light ? 'light' : 'dark');
    lsSet(K.look, k); lsSet(K.oldTheme, light ? 'white' : 'kimbie');
    themeColor();
    beep('theme');
    if (active === 'settings') renderSettings();
    renderStatusbar();
  }

  // ── Opening a project. VS Code opens the folder in a new window (windowId=_blank; if that folder
  // is already open, VS Code brings its window forward instead), so the window you're in keeps its
  // project. A moment later the Claude extension opens in the front window with the task typed in,
  // waiting for Enter. The extension's link takes no folder, so the order matters.
  var CLAUDE_DELAY_MS = 4000;
  // A project's folder is where its PROJECT.md is, except for a summary kept in Mission Control
  // (<summaries>/<id>/PROJECT.md): that one's folder is its first `local` entry, as the scan counts
  // it (PROJECT-FORMAT.md, "Where it lives"). So Open on a stub opens the folder it names.
  function tildePath(x) { return String(x || '').replace(/^\/(Users|home)\/[^/]+(?=\/|$)/, '~').replace(/\/+$/, ''); }
  function localOf(p) { var w = (p.where || []).filter(function (x) { return x && typeof x.local === 'string'; })[0]; return w ? w.local.replace(/\/+$/, '') : ''; }
  function folderOf(p) {
    var own = p.path ? p.path.replace(/\/PROJECT\.md$/, '') : '', loc = localOf(p);
    if (!own || !loc) return own;
    var o = tildePath(own), l = tildePath(loc);
    if (o.split('/').pop() !== p.id || o === l || o.indexOf(l + '/') === 0) return own;
    if (loc.charAt(0) === '/') return loc;
    var home = /^\/(Users|home)\/[^/]+/.exec(own);
    return loc.indexOf('~/') === 0 && home ? home[0] + loc.slice(1) : own;
  }
  function folderUrl(folder) { return 'vscode://file' + folder.split('/').map(encodeURIComponent).join('/') + '?windowId=_blank'; }
  function claudeUrl(prompt) { return 'vscode://anthropic.claude-code/open?prompt=' + encodeURIComponent(prompt); }
  function promptFor(p, task) { return 'Next task for ' + p.name + ' (from PROJECT.md): ' + task.task + '\n\nLet\'s start on it.'; }
  function openLink(p, text, cls) {
    var folder = folderOf(p);
    if (!folder) return null;
    var a = el('a', cls || 'btn2');
    add(a, ic(I.ext), document.createTextNode(text || 'Open in VS Code'));
    a.href = folderUrl(folder);
    a.title = 'Open ' + folder + ' in a new VS Code window';
    return a;
  }
  /** Start: open the project in VS Code, then Claude with the task typed in. `host` gets the note. */
  function startLink(p, task, host, cls, text) {
    var folder = folderOf(p);
    if (!folder) return null;
    var a = el('a', cls || 'btn');
    add(a, ic(I.play), document.createTextNode(text || 'Start'));
    a.href = folderUrl(folder);
    a.title = 'Open the project in VS Code and start Claude on this task';
    a.onclick = function () {
      var url = claudeUrl(promptFor(p, task));
      setTimeout(function () { window.location.href = url; }, CLAUDE_DELAY_MS);
      var old = host.querySelector('.started'); if (old) old.remove();
      var note = el('span', 'started', 'Opening VS Code. Claude opens with the task typed in. Not there? ');
      var again = el('a', null, 'Open Claude with the task'); again.href = url;
      add(host.querySelector('.what') || host, add(note, again));
    };
    return a;
  }

  // Done (finished) and Dismiss (no longer needed): the hub hides the task at once (every device,
  // the due list and flags too), and mc takes the line off PROJECT.md, which stays the source of
  // truth, when a session in that project next starts or ends. Undo for a few seconds.
  function taskBtn(p, task, host, why, cls) {
    if (!HAS('tasks')) return null;
    var done = why === 'done';
    var b = button(cls || 'btn2', done ? 'Done' : null, null, done ? I.check : I.close);
    b.title = done ? 'Done: hide it here, and take it off PROJECT.md when a session in this project next starts or ends'
      : 'Dismiss, no longer needed: hide it here, and take it off PROJECT.md the same way';
    if (!done) b.setAttribute('aria-label', 'Dismiss: no longer needed');
    b.onclick = function () {
      var mine = host.querySelectorAll('button');
      for (var i = 0; i < mine.length; i++) mine[i].disabled = true;
      var body = { project: p.id, task: task.task, why: why };
      beep('done');
      api('/tasks/dismiss', body).then(function () {
        host.textContent = ''; host.classList.add('task-dismissed');
        var timer = setTimeout(load, UNDO_MS);
        var undo = button('lnk', 'Undo', function () {
          clearTimeout(timer); undo.disabled = true;
          api('/tasks/undismiss', body).then(load, function (e) { undo.disabled = false; window.alert('Could not undo: ' + e.message); });
        });
        add(host, el('span', 'what', (done ? 'Marked done.' : 'Dismissed.') + ' It comes off PROJECT.md when a session in ' + p.id + ' next starts or ends.'), undo);
      }, function (e) {
        for (var i = 0; i < mine.length; i++) mine[i].disabled = false;
        window.alert('Could not ' + (done ? 'mark it done' : 'dismiss it') + ': ' + e.message);
      });
    };
    return b;
  }
  // PROJECT.md order is priority; overdue first, then due within a few days.
  function sortTasks(next, today) {
    var soon = addDays(today, SOON_DAYS);
    return (next || []).map(function (t, i) {
      return { t: t, i: i, rank: t.due && t.due < today ? 0 : t.due && t.due <= soon ? 1 : 2 };
    }).sort(function (a, b) { return a.rank - b.rank || a.i - b.i; });
  }
  function dueChip(t, today) {
    if (!t.due) return null;
    if (t.due < today) return el('span', 'chip bad', 'overdue ' + shortDate(t.due));
    return el('span', 'chip' + (t.due <= addDays(today, SOON_DAYS) ? ' warn' : ''), dueLabel(t.due, today));
  }
  function seg(box, opts, cur, pick) {
    box.textContent = '';
    opts.forEach(function (o) {
      var b = button(null, o[1], function () { pick(o[0]); }, o[2]);
      b.setAttribute('aria-pressed', String(cur === o[0]));
      box.appendChild(b);
    });
  }

  // ── State ──────────────────────────────────────────────────────────────────
  var last = null, allAt = 0;
  var live = { list: [], decided: {}, seen: null, warned: {}, sig: '', limits: [], limitsAsked: null, workers: null, away: null };
  var openTexts = {}, cardSkip = {}, cardToast = '', lastCard = '', sessCache = {}, projRange = {}, graphFocus = null;
  var active = 'sessions', period = '7d', slideAt = 0, phoneView = lsGet(K.phone) || 'cards';
  var phoneMq = window.matchMedia ? window.matchMedia('(max-width: 700px)') : null;
  function isPhone() { return !!(phoneMq && phoneMq.matches); }
  function halfLife() { var h = Number(lsGet(K.halfLife)); return CHOICES.some(function (c) { return c[0] === h; }) ? h : 7; }
  function sessMode() { return lsGet(K.mode) === 'timeline' ? 'timeline' : 'wall'; }
  function panelOn() { return lsGet(K.panel) !== 'off'; }
  /** Simple mode: one column of what needs you; the frame's bars, tabs and panel hidden (CSS, on
   *  <html data-simple>). Settings still opens inside it, so it can be switched off there. */
  function simpleOn() { return lsGet(K.simple) === 'on'; }
  function simpleView() { return simpleOn() && active !== 'settings'; }
  function setSimple(on) {
    lsSet(K.simple, on ? 'on' : 'off');
    if (on) document.documentElement.setAttribute('data-simple', ''); else document.documentElement.removeAttribute('data-simple');
    beep('theme');
    if (on && active === 'settings') go('sessions'); else renderAll();
  }
  function loadTabs() {
    try { var t = JSON.parse(lsGet(K.tabs) || 'null'); if (Array.isArray(t)) return t.filter(function (x) { return typeof x === 'string' && /^(sessions|projects|time|graph|settings|p:[\w.-]{1,64})$/.test(x); }).slice(0, 12); } catch (e) { /* junk */ }
    return ['sessions'];
  }
  var tabs = loadTabs();
  function saveTabs() { lsSet(K.tabs, JSON.stringify(tabs)); }
  function project(id) { return last && last.byId[id] || null; }
  function rowsBy(t) { var m = {}; ((t && t.rows) || []).forEach(function (r) { m[r.key] = r; }); return m; }

  // ── Views: a hash per tab, so the browser's Back button works. #all (v1) is now #projects.
  function tabOfHash() {
    var h = location.hash.replace(/^#/, ''), parts = h.split('/');
    if (parts[0] === 'p' && parts[1]) return { tab: 'p:' + decodeURIComponent(parts[1]) };
    if (parts[0] === 'time') return { tab: 'time', period: parts[1] || '7d' };
    if (parts[0] === 'all' || parts[0] === 'projects') return { tab: 'projects' };
    if (parts[0] === 'graph' || parts[0] === 'settings') return { tab: parts[0] };
    if (parts[0] === 'empty') return { tab: '' };
    return { tab: 'sessions' };
  }
  function hashOf(tab) { return tab.indexOf('p:') === 0 ? '#p/' + encodeURIComponent(tab.slice(2)) : tab === 'time' ? '#time/' + period : tab ? '#' + tab : '#empty'; }
  function go(tab) { var h = hashOf(tab); if (location.hash === h) onRoute(); else location.hash = h; }
  function goBeep(tab) { return function () { beep('tab'); go(tab); }; }
  function onRoute() {
    var r = tabOfHash(), was = active;
    active = r.tab;
    if (r.period) period = r.period;
    if (active && tabs.indexOf(active) < 0) { tabs.push(active); saveTabs(); }
    if (was !== active) $('content').scrollTop = 0;
    if (active !== 'graph' && $('graphFrame').getAttribute('src')) $('graphFrame').removeAttribute('src');
    renderAll();
  }
  function closeTab(id) {
    var i = tabs.indexOf(id);
    if (i < 0) return;
    tabs.splice(i, 1); saveTabs();
    beep('tab');
    if (active === id) go(tabs[Math.min(i, tabs.length - 1)] || '');
    else renderChrome();
  }

  // ── Live sessions (mc's hooks keep the hub's /live current): a permission request, a question
  // box, a session finished and waiting, one working. Allow and Deny answer a permission request
  // from here; VS Code shows its own prompt too, and whichever is answered first wins. Done takes
  // off a session finished with but left open; using it again brings it back. Open in VS Code brings
  // the project's window forward: the Claude extension cannot open a running session from outside.
  // No reply button on purpose: Claude Code takes a reply sent through a hook as a background
  // event, never as yours. A question box is different: its options are picked here and Send
  // answers it as yours (below). Sessions every 10 s.
  var NEED = { permission: 0, question: 1, waiting: 2 };
  var KIND = {
    permission: ['Quick yes', 'var(--ok)', I.pass, 'quick yes'],
    question: ['Question', 'var(--warn)', I.question, 'question'],
    waiting: ['Your turn', 'var(--gold-ink)', I.comment, 'your turn'],
    working: ['Working', 'var(--info)', I.sync, 'working'],
  };
  function needing() {
    return live.list.filter(function (s) { return Object.prototype.hasOwnProperty.call(NEED, s.state); })
      .sort(function (a, b) { return NEED[a.state] - NEED[b.state] || a.since - b.since; });
  }
  function working() { return live.list.filter(function (s) { return s.state === 'working'; }).sort(function (a, b) { return a.since - b.since; }); }
  /** Answered from here but not yet moving again: its tile stays (with what was answered), but it no longer counts as waiting on you. */
  function answered(s) { var r = s.detail && s.detail.request; return (s.state === 'permission' || s.state === 'question') && !!r && !!(live.decided[s.session + ' ' + r.id] || s.decision); }

  // ── Question boxes answered from here (2026-11-25). A question box whose hook
  // is waiting comes with a request: its options can be picked here (several when it allows it),
  // or an answer typed, and Send hands them to the session as if picked in VS Code. Dismiss closes
  // it unanswered. Picks are kept per question box while the page is open.
  var picks = {};
  function qKey(s) { return s.session + ' ' + s.detail.request.id; }
  function askable(s) { var d = s.detail || {}; return s.state === 'question' && !!d.request && !answered(s); }
  function pickState(s) {
    var k = qKey(s);
    return picks[k] || (picks[k] = (s.detail.questions || []).map(function () { return { sel: [], other: '' }; }));
  }
  /** One answer per question, in order: the words typed, else the option picked; several picks joined by ", " (Claude Code's own form). */
  function answersOf(s) {
    return pickState(s).map(function (p, i) {
      var q = s.detail.questions[i] || {}, typed = p.other.trim();
      if (q.multiSelect) return p.sel.concat(typed ? [typed] : []).join(', ');
      return typed || p.sel[0] || '';
    });
  }
  function readyToSend(s) { var a = answersOf(s); return a.length > 0 && a.every(function (x) { return !!x; }); }
  function syncSend(s) { var ok = readyToSend(s); document.querySelectorAll('[data-send]').forEach(function (b) { if (b.getAttribute('data-send') === qKey(s)) b.disabled = !ok; }); }
  /** Typing an answer: the ten-second refresh leaves the page alone, so the box keeps its cursor.
   *  Anything clicked leaves the box first (Safari keeps focus in it when a button is clicked). */
  function typing() { var a = document.activeElement; return !!a && a.classList && a.classList.contains('qother'); }
  function leaveBox() { if (typing()) document.activeElement.blur(); }
  function answerQuestion(s, box) {
    if (!readyToSend(s)) return;
    var k = qKey(s), answers = answersOf(s);
    leaveBox();
    box.querySelectorAll('button').forEach(function (x) { x.disabled = true; });
    beep('allow');
    api('/live/' + encodeURIComponent(s.session) + '/answer', { request: s.detail.request.id, answers: answers })
      .then(function () { live.decided[k] = 'allow'; delete picks[k]; cardToast = sessLabel(s) + ': answered, carrying on'; })
      .catch(function () { live.decided[k] = 'answered'; cardToast = sessLabel(s) + ': already answered in VS Code'; })
      .then(function () { live.sig = ''; loadLive(); });
  }
  function waitingCount() { return needing().filter(function (s) { return !answered(s); }).length; }
  function closedToday() {
    var now = nowS();
    return live.list.filter(function (s) { return (s.state === 'closed' || s.state === 'ended') && s.since >= now - CLOSED_SHOWN; });
  }
  function loadLive() {
    if (!lsGet(ACCESS) || $('app').hidden) return;
    api('/live').then(function (r) {
      var list = r.sessions || [];
      soundsFor(list, r.now || nowS());
      live.list = list;
      live.limits = r.limits || [];
      live.workers = r.workers || null;
      live.limitsAsked = r.limitsAsked || null;
      live.away = r.away || null;
      renderAway();
      renderLive();
    }).catch(function () { /* the 2-minute load shows any sign-in problem */ });
  }
  /** A session that starts waiting pings; a waiting session's cache beeps 10 minutes before it
   *  closes and again when it has. Nothing on the first load: only what changes while you watch. */
  function soundsFor(list, now) {
    var first = live.seen === null, seen = {}, play = {};
    list.forEach(function (s) {
      var needs = Object.prototype.hasOwnProperty.call(NEED, s.state);
      seen[s.session] = needs ? s.state + ':' + s.since : '';
      if (!needs) return;
      if (!first && live.seen[s.session] !== seen[s.session]) play.waiting = 1;
      if (!s.cache) return;
      var left = s.cache.expires - now, key = s.session + ':' + s.cache.expires, w = live.warned[key];
      if (w === undefined) w = first ? (left <= 0 ? 'closed' : left <= 600 ? 'soon' : '') : '';
      if (left <= 0 && w !== 'closed') { play.cacheClosed = 1; w = 'closed'; }
      else if (left > 0 && left <= 600 && !w) { play.cacheSoon = 1; w = 'soon'; }
      live.warned[key] = w;
    });
    live.seen = seen;
    ['waiting', 'cacheClosed', 'cacheSoon'].some(function (k) { if (play[k]) { beep(k); return true; } return false; });
  }
  function renderLive() {
    var sig = JSON.stringify([live.list, live.decided, openTexts, live.limits, live.limitsAsked, live.workers, wkOpen, Math.floor(nowS() / 60)]);
    var changed = sig !== live.sig;
    live.sig = sig;
    var n = waitingCount();
    document.title = (n ? '(' + n + ') ' : '') + 'Mission Control';
    if (!last) return;
    renderActbar(); renderPnav(); renderStatusbar(); renderSideSessions();
    if (!changed) return;
    if (typing()) { live.sig = ''; return; } // redrawn on the next refresh, once the answer box is left
    if (panelOn() && lsGet(K.panelTab) === 'limits') renderPanel();
    else if (panelOn()) { var f = fullest(), bd = document.querySelector('#bpanelTabs [data-tab="limits"] .pbadge'); if (bd) bd.textContent = f ? Math.round(f.w.percent) + '%' : '–'; }
    if (simpleView()) renderSimple();
    else if (active === 'sessions') renderSessions(false);
    else if (active.indexOf('p:') === 0) renderProjectLive(active.slice(2));
  }
  function sessionFolder(s) { var p = project(s.project); return s.cwd || (p ? folderOf(p) : ''); }
  function whenText(s, now) {
    var t = now - s.since < 60 ? 'just now' : dur(now - s.since);
    if (s.state === 'working') return 'for ' + t;
    if (s.state === 'waiting') return t === 'just now' ? 'stopped just now' : 'stopped ' + t + ' ago';
    return 'waiting ' + t;
  }
  function kindEl(state, label) {
    var k = KIND[state], s = el('span', 'kind');
    s.style.color = k[1];
    add(s, ic(k[2]), document.createTextNode(label || k[0]));
    return s;
  }
  // A session is named by the project it was opened in. One working in another project's folder now
  // (an aletheia session asked to do something in journal) says so: "aletheia, working in journal".
  // Its hours still count where it works (the hub's `home` is only for the name).
  function ownerOf(s) { return s.home || s.project; }
  // A session's own name, so three sessions in one project can be told apart: the name it was given with
  // /rename, else Claude Code's title for the conversation (the laptop reads it from the transcript).
  // Shown as the main name, with the project beneath it as the sub-name. Empty until Claude Code has
  // made one: the project names it then, as before.
  function titleOf(s) { return typeof s.title === 'string' ? s.title.trim() : ''; }
  function sessLabel(s) { return titleOf(s) || ownerOf(s); }
  function titleEl(s, cls) {
    var t = titleOf(s);
    if (!t) return null;
    var e = el('span', 'stitle' + (cls ? ' ' + cls : ''), t);
    e.title = t + ' (' + ownerOf(s) + ')';
    return e;
  }
  function awayIn(s) { return s.home && s.home !== s.project ? (s.project === 'unassigned' ? 'another folder' : s.project) : ''; }
  function sessionName(s, cls) {
    var link = projLink(ownerOf(s), cls), away = awayIn(s);
    if (!away) return link;
    var w = add(el('span', 'sname'), link, el('span', 'away', ', working in ' + away));
    w.title = 'Opened in ' + s.home + ', working in ' + away + ' now. Its hours count where it works.';
    return w;
  }
  function projLink(id, cls) {
    var p = project(id);
    if (!p) return el('span', (cls || 'plink'), id === 'unassigned' ? 'no project' : id);
    var b = button(cls || 'plink', id, goBeep('p:' + id));
    b.title = p.name + ': its page';
    return b;
  }
  /** The prompt cache in words: 'soon' in its last 10 minutes, 'cold' once closed. */
  function cacheState(c, now) {
    if (!c) return null;
    var left = c.expires - now;
    if (left > 600) return { cls: '', short: 'cache ' + Math.ceil(left / 60) + ' min', text: 'Cache ' + dur(left) + ' left' };
    if (left > 0) return { cls: 'soon', short: 'cache ' + Math.ceil(left / 60) + ' min', text: 'Cache closes in ' + dur(left) + '. Answer before then to keep the next message cheap.' };
    var cost = c.coldUsd != null && c.warmUsd != null ? ', about ' + money(c.coldUsd) + ' instead of ' + money(c.warmUsd) : '';
    return { cls: 'cold', short: 'cache closed', text: 'Cache closed ' + dur(-left) + ' ago: the next message writes ' + Math.round(c.tokens / 1000) + 'k tokens again' + cost + '.' };
  }
  var NS = 'http://www.w3.org/2000/svg';
  function sv(tag, attrs) { var e = document.createElementNS(NS, tag); Object.keys(attrs || {}).forEach(function (k) { e.setAttribute(k, attrs[k]); }); return e; }
  /** The ring: time left on the session's prompt cache (live for a working session). */
  function ring(s, now, size) {
    var r = size / 2 - 4, C = 2 * Math.PI * r, frac = 0, color = 'var(--l-strong)', big = '?', small = 'no cache yet', label;
    if (s.state === 'working') { frac = 1; color = 'var(--info)'; big = 'live'; small = ''; label = 'Working; its cache stays warm'; }
    else if (s.cache) {
      var left = s.cache.expires - now;
      if (left > 0) {
        frac = Math.min(1, left / (s.cache.ttl || 3600)); color = left <= 600 ? 'var(--warn)' : 'var(--gold-ink)';
        big = String(Math.ceil(left / 60)); small = 'min left'; label = 'Cache closes in ' + dur(left);
      } else { color = 'var(--err)'; big = 'closed'; small = Math.round(-left / 60) < 60 ? Math.round(-left / 60) + 'm ago' : Math.round(-left / 3600) + 'h ago'; label = 'Cache closed ' + dur(-left) + ' ago'; }
    }
    var svg = sv('svg', { width: size, height: size, viewBox: '0 0 ' + size + ' ' + size, role: 'img', 'class': 'ring' });
    svg.setAttribute('aria-label', label || 'No cache figures for this session yet');
    var c = size / 2;
    svg.appendChild(sv('circle', { cx: c, cy: c, r: r, fill: 'none', 'stroke-width': 4, 'class': 'track' }));
    var arc = sv('circle', { cx: c, cy: c, r: r, fill: 'none', 'stroke-width': 4, 'stroke-linecap': 'round', 'stroke-dasharray': (frac * C) + ' ' + C, transform: 'rotate(-90 ' + c + ' ' + c + ')' });
    arc.style.stroke = color;
    svg.appendChild(arc);
    var t1 = sv('text', { x: c, y: c + 2, 'text-anchor': 'middle', 'class': 'big' }); t1.textContent = big;
    if (big.length > 2) t1.style.fontSize = '10px';
    var t2 = sv('text', { x: c, y: c + 12, 'text-anchor': 'middle', 'class': 'small' }); t2.textContent = small;
    add(svg, t1, t2);
    return svg;
  }
  /** What the session says or asks. */
  function sayFor(s, box) {
    var d = s.detail || {};
    if (s.state === 'permission' && d.request) {
      add(box, el('div', 'say', 'Wants to use ' + d.request.tool + ':'), el('code', 'code', d.request.summary || ''));
    } else if (s.state === 'question') {
      var can = askable(s), st = can ? pickState(s) : null;
      (d.questions || []).forEach(function (q, i) {
        box.appendChild(el('div', 'say', q.question));
        if (q.options && q.options.length) {
          var o = el('div', 'opts');
          q.options.forEach(function (x) {
            if (!can) { o.appendChild(el('span', 'chip', x)); return; }
            var on = st[i].sel.indexOf(x) >= 0;
            var b = button('chip pick' + (on ? ' on' : ''), x, function () {
              var p = st[i], at = p.sel.indexOf(x);
              if (q.multiSelect) { if (at >= 0) p.sel.splice(at, 1); else p.sel.push(x); }
              else { p.sel = at >= 0 ? [] : [x]; p.other = ''; }
              leaveBox(); beep('tab'); live.sig = ''; renderLive();
            });
            b.setAttribute('aria-pressed', String(on));
            o.appendChild(b);
          });
          if (can && q.multiSelect) o.appendChild(el('span', 'pickhint', 'pick any'));
          box.appendChild(o);
        }
        if (can) {
          var inp = el('input', 'qother');
          inp.type = 'text'; inp.maxLength = 2000; inp.value = st[i].other; inp.autocomplete = 'off';
          inp.placeholder = q.options && q.options.length ? (q.multiSelect ? 'And anything else' : 'Or type your own answer') : 'Your answer';
          inp.setAttribute('aria-label', 'Your own answer to: ' + q.question);
          inp.oninput = function () { st[i].other = inp.value; syncSend(s); };
          inp.onkeydown = function (e) { if (e.key === 'Enter' && !e.isComposing && readyToSend(s)) { e.preventDefault(); var b = document.querySelector('[data-send="' + CSS.escape(qKey(s)) + '"]'); if (b && !b.disabled) b.click(); } };
          box.appendChild(inp);
        }
      });
      if (!(d.questions || []).length) box.appendChild(el('div', 'say', 'Asking you a question in VS Code.'));
    } else if (s.state === 'waiting') {
      var txt = d.text || 'Claude finished without a message.', long = txt.length > 260 || txt.split('\n').length > 6;
      var t = el('div', 'say' + (openTexts[s.session] ? ' open' : long ? ' clipped' : ''), txt);
      if (long) {
        t.title = openTexts[s.session] ? 'Show less' : 'Show the whole message';
        t.onclick = function () { openTexts[s.session] = !openTexts[s.session]; live.sig = ''; renderLive(); };
      }
      box.appendChild(t);
    } else if (s.state === 'working') {
      box.appendChild(el('div', 'say muted', 'Working. Nothing needs you here.'));
    }
  }
  function cacheLine(s, now) {
    var w = Object.prototype.hasOwnProperty.call(NEED, s.state) && cacheState(s.cache, now);
    if (!w || !w.cls) return null;
    var p = el('p', 'cachewarn' + (w.cls === 'soon' ? ' soon' : ''));
    add(p, ic(I.warning), el('span', null, w.text));
    p.title = 'Claude Code\'s prompt cache for this session. A message sent after it closes writes the whole conversation again instead of reading it. ' + AI_NOTE;
    return p;
  }
  function decide(s, decision, box) {
    leaveBox();
    box.querySelectorAll('button').forEach(function (x) { x.disabled = true; });
    beep(decision === 'allow' ? 'allow' : 'deny');
    api('/live/' + encodeURIComponent(s.session) + '/decision', { request: s.detail.request.id, decision: decision })
      .then(function () { live.decided[s.session + ' ' + s.detail.request.id] = decision; cardToast = sessLabel(s) + ': ' + (decision === 'allow' ? 'allowed, carrying on' : s.state === 'question' ? 'dismissed' : 'denied'); })
      .catch(function () { cardToast = sessLabel(s) + ': already answered in VS Code'; live.decided[s.session + ' ' + s.detail.request.id] = 'answered'; })
      .then(function () { live.sig = ''; loadLive(); });
  }
  function closeSession(s, box) {
    leaveBox();
    box.querySelectorAll('button').forEach(function (x) { x.disabled = true; });
    beep('done');
    cardToast = sessLabel(s) + ': closed';
    api('/live/' + encodeURIComponent(s.session) + '/close', {})
      .catch(function () { /* ended or closed meanwhile: the reload shows it */ })
      .then(function () { live.sig = ''; loadLive(); });
  }
  /** A session's buttons: Allow and Deny for a permission; Open in VS Code; Done. */
  function sessionActs(s, box, phone) {
    var d = s.detail || {}, folder = sessionFolder(s);
    if (s.state === 'permission' && d.request) {
      var done = live.decided[s.session + ' ' + d.request.id] || s.decision;
      if (done) box.appendChild(el('span', 'note', done === 'answered' ? 'Already answered in VS Code' : (done === 'allow' ? 'Allowed' : 'Denied') + ', carrying on'));
      else add(box, button('btn', 'Allow', function () { decide(s, 'allow', box); }, I.check), button('btn2', 'Deny', function () { decide(s, 'deny', box); }, I.close));
    }
    if (s.state === 'question' && d.request) {
      var got = live.decided[qKey(s)] || s.decision;
      if (got) box.appendChild(el('span', 'note', got === 'answered' ? 'Already answered in VS Code' : got === 'deny' ? 'Dismissed' : 'Answered, carrying on'));
      else {
        var send = button('btn', 'Send', function () { answerQuestion(s, box); }, I.check);
        send.setAttribute('data-send', qKey(s)); send.disabled = !readyToSend(s);
        send.title = 'Send these answers to the session, as if picked in VS Code';
        var dis = button('btn2', 'Dismiss', function () { decide(s, 'deny', box); }, I.close);
        dis.title = 'Close the question without answering: Claude is told you dismissed it';
        add(box, send, dis);
      }
    }
    if (folder && !phone) {
      var a = el('a', s.state === 'permission' || s.state === 'working' ? 'btn2' : 'btn');
      add(a, ic(I.ext), document.createTextNode(s.state === 'question' || s.state === 'waiting' ? 'Open in VS Code' : 'Open'));
      a.href = folderUrl(folder);
      a.title = 'Bring ' + folder + ' forward in VS Code. The session is one of its Claude tabs.';
      a.onclick = function () { beep('tab'); };
      box.appendChild(a);
    }
    if (s.state !== 'working') {
      var b = button('btn2', 'Done', function () { closeSession(s, box); }, I.check);
      b.title = 'Finished with it: take it off this list. Using it again in VS Code brings it back.';
      box.appendChild(b);
    }
    return box;
  }

  // ── Sessions view ──────────────────────────────────────────────────────────
  function renderSessions(animate) {
    if (!last) return;
    renderSlider(!!animate);
    var phone = isPhone(), mode = phone ? phoneView : sessMode(), need = needing(), work = working();
    seg($('phoneSeg'), [['cards', 'Cards', I.cards], ['wall', 'Wall', I.layout], ['timeline', 'Timeline', I.time]], phoneView, function (k) { beep('tab'); phoneView = k; renderSessions(false); });
    var nw = waitingCount();
    var sl = statusLine(nowS()), head = $('sessHead');
    head.textContent = '';
    add(head, el('span', 'sdot ' + sl.level), document.createTextNode(sl.text));
    renderAlerts($('alerts'), sl.alerts);
    $('sessHint').textContent = mode === 'timeline' ? 'Bars are time worked today, coloured by where each project is now: working, waiting on you, or closed.'
      : 'Each ring is the time left on that session\'s prompt cache. Click a project\'s name for its page.';
    if (mode === 'cards' && !phone) mode = 'wall';
    $('cards').hidden = mode !== 'cards'; $('wall').hidden = mode !== 'wall'; $('timeline').hidden = mode !== 'timeline';
    if (mode === 'cards') renderCards(); else if (mode === 'wall') renderWall(); else renderTimeline();
    renderWorkers(nowS());
  }
  function tile(s, now) {
    var cs = s.cache && cacheState(s.cache, now);
    var t = el('article', 'panel tile' + (s.state === 'working' ? ' working' : cs && cs.cls === 'cold' ? ' cold' : ''));
    t.id = 'tile-' + s.session;
    var who = add(el('div', 'who'), titleEl(s), sessionName(s), kindEl(s.state), el('span', 'when', whenText(s, now)));
    t.appendChild(add(el('div', 'tile-h'), ring(s, now, 52), who, sumBtn('session', s.session, titleOf(s) ? '"' + titleOf(s) + '"' : ownerOf(s) + ' session', 'icb tile-sum', true)));
    sayFor(s, t);
    add(t, cacheLine(s, now));
    t.appendChild(sessionActs(s, el('div', 'acts'), false));
    return t;
  }
  function renderWall() {
    var box = $('wall'), now = nowS(), list = needing().concat(working());
    box.textContent = '';
    if (!list.length) { box.appendChild(el('p', 'empty', 'No Claude Code session is open. Each one shows here while it runs.')); return; }
    list.forEach(function (s) { box.appendChild(tile(s, now)); });
  }

  /** Today on a timeline: each project's stretches of work (the hub's /stretches), each working
   *  session's bar up to now, each waiting session's cache window, the check-ins due today, and now.
   *  The hub only has a session's time once some session ends (the hook sends it then), and a reply
   *  in progress has no end yet, so a working session's current stretch is drawn from the live
   *  state: from when it started working (its `since`) to now. Drawing only; hours are unchanged. */
  function renderTimeline() {
    var box = $('timeline'), now = nowS(), today = last.today;
    box.textContent = '';
    var dayStart = now - Math.round(hourOf(now) * 3600) - (now % 60);
    var at = function (ts) { return (ts - dayStart) / 3600; };
    var st = last.stretches || [], minH = 7, maxH = Math.min(24, Math.max(20, Math.ceil(at(now) + 1.25)));
    var busy = working();
    st.concat(busy.map(function (s) { return { start: Math.max(dayStart, s.since) }; })).forEach(function (x) { minH = Math.min(minH, Math.floor(at(x.start))); });
    minH = Math.max(0, minH);
    var pct = function (h) { return Math.max(0, Math.min(100, ((h - minH) / (maxH - minH)) * 100)); };
    var hoursToday = {};
    (last.daily.rows || []).forEach(function (r) { if (r.date === today) hoursToday[r.project] = (hoursToday[r.project] || 0) + r.hours; });
    var lanes = {}, order = [];
    function lane(id) { if (!lanes[id]) { lanes[id] = { id: id, bars: [], live: [], s: null }; order.push(id); } return lanes[id]; }
    st.forEach(function (x) { lane(x.project).bars.push(x); });
    busy.forEach(function (s) { lane(ownerOf(s)).live.push(s); });
    needing().concat(busy).forEach(function (s) { var l = lane(ownerOf(s)); if (!l.s || (NEED[s.state] !== undefined && (l.s.state === 'working' || NEED[s.state] < NEED[l.s.state]))) l.s = s; });
    var rank = function (l) { return l.s ? (l.s.state === 'working' ? 1 : 0) : 2; };
    var list = order.map(function (id) { return lanes[id]; })
      .sort(function (a, b) { return rank(a) - rank(b) || (hoursToday[b.id] || 0) - (hoursToday[a.id] || 0); });

    var wrap = el('section', 'panel tl'); wrap.setAttribute('aria-label', 'Today on a timeline');
    var scroll = el('div', 'tl-scroll'), inner = el('div', 'tl-in');
    var axis = add(el('div', 'tl-row axis'), el('div', 'tl-name'), el('div', 'tl-track'), el('div', 'tl-h lbl', 'Hours'));
    var ticks = [];
    for (var h = Math.ceil(minH / 2) * 2; h < maxH; h += 2) ticks.push(h);
    ticks.forEach(function (h) {
      var t = el('span', 'tl-tick mono', h === 0 || h === 24 ? '12 am' : h < 12 ? h + ' am' : h === 12 ? '12 pm' : (h - 12) + ' pm');
      t.style.left = pct(h) + '%'; axis.children[1].appendChild(t);
    });
    var nowTag = el('span', 'tl-now mono', 'now'); nowTag.style.left = pct(at(now)) + '%'; axis.children[1].appendChild(nowTag);
    inner.appendChild(axis);
    var pins = (last.due || []).filter(function (d) { return d.date === today && d.time; });
    if (pins.length) {
      var prow = add(el('div', 'tl-row pins'), add(el('div', 'tl-name'), el('span', 'lbl', 'Due today')), el('div', 'tl-track'), el('div', 'tl-h'));
      pins.forEach(function (d) {
        var hh = Number(d.time.slice(0, 2)) + Number(d.time.slice(3, 5)) / 60;
        var pin = el('span', 'tl-pin' + (hh < at(now) ? ' past' : '')); pin.style.left = pct(hh) + '%';
        var lbl = el('span', 'tl-pinlbl', d.project + ': ' + (d.what.length > 34 ? d.what.slice(0, 33) + '…' : d.what)); lbl.style.left = 'calc(' + pct(hh) + '% + 8px)';
        lbl.title = d.time + ' ' + d.what;
        add(prow.children[1], pin, lbl);
      });
      inner.appendChild(prow);
    }
    if (!list.length) inner.appendChild(el('p', 'empty', 'No time yet today.'));
    // A project is in one of three states, as a Claude Code session is: working, waiting on the owner
    // (its turn, a question or a quick yes), or closed (ended, or Done here). Its bars take that state's
    // colour, so a finished project never looks like it is back on the owner's desk (2026-11-27).
    var BAR = { working: 'var(--info)', waiting: 'var(--warn)', closed: 'var(--l-strong)' }, shown = {};
    list.forEach(function (l) {
      var s = l.s, needs = s && s.state !== 'working', state = !s ? 'closed' : needs ? 'waiting' : 'working';
      shown[state] = 1;
      var name = add(el('div', 'tl-name'), projLink(l.id));
      name.appendChild(s ? kindEl(s.state, KIND[s.state][0] + (needs ? ' · ' + dur(now - s.since) : '')) : add(el('span', 'kind muted'), ic(I.check), document.createTextNode('Closed')));
      var track = el('div', 'tl-track');
      l.bars.forEach(function (b) {
        var bar = el('span', 'tl-bar ' + state), a = pct(at(b.start)), z = pct(at(b.end));
        bar.style.left = a + '%'; bar.style.width = Math.max(0.3, z - a) + '%';
        bar.style.background = BAR[state];
        bar.title = clock(b.start) + ' to ' + clock(b.end) + (state === 'closed' ? ', closed' : state === 'waiting' ? ', now waiting on you' : '');
        track.appendChild(bar);
      });
      // Working now: always the working colour, even when another session in this project waits.
      l.live.forEach(function (w) {
        var from = Math.max(dayStart, w.since), bar = el('span', 'tl-bar live'), a = pct(at(from)), z = pct(at(now));
        bar.style.left = a + '%'; bar.style.width = Math.max(0.3, z - a) + '%';
        bar.style.background = 'var(--info)';
        bar.title = clock(from) + ' to now, working' + (titleOf(w) ? ': ' + titleOf(w) : '');
        track.appendChild(bar);
      });
      if (needs && s.cache) {
        var c0 = pct(at(s.cache.expires - (s.cache.ttl || 3600))), c1 = pct(at(s.cache.expires)), left = s.cache.expires - now;
        var color = left <= 0 ? 'var(--err)' : left <= 600 ? 'var(--warn)' : 'var(--gold-ink)';
        var win = el('span', 'tl-cache'); win.style.left = c0 + '%'; win.style.width = Math.max(0.3, c1 - c0) + '%'; win.style.borderColor = color;
        var lbl = el('span', 'tl-cachelbl mono', left <= 0 ? 'closed ' + clock(s.cache.expires) : Math.ceil(left / 60) + ' min left');
        lbl.style.left = 'calc(' + c1 + '% + 6px)'; lbl.style.color = color;
        add(track, win, lbl);
        shown[left <= 0 ? 'cacheClosed' : 'cache'] = 1;
      }
      inner.appendChild(add(el('div', 'tl-row'), name, track, el('div', 'tl-h mono', hoursToday[l.id] ? fmt1(hoursToday[l.id]) + ' h' : '')));
    });
    var lines = el('div', 'tl-lines'); lines.setAttribute('aria-hidden', 'true');
    ticks.forEach(function (h) { var i = el('i'); i.style.left = pct(h) + '%'; lines.appendChild(i); });
    var nb = el('b'); nb.style.left = pct(at(now)) + '%'; lines.appendChild(nb);
    inner.appendChild(lines);
    scroll.appendChild(inner); wrap.appendChild(scroll);
    // The legend names only what is on the timeline now: a cache window is there only while a
    // session waits on the owner, so its entries come and go with it.
    var legend = el('div', 'tl-legend');
    [['working', BAR.working, 'working', false], ['waiting', BAR.waiting, 'waiting on you', false], ['closed', BAR.closed, 'closed', false],
      ['cache', 'var(--gold-ink)', 'prompt cache while it waits (an hour from its last reply)', true], ['cacheClosed', 'var(--err)', 'cache closed', true]].forEach(function (x) {
      if (!shown[x[0]]) return;
      var sw = el('i'); if (x[3]) { sw.style.border = '1px dashed ' + x[1]; } else sw.style.background = x[1];
      legend.appendChild(add(el('span', 'lg-' + x[0]), sw, document.createTextNode(x[2])));
    });
    if (legend.childNodes.length) wrap.appendChild(legend);
    box.appendChild(wrap);
    var need = needing();
    if (need.length) {
      var wl = el('div', 'waitlist');
      need.forEach(function (s) {
        var d = s.detail || {}, line = s.state === 'permission' && d.request ? d.request.tool + ': ' + (d.request.summary || '')
          : s.state === 'question' ? ((d.questions || [])[0] || {}).question || 'A question' : (d.text || '').split('\n').filter(Boolean).pop() || 'Waiting for you';
        var r = add(el('div', 'panel waitrow'), ic(KIND[s.state][2], KIND[s.state][1]), titleEl(s, 'inl'), sessionName(s), el('span', 'line', line));
        sessionActs(s, r, false);
        wl.appendChild(r);
      });
      box.appendChild(wl);
    }
  }

  /** The phone: one thing at a time. Sessions waiting on you first, then what is due today. Later
   *  moves a card to the back of the pile. */
  function dueToday() {
    var t = last.today;
    return (last.due || []).filter(function (d) { return d.date <= t && (d.kind === 'task' || d.kind === 'overdue'); });
  }
  function renderCards() {
    var box = $('cards'), now = nowS();
    box.textContent = '';
    var q = needing().map(function (s) { return { id: 's:' + s.session, s: s }; })
      .concat(dueToday().map(function (d) { return { id: 'd:' + d.project + ':' + d.what, d: d }; }));
    var fresh = q.filter(function (x) { return !cardSkip[x.id]; }), later = q.filter(function (x) { return cardSkip[x.id]; });
    q = fresh.concat(later);
    if (!fresh.length && later.length) cardSkip = {};
    var top = add(el('div', 'card-top'), el('span', 'toast', cardToast), el('span', 'mono muted', q.length ? '1 of ' + q.length : ''));
    top.firstChild.setAttribute('role', 'status');
    box.appendChild(top);
    var x = q[0];
    if (!x) {
      var w = working().length, wk = busyWorkers(nowS()).length, busy = [], nextDue = (last.due || []).filter(function (d) { return d.date === last.today && d.time && d.time > hmFmt.format(new Date()); })[0];
      if (w) busy.push(w + ' session' + (w > 1 ? 's' : ''));
      if (wk) busy.push(wk + ' worker' + (wk > 1 ? 's' : ''));
      var clear = add(el('div', 'clear' + (lastCard ? ' pop' : '')), ic(I.passFilled), el('b', null, 'All clear.'),
        el('span', 'muted', 'Nothing is waiting on you.' + (busy.length ? ' ' + busy.join(' and ') + (w + wk > 1 ? ' are' : ' is') + ' working.' : '') + (nextDue ? ' Next: ' + nextDue.project + ' at ' + nextDue.time + '.' : '')));
      box.appendChild(clear);
      lastCard = '';
      return;
    }
    var later_ = function () { beep('tab'); cardSkip[x.id] = 1; cardToast = ''; renderCards(); };
    var card = el('article', 'card' + (x.id !== lastCard ? ' pop' : '')), acts = el('div', 'card-acts');
    lastCard = x.id;
    if (x.s) {
      var s = x.s, cs = s.cache && cacheState(s.cache, now);
      if (cs && cs.cls === 'cold') card.classList.add('cold');
      add(card, kindEl(s.state), add(el('div'), titleEl(s, 'big'), sessionName(s), el('div', 'when', whenText(s, now))));
      sayFor(s, card);
      if (cs) { var cl = cacheLine(s, now); card.appendChild(cl || el('span', 'mono muted', cs.text)); }
      var d = s.detail || {};
      if (s.state === 'permission' && d.request && !(live.decided[s.session + ' ' + d.request.id] || s.decision)) {
        add(acts, button('btn', 'Allow', function () { decide(s, 'allow', acts); }, I.check),
          add(el('div', 'row2'), button('btn2', 'Deny', function () { decide(s, 'deny', acts); }, I.close), button('btn2', 'Later', later_)));
      } else {
        add(acts, button('btn', 'Done', function () { closeSession(s, acts); }, I.check), add(el('div', 'row2'), button('btn2', 'Later', later_)));
      }
    } else {
      var p = project(x.d.project);
      var k = el('span', 'kind'); k.style.color = 'var(--err)'; add(k, ic(I.error), document.createTextNode(x.d.kind === 'overdue' ? 'Overdue' : 'Due today'));
      add(card, k, add(el('div'), projLink(x.d.project), el('div', 'when', x.d.kind === 'overdue' ? 'was due ' + shortDate(x.d.date) : 'due today')), el('div', 'say', x.d.what));
      if (p) {
        var tb = taskBtn(p, { task: x.d.what }, acts, 'done', 'btn');
        if (tb) tb.addEventListener('click', function () { cardToast = x.d.project + ': done'; });
        add(acts, tb, add(el('div', 'row2'), button('btn2', 'Open project', goBeep('p:' + p.id), I.folder), button('btn2', 'Later', later_)));
      } else acts.appendChild(button('btn2', 'Later', later_));
    }
    add(box, card, acts);
  }

  // ── The sliding figures: today, the last 7 days, all time ────────────────────
  function slides() {
    var t = last.today, from7 = addDays(t, -6), rows = last.daily.rows || [], use = last.daily.usage || [];
    var sumH = function (keep) { var h = 0; rows.forEach(function (r) { if (keep(r)) h += r.hours; }); return h; };
    var sumU = function (keep) { var u = { usd: 0, tokens: 0 }; use.forEach(function (r) { if (keep(r)) { u.usd += r.usd; u.tokens += r.tokens; } }); return u; };
    var isToday = function (r) { return r.date === t; }, in7 = function (r) { return r.date >= from7 && r.date <= t; };
    var projs = function (keep) { var m = {}; rows.forEach(function (r) { if (keep(r) && r.project !== 'unassigned' && r.hours > 0) m[r.project] = 1; }); return Object.keys(m).length; };
    var need = waitingCount(), work = working().length, tt = last.tToday && last.tToday.total, tw = last.tWeek && last.tWeek.total, ta = last.tAll && last.tAll.total;
    var hT = sumH(isToday), uT = sumU(isToday), h7 = sumH(in7), u7 = sumU(in7);
    var named = function (t_) { return ((t_ && t_.rows) || []).filter(function (r) { return r.key !== 'unassigned'; }); };
    var busy = named(last.tWeek)[0], perDay = {};
    rows.forEach(function (r) { if (in7(r)) perDay[r.date] = (perDay[r.date] || 0) + r.hours; });
    var bd = Object.keys(perDay).sort(function (a, b) { return perDay[b] - perDay[a]; })[0];
    var due7 = (last.due || []).filter(function (d) { return d.date >= t && d.date <= addDays(t, 6); }).length;
    var all = named(last.tAll), byHours = all.slice().sort(function (a, b) { return b.hours - a.hours; })[0], byTok = all.slice().sort(function (a, b) { return b.tokens - a.tokens; })[0];
    var firstSeen = all.reduce(function (m, r) { return r.first && (!m || r.first < m) ? r.first : m; }, 0);
    var C = function (label, value, sub, color) { return { label: label, value: value, sub: sub || '', color: color || '' }; };
    return [
      { title: 'Today', sub: longDay(t), cells: [
        C('Need you', String(need), need ? (need === 1 ? 'session waiting' : 'sessions waiting') : 'all clear', need ? 'var(--warn)' : ''),
        C('Working', String(work), work === 1 ? 'session running' : 'sessions running', work ? 'var(--info)' : ''),
        C('Hours', fmt1(hT) + ' h', 'in ' + projs(isToday) + ' projects'),
        C('API value', money(uT.usd), 'not a charge'),
        C('Tokens', tokens(uT.tokens), 'read and written'),
        C('Sessions', tt ? String(tt.sessions) : '–', 'used today') ] },
      { title: '7 days', sub: shortDate(from7) + ' to ' + shortDate(t), cells: [
        C('Hours', fmt1(h7) + ' h', 'in ' + projs(in7) + ' projects'),
        C('API value', money(u7.usd), 'not a charge'),
        C('Tokens', tokens(u7.tokens), tw ? tw.sessions + ' sessions' : 'read and written'),
        C('Busiest project', busy ? fmt1(busy.hours) + ' h' : '–', busy ? busy.key : ''),
        C('Busiest day', bd ? fmt1(perDay[bd]) + ' h' : '–', bd ? weekday(bd) + ' ' + shortDate(bd) : ''),
        C('Next 7 days', String(due7), 'tasks and check-ins due') ] },
      { title: 'All time', sub: firstSeen ? 'since tracking began on ' + shortDate(dayMel(firstSeen)) : 'every project, every session', cells: ta ? [
        C('Hours', fmt1(ta.hours) + ' h', 'in ' + all.filter(function (r) { return r.hours > 0; }).length + ' projects'),
        C('API value', money(ta.usd), 'not a charge'),
        C('Tokens', tokens(ta.tokens), 'read and written'),
        C('Sessions', String(ta.sessions), 'in Claude Code'),
        C('Most hours', byHours ? fmt1(byHours.hours) + ' h' : '–', byHours ? byHours.key : ''),
        C('Most tokens', byTok ? tokens(byTok.tokens) : '–', byTok ? byTok.key : '') ] : [C('All time', '–', 'the hub has not sent these figures yet')] },
    ];
  }
  function renderSlider(animate) {
    var box = $('slider'), list = slides(), s = list[slideAt % list.length];
    box.textContent = '';
    var nav = el('span', 'slider-nav');
    list.forEach(function (x, i) {
      var d = el('button', 'dot'); d.type = 'button'; d.appendChild(el('i'));
      d.setAttribute('aria-label', x.title); d.setAttribute('aria-pressed', String(i === slideAt));
      d.onclick = function () { beep('tab'); slideAt = i; renderSlider(true); };
      nav.appendChild(d);
    });
    var prev = button('icb', null, function () { beep('tab'); slideAt = (slideAt + list.length - 1) % list.length; renderSlider(true); }, I.chevL);
    var next = button('icb', null, function () { beep('tab'); slideAt = (slideAt + 1) % list.length; renderSlider(true); }, I.chevR);
    prev.setAttribute('aria-label', 'Previous figures'); next.setAttribute('aria-label', 'Next figures');
    add(nav, prev, next);
    var daySum = sumBtn('day', last.today, 'Today, ' + longDay(last.today), 'lnk sum-lnk');
    box.appendChild(add(el('div', 'slider-h'), el('span', 'lbl', s.title), el('span', 'sub', s.sub), daySum, nav));
    var cells = el('div', 'cells' + (animate ? ' anim' : ''));
    s.cells.forEach(function (c) {
      var v = el('span', 'v mono', c.value); if (c.color) v.style.color = c.color;
      var cell = add(el('div', 'cell'), el('span', 'lbl', c.label), v, el('span', 's', c.sub));
      if (c.label === 'API value') cell.title = AI_NOTE;
      cells.appendChild(cell);
    });
    box.appendChild(cells);
  }

  // ── All projects: one card each, this week and all time ─────────────────────
  function weekRows() { return rowsBy(last.tWeek); }
  function allRows() { return rowsBy(last.tAll); }
  function momOf(id) { var r = ((last.mom && last.mom.projects) || []).filter(function (x) { return x.id === id; })[0]; return r || { momentum: 0, week: 0, lastAt: 0 }; }
  function dailyOf(id) {
    var t = last.today, start = addDays(t, -(CHART_DAYS - 1)), per = {};
    (last.daily.rows || []).forEach(function (r) { if (r.project === id) per[r.date] = (per[r.date] || 0) + r.hours; });
    var out = [];
    for (var d = start; d <= t; d = addDays(d, 1)) out.push({ date: d, h: per[d] || 0 });
    return out;
  }
  var STATUS = { active: 0, paused: 1, done: 2, archived: 3 };
  function sortedProjects(how) {
    var wk = weekRows(), al = allRows();
    var w = function (p) { return wk[p.id] ? wk[p.id].hours : momOf(p.id).week || 0; }, a = function (p) { return al[p.id] ? al[p.id].hours : 0; };
    return last.projects.slice().sort(function (x, y) {
      var st = (STATUS[x.status] || 0) - (STATUS[y.status] || 0);
      if (how === 'az') return x.id.localeCompare(y.id);
      if (st) return st;
      if (how === 'all') return a(y) - a(x) || w(y) - w(x);
      if (how === 'momentum') return momOf(y.id).momentum - momOf(x.id).momentum || w(y) - w(x);
      return w(y) - w(x) || momOf(y.id).momentum - momOf(x.id).momentum || a(y) - a(x);
    });
  }
  function liveOf(id) {
    return needing().filter(function (s) { return ownerOf(s) === id; })[0] || working().filter(function (s) { return ownerOf(s) === id; })[0] || null;
  }
  function spark(id) {
    var days = dailyOf(id), max = 0, box = el('span', 'spark');
    box.setAttribute('aria-hidden', 'true');
    days.forEach(function (d) { max = Math.max(max, d.h); });
    days.forEach(function (d, i) {
      var b = el('i', d.h ? (i === days.length - 1 ? 't' : null) : 'z');
      b.style.height = (d.h ? Math.max(10, 100 * d.h / (max || 1)) : 4) + '%';
      box.appendChild(b);
    });
    return box;
  }
  // ── Progress (PROJECT.md v1.2, 2026-11-25): stage, phases (done / now / todo), who it waits on and
  // what blocks it, kept true by each project's own sessions. The share done is phases done of all.
  var PHASE = { done: [I.passFilled, 'done'], now: [I.dot, 'in progress'], todo: [I.circle, 'to do'] };
  function progressOf(p) {
    var g = p && p.progress;
    if (!g) return null;
    var phases = (g.phases || []).map(function (x) { var k = Object.keys(x)[0]; return { name: k, state: PHASE[x[k]] ? x[k] : 'todo' }; });
    var done = phases.filter(function (x) { return x.state === 'done'; }).length, cur = phases.filter(function (x) { return x.state === 'now'; })[0];
    return { stage: g.stage || (cur ? cur.name : ''), phases: phases, done: done, pct: phases.length ? Math.round(100 * done / phases.length) : null, waiting: g.waiting || '', blocked: g.blocked || '' };
  }
  function waitingText(g) { return (g.waiting ? 'Waiting on ' + (g.waiting === 'me' ? 'you' : g.waiting) : 'Blocked') + (g.blocked ? ': ' + g.blocked : ''); }
  function progressBar(g) {
    var bar = el('span', 'lim-bar pg-bar'), fill = el('span', 'lim-fill pg-fill');
    fill.style.width = (g.pct ? Math.max(2, g.pct) : 0) + '%';
    bar.appendChild(fill);
    bar.setAttribute('role', 'img'); bar.setAttribute('aria-label', g.done + ' of ' + g.phases.length + ' phases done');
    return bar;
  }
  /** Active projects whose PROJECT.md says they wait on you. */
  function waitingOnMe() {
    return (last.projects || []).filter(function (p) { var g = progressOf(p); return p.status === 'active' && g && g.waiting === 'me'; });
  }
  function waitingRow(p) {
    var g = progressOf(p), row = el('div', 'prow');
    add(row, ic(I.warning, 'var(--warn)'), el('span', 'what', waitingText(g)), el('span', 'src', p.id));
    return add(row, add(el('span', 'acts'), button('lnk', 'Project', goBeep('p:' + p.id))));
  }
  function progressPanel(p, g) {
    var sec = el('section', 'panel pg'); sec.setAttribute('aria-label', 'Progress');
    sec.appendChild(add(el('div', 'list-h'), el('span', 'lbl', 'Progress'), el('span', 'muted', 'from PROJECT.md' + (p.updated ? ', updated ' + shortDate(p.updated) : ''))));
    var row = el('div', 'pg-row');
    if (g.stage) row.appendChild(el('span', 'chip', g.stage));
    if (g.pct != null) add(row, progressBar(g), el('span', 'mono pg-pc', g.pct + '%'), el('span', 'muted', g.done + ' of ' + g.phases.length + ' phases done'));
    sec.appendChild(row);
    if (g.phases.length) {
      var ol = el('ol', 'pg-phases');
      g.phases.forEach(function (x) {
        var li = el('li', 'pg-ph ' + x.state);
        li.title = x.name + ': ' + PHASE[x.state][1];
        add(li, ic(PHASE[x.state][0]), el('span', null, x.name), el('span', 'vh', ', ' + PHASE[x.state][1]));
        ol.appendChild(li);
      });
      sec.appendChild(ol);
    }
    if (g.waiting || g.blocked) {
      var me = g.waiting === 'me';
      sec.appendChild(add(el('div', 'pg-wait' + (me ? ' me' : '')), ic(me || !g.waiting ? I.warning : I.time), el('span', null, waitingText(g))));
    }
    return sec;
  }
  function renderProjects() {
    var box = $('vProjects'), how = lsGet(K.sort) || 'week', wk = weekRows(), al = allRows(), ta = last.tAll && last.tAll.total;
    box.textContent = '';
    var named = ((last.tAll && last.tAll.rows) || []).filter(function (r) { return r.key !== 'unassigned' && r.hours > 0; });
    var first = named.reduce(function (m, r) { return r.first && (!m || r.first < m) ? r.first : m; }, 0);
    var sum = ta ? fmt1(ta.hours) + ' h in ' + named.length + ' projects' + (first ? ' since ' + shortDate(dayMel(first)) : '') + ' · ' + money(ta.usd) + ' API value · ' + tokens(ta.tokens) + ' tokens · ' + ta.sessions + ' sessions' : last.projects.length + ' projects';
    var sortBox = el('div', 'seg'); sortBox.setAttribute('role', 'group'); sortBox.setAttribute('aria-label', 'Sort projects'); sortBox.style.marginLeft = 'auto';
    seg(sortBox, [['week', '7 days'], ['all', 'All time'], ['momentum', 'Momentum'], ['az', 'A to Z']], how, function (k) { beep('tab'); lsSet(K.sort, k); renderProjects(); });
    box.appendChild(add(el('div', 'pv-head'), el('h1', null, 'All projects'), el('span', 'muted', sum), sortBox));
    var grid = el('div', 'pgrid');
    sortedProjects(how).forEach(function (p) {
      var w = wk[p.id], a = al[p.id], s = liveOf(p.id);
      var c = el('button', 'pcard' + (p.status !== 'active' ? ' quiet' : '')); c.type = 'button';
      c.onclick = goBeep('p:' + p.id);
      c.title = p.name;
      var topRow = add(el('span', 'top'), ic(I.folder, 'var(--gold-ink)'), el('b', null, p.id));
      if (s) { var lv = el('span', 'live'); lv.style.color = KIND[s.state][1]; add(lv, add(ic(I.dot), null), document.createTextNode(KIND[s.state][3])); lv.firstChild.classList.add('pulse'); topRow.appendChild(lv); }
      var meta = [p.name !== p.id ? p.name : null, p.client, (p.tags || []).join(', '), p.status !== 'active' ? p.status : null].filter(Boolean).join(' · ');
      var figs = add(el('span', 'figs'), el('span', 'a mono', fmt1(w ? w.hours : momOf(p.id).week || 0) + ' h'), el('span', 'muted', '7 days'),
        el('span', 'b mono', a ? fmt1(a.hours) + ' h' : '–'), el('span', 'muted', 'all time'));
      var foot = a && (a.hours || a.usd) ? money(a.usd) + ' API value · ' + tokens(a.tokens) + ' tokens · ' + a.sessions + (a.sessions === 1 ? ' session' : ' sessions') : 'No time recorded yet';
      var g = progressOf(p), pg = null;
      if (g && (g.stage || g.pct != null || g.waiting || g.blocked)) {
        pg = el('span', 'pg-card');
        if (g.stage) pg.appendChild(el('span', 'chip', g.stage));
        if (g.pct != null) add(pg, progressBar(g), el('span', 'mono muted', g.pct + '%'));
        if (g.waiting === 'me') pg.appendChild(add(el('span', 'pg-me'), ic(I.warning), document.createTextNode('Waiting on you')));
        if (g.waiting || g.blocked) pg.title = waitingText(g);
      }
      add(c, topRow, el('span', 'meta', meta), pg, figs, spark(p.id), el('span', 'foot', foot));
      grid.appendChild(c);
    });
    box.appendChild(grid);
  }

  // ── A project's page: lifetime and recent figures, hours per day, tasks, sessions, where it lives.
  function renderProject(id) {
    var box = $('vProject'), p = project(id), today = last.today, now = nowS();
    box.textContent = '';
    if (!p) { box.appendChild(el('p', 'empty', 'No project called ' + id + ' here (it may have been removed).')); return; }
    var tasks = sortTasks(p.next, today);
    var head = el('div', 'pp-head'), chips = el('div', 'chips');
    [p.client, p.status !== 'active' ? p.status : null].concat(p.tags || []).filter(Boolean).forEach(function (t) { chips.appendChild(el('span', 'chip' + (t === 'paused' ? ' warn' : ''), t)); });
    if (p.role) chips.appendChild(el('span', 'muted', p.role));
    if (p.updated) chips.appendChild(el('span', 'muted', '· PROJECT.md updated ' + shortDate(p.updated)));
    var titles = add(el('div'), el('h1', null, p.name), p.name !== p.id ? el('span', 'mono muted', p.id) : null, chips);
    var acts = add(el('div', 'acts'), sumBtn('project', p.id, p.name), openLink(p), tasks.length ? startLink(p, tasks[0].t, head, 'btn', 'Start next task') : null);
    add(head, ic(I.folderOpen), titles, acts);
    head.firstChild.classList.add('icon');
    box.appendChild(head);
    var liveBox = el('div'); liveBox.id = 'ppLive';
    box.appendChild(liveBox);
    renderProjectLive(id);
    var g = progressOf(p);
    if (g) box.appendChild(progressPanel(p, g));

    // Figures for a range: all time, the last 7 days, today.
    var range = projRange[id] || 'all';
    var src = range === 'all' ? last.tAll : range === 'week' ? last.tWeek : last.tToday, row = rowsBy(src)[id], tot = src && src.total;
    var rbox = el('div', 'pp-range'), rseg = el('div', 'seg'); rseg.setAttribute('role', 'group'); rseg.setAttribute('aria-label', 'Range');
    seg(rseg, [['all', 'All time'], ['week', '7 days'], ['today', 'Today']], range, function (k) { beep('tab'); projRange[id] = k; renderProject(id); });
    var mom = momOf(id);
    add(rbox, rseg, el('span', null, range === 'all' ? (row && row.first ? 'Since ' + shortDate(dayMel(row.first)) + '. Last worked ' + lastWorked(row.last || mom.lastAt, today, true) + '.' : 'No time recorded yet.')
      : range === 'week' ? shortDate(addDays(today, -6)) + ' to ' + shortDate(today) + '. Momentum ' + fmt1(mom.momentum) + '.' : longDay(today) + '.'));
    box.appendChild(rbox);
    var h = row ? row.hours : 0, days = dailyOf(id);
    var worked = (range === 'week' ? days.slice(-7) : days).filter(function (d) { return d.h > 0; }).length;
    var cells = el('div', 'panel cells');
    [['Hours', fmt1(h) + ' h', range === 'all' ? 'all time' : range === 'week' ? 'last 7 days' : 'today'],
      ['API value', money(row ? row.usd : 0), 'not a charge'],
      ['Tokens', tokens(row ? row.tokens : 0), 'read and written'],
      ['Sessions', String(row ? row.sessions : 0), 'in Claude Code'],
      ['Share of your time', tot && tot.hours ? Math.round(100 * h / tot.hours) + '%' : '–', tot ? 'of ' + fmt1(tot.hours) + ' h' : ''],
      range === 'today' ? ['Last worked', lastWorked(row && row.last || mom.lastAt, today, false), liveOf(id) ? 'a session is open' : 'no session open']
        : ['Days worked', String(worked), range === 'week' ? 'of the last 7' : 'of the last ' + CHART_DAYS]
    ].forEach(function (c) {
      var cell = add(el('div', 'cell'), el('span', 'lbl', c[0]), el('span', 'v mono', c[1]), el('span', 's', c[2]));
      if (c[0] === 'API value') cell.title = AI_NOTE;
      cells.appendChild(cell);
    });
    box.appendChild(cells);

    var max = 2; days.forEach(function (d) { max = Math.max(max, d.h); });
    var chart = el('section', 'panel chart'); chart.setAttribute('aria-label', 'Hours per day');
    chart.appendChild(add(el('div', 'chart-h'), el('span', 'lbl', 'Hours per day, last ' + CHART_DAYS + ' days'), el('span', 'mono muted', 'top ' + fmt1(max) + ' h')));
    var bars = el('div', 'bars'), xs = el('div', 'bars-x');
    days.forEach(function (d, i) {
      var b = el('i', i === days.length - 1 ? 't' : null); b.style.height = (d.h ? Math.max(3, 100 * d.h / max) : 0) + '%';
      b.title = weekday(d.date) + ' ' + shortDate(d.date) + ': ' + fmt1(d.h) + ' h';
      bars.appendChild(b);
      xs.appendChild(el('span', 'mono', i === days.length - 1 ? 'Today' : (days.length - 1 - i) % 7 === 0 ? shortDate(d.date) : ''));
    });
    add(chart, bars, xs);
    box.appendChild(chart);

    var wide = el('div', 'wide'), thin = el('div', 'thin');
    if (tasks.length) {
      var tl = add(el('section', 'panel'), add(el('div', 'list-h'), el('span', 'lbl', 'Next, from PROJECT.md')));
      tasks.forEach(function (x) {
        var li = el('div', 'li'), what = add(el('span', 'what'), document.createTextNode(x.t.task + ' '), dueChip(x.t, today));
        add(li, ic(I.circle), what, add(el('span', 'acts'), startLink(p, x.t, li, 'btn'), taskBtn(p, x.t, li, 'done'), taskBtn(p, x.t, li, 'dropped')));
        tl.appendChild(li);
      });
      wide.appendChild(tl);
    }
    var checks = (last.due || []).filter(function (d) { return d.project === id && d.kind === 'cadence'; });
    if (checks.length) {
      var cl = add(el('section', 'panel'), add(el('div', 'list-h'), el('span', 'lbl', 'Check-ins, next 14 days')));
      checks.forEach(function (d) {
        var w = el('span', 'when mono', (d.date === today ? 'Today' : weekday(d.date) + ' ' + shortDate(d.date)) + (d.time ? ', ' + d.time : ''));
        if (d.date === today) w.style.color = 'var(--err)';
        cl.appendChild(add(el('div', 'li'), w, el('span', 'what', d.what)));
      });
      wide.appendChild(cl);
    }
    var flags = (last.flags || []).filter(function (f) { return f.project === id; });
    if (flags.length) {
      var fl = add(el('section', 'panel'), add(el('div', 'list-h'), el('span', 'lbl', 'Reports and flags')));
      flags.forEach(function (f) { fl.appendChild(flagRow(f, 'li')); });
      wide.appendChild(fl);
    }
    if (!tasks.length && !checks.length && !flags.length) wide.appendChild(el('p', 'empty', 'Its PROJECT.md has no next tasks or check-ins.'));
    var sl = add(el('section', 'panel'), add(el('div', 'list-h'), el('span', 'lbl', 'Recent sessions')));
    sl.id = 'ppSessions';
    thin.appendChild(sl);
    var where = (p.where || []).map(function (w) { return whereRow(w); }).filter(Boolean);
    if (where.length) {
      var wl = add(el('section', 'panel'), add(el('div', 'list-h'), el('span', 'lbl', 'Where it lives')));
      where.forEach(function (r) { wl.appendChild(r); });
      thin.appendChild(wl);
    }
    box.appendChild(add(el('div', 'cols'), wide, thin));
    fillSessions(id);
  }
  function renderProjectLive(id) {
    var box = $('ppLive'), now = nowS();
    if (!box) return;
    box.textContent = '';
    needing().concat(working()).filter(function (s) { return ownerOf(s) === id; }).forEach(function (s) {
      var r = el('div', 'panel pp-live');
      r.style.borderColor = KIND[s.state][1];
      var d = s.detail || {}, line = s.state === 'permission' && d.request ? d.request.tool + ': ' + (d.request.summary || '')
        : s.state === 'question' ? ((d.questions || [])[0] || {}).question || '' : s.state === 'waiting' ? (d.text || '').split('\n').filter(Boolean).pop() || '' : '';
      add(r, kindEl(s.state), titleEl(s, 'inl'), awayIn(s) ? el('span', 'when', 'working in ' + awayIn(s)) : null, el('span', 'when', whenText(s, now)), el('span', 'line', line));
      var cs = s.cache && s.state !== 'working' && cacheState(s.cache, now);
      if (cs) { var c = el('span', 'mono', cs.short); c.style.color = cs.cls === 'cold' ? 'var(--err)' : cs.cls === 'soon' ? 'var(--warn)' : 'var(--t-muted)'; c.title = cs.text; r.appendChild(c); }
      sessionActs(s, r, false);
      box.appendChild(r);
    });
    box.hidden = !box.firstChild;
  }
  function whereRow(w) {
    var k = Object.keys(w || {})[0], v = k ? String(w[k]) : '';
    if (!v) return null;
    var r = el('div', 'li');
    if (k === 'github') {
      var a = el('a', 'mono', v); a.href = 'https://github.com/' + v.replace(/^https?:\/\/github\.com\//, ''); a.target = '_blank'; a.rel = 'noopener';
      return add(r, ic(I.github), add(el('span', 'what'), a));
    }
    if (/^https?:\/\//.test(v)) {
      var u = el('a', 'mono', v.replace(/^https?:\/\//, '')); u.href = v; u.target = '_blank'; u.rel = 'noopener';
      return add(r, ic(I.globe), add(el('span', 'what'), u));
    }
    return add(r, ic(k === 'local' ? I.folder : I.info), add(el('span', 'what mono'), document.createTextNode((k === 'local' ? '' : k + ': ') + v)));
  }
  function fillSessions(id) {
    var c = sessCache[id];
    function draw(rows) {
      var box = $('ppSessions');
      if (!box || active !== 'p:' + id) return;
      while (box.children.length > 1) box.removeChild(box.lastChild);
      if (!rows) return box.appendChild(add(el('div', 'srow'), el('span', 'w muted', 'Could not load them.')));
      if (!rows.length) return box.appendChild(add(el('div', 'srow'), el('span', 'w muted', 'None in the last 90 days.')));
      box.appendChild(add(el('div', 'srow'), el('span', 'w lbl', 'Started'), el('span', 'n lbl', 'Hours'), el('span', 'n lbl', 'API'), el('span', 'n lbl', 'Tokens'), el('span', 'i')));
      rows.slice(0, 8).forEach(function (s) {
        var mine = (s.projects || []).filter(function (x) { return x.id === id; })[0];
        var r = add(el('div', 'srow'), el('span', 'w', weekday(dayMel(s.start)) + ' ' + shortDate(dayMel(s.start)) + ', ' + clock(s.start)),
          el('span', 'n b mono', fmt1(mine ? mine.hours : s.hours) + ' h'), el('span', 'n mono', money(mine ? mine.usd : s.usd)), el('span', 'n mono', tokens(s.tokens)));
        r.title = (s.cwd || '') + (s.projects && s.projects.length > 1 ? ' · shared with ' + s.projects.filter(function (x) { return x.id !== id; }).map(function (x) { return x.id; }).join(', ') : '');
        add(r, sumBtn('session', s.session, id + ' session, ' + weekday(dayMel(s.start)) + ' ' + shortDate(dayMel(s.start)), 'icb', true));
        box.appendChild(r);
      });
    }
    if (c && Date.now() - c.at < 120000) return draw(c.rows);
    var box = $('ppSessions');
    if (box) box.appendChild(add(el('div', 'srow'), el('span', 'w muted', 'Loading…')));
    api('/sessions?days=90&project=' + encodeURIComponent(id))
      .then(function (r) { sessCache[id] = { at: Date.now(), rows: r.sessions || [] }; draw(sessCache[id].rows); })
      .catch(function () { draw(null); });
  }

  // ── Flags and reports (the hub's /flags): Done closes a report.
  function flagRow(f, cls, noNav) {
    var row = el('div', cls || 'prow');
    var high = f.level === 'high';
    add(row, ic(high ? I.error : I.info, high ? 'var(--err)' : 'var(--info)'), el('span', 'what', f.text));
    if (cls !== 'li' && f.project) row.appendChild(el('span', 'src', f.project));
    var acts = el('span', 'acts');
    if (f.messageId) {
      var b = button('lnk', 'Done', function () {
        b.disabled = true; beep('done');
        api('/messages/' + encodeURIComponent(f.messageId) + '/done', {}).then(load, function (e) { b.disabled = false; window.alert('Could not close it: ' + e.message); });
      });
      b.title = 'Dealt with: close this report';
      acts.appendChild(b);
    }
    if (f.project && project(f.project) && cls !== 'li' && !noNav) acts.appendChild(button('lnk', 'Project', goBeep('p:' + f.project)));
    row.appendChild(acts);
    return row;
  }

  // ── The panel under the editor: due today, next up, reports ──────────────────
  function panelRows(which) {
    if (which === 'limits') return limitRows();
    var t = last.today, out = [];
    if (which === 'due') {
      (last.due || []).filter(function (d) { return d.date <= t; }).forEach(function (d) {
        var p = project(d.project), row = el('div', 'prow');
        var isTask = d.kind === 'task' || d.kind === 'overdue';
        add(row, ic(isTask ? I.error : I.warning, isTask ? 'var(--err)' : 'var(--warn)'), el('span', 'what', (d.kind === 'overdue' ? 'Overdue ' + shortDate(d.date) + ': ' : d.time ? d.time + ' ' : '') + d.what),
          el('span', 'src', d.project));
        var acts = el('span', 'acts');
        if (isTask && p) add(acts, taskBtn(p, { task: d.what }, row, 'done', 'lnk'), taskBtn(p, { task: d.what }, row, 'dropped', 'lnk'));
        if (p) acts.appendChild(button('lnk', 'Project', goBeep('p:' + p.id)));
        out.push(add(row, acts));
      });
      (last.flags || []).filter(function (f) { return f.level === 'high' && !/^(due|overdue)/.test(f.kind || ''); }).forEach(function (f) { out.push(flagRow(f)); });
      waitingOnMe().forEach(function (p) { out.push(waitingRow(p)); });
    } else if (which === 'next') {
      sortedProjects('momentum').filter(function (p) { return p.status === 'active' && sortTasks(p.next, t).length; }).slice(0, 5).forEach(function (p) {
        var x = sortTasks(p.next, t)[0], row = el('div', 'prow');
        add(row, ic(I.circle, 'var(--t-muted)'), add(el('span', 'what'), document.createTextNode(x.t.task + ' '), dueChip(x.t, t)), el('span', 'src', p.id));
        out.push(add(row, add(el('span', 'acts'), startLink(p, x.t, row, 'lnk'), taskBtn(p, x.t, row, 'done', 'lnk'), taskBtn(p, x.t, row, 'dropped', 'lnk'))));
      });
    } else {
      (last.flags || []).filter(function (f) { return f.level !== 'high'; }).forEach(function (f) { out.push(flagRow(f)); });
    }
    return out;
  }
  // ── Claude usage limits (2026-11-25): each Claude account's session (5-hour),
  // weekly and per-model windows, read on the laptop without spending tokens (mc limits, every five
  // minutes with `mc config limits on`). Refresh asks the laptop for a reading now (within a minute).
  function fullest() {
    var out = null;
    (live.limits || []).forEach(function (a) { (a.windows || []).forEach(function (w) { if (!out || w.percent > out.w.percent) out = { a: a, w: w }; }); });
    return out;
  }
  function limitTone(p) { return p >= 95 ? 'bad' : p >= 80 ? 'warn' : ''; }
  function planName(p) { return p ? p.charAt(0).toUpperCase() + p.slice(1) : ''; }
  function accountName(a) { return a.label || (a.plan ? 'Claude ' + planName(a.plan) : 'Account ' + a.id.slice(0, 6)); }
  /** A window's name inside a sentence: "session", "weekly", but a model's name kept as it is. */
  function windowWord(w) { return /^(Session|Weekly)$/.test(w.label) ? w.label.toLowerCase() : w.label; }
  function resetText(ts, now) {
    if (!ts) return 'not started';
    if (ts <= now) return 'reset since';
    var day = function (t) { return new Date(t * 1000).toLocaleDateString('en-AU', { weekday: 'short', timeZone: TZ }); };
    if (ts - now < 86400) return 'resets ' + (day(ts) === day(now) ? '' : day(ts) + ' ') + clock(ts) + ' (in ' + dur(ts - now) + ')';
    return 'resets ' + day(ts) + ' ' + clock(ts);
  }
  function refreshLimits(b) {
    b.disabled = true;
    beep('tab');
    api('/limits/refresh', {}).then(function () { live.limitsAsked = nowS(); }, function () { /* the next refresh shows how it stands */ })
      .then(function () { live.sig = ''; renderPanel(); loadLive(); });
  }
  /** The panel's Claude usage tab: each account, each window with its bar and when it resets, and Refresh. */
  function limitRows() {
    var now = nowS(), out = [];
    (live.limits || []).forEach(function (a) {
      out.push(add(el('div', 'prow lim-h'), ic(I.dashboard), el('span', 'what', accountName(a) + (a.label && a.plan ? ' · ' + planName(a.plan) : '')), el('span', 'src', 'read ' + ago(a.at, now))));
      (a.windows || []).forEach(function (w) {
        var tone = limitTone(w.percent), bar = el('span', 'lim-bar'), fill = el('span', 'lim-fill' + (tone ? ' ' + tone : ''));
        fill.style.width = Math.max(1, Math.min(100, w.percent)) + '%';
        bar.appendChild(fill);
        bar.setAttribute('role', 'img'); bar.setAttribute('aria-label', w.label + ': ' + Math.round(w.percent) + '% used');
        out.push(add(el('div', 'prow lim'), el('span', 'nm', w.label), bar, el('span', 'pc mono' + (tone ? ' ' + tone : ''), Math.round(w.percent) + '%'), el('span', 'src', resetText(w.resetsAt, now))));
      });
    });
    var foot = el('div', 'prow lim-foot'), asked = live.limitsAsked;
    var r = button('lnk', asked ? 'Asked your laptop…' : 'Refresh', function () { refreshLimits(r); }, I.refreshNow);
    r.disabled = !!asked;
    r.title = 'Ask your laptop to read every account\'s limits now (within a minute)';
    foot.appendChild(r);
    if (asked && now - asked > 120) foot.appendChild(el('span', 'src', 'No answer yet: is the laptop awake, with limits on (mc config limits on)?'));
    if (!(live.limits || []).length) foot.appendChild(el('span', 'src', 'No readings yet. On the laptop: mc config limits on. It reads every five minutes and spends no tokens.'));
    out.push(foot);
    return out;
  }

  // ── The status line and its warnings (2026-11-25): how many sessions
  // need you and whether Claude is working, then what slows Claude down or soon will, beyond those
  // sessions, each with what to do. Only what can be told for sure: the hooks send nothing during a
  // long run, so a laptop gone quiet can't be told from one hard at work (that needs a heartbeat).
  function alerts(now) {
    var out = [];
    (live.limits || []).forEach(function (a) {
      var top = null; // the account's fullest window that hasn't reset since it was read
      (a.windows || []).forEach(function (w) { if (w.resetsAt && w.resetsAt <= now) return; if (!top || w.percent > top.percent) top = w; });
      if (!top || top.percent < 80) return;
      out.push({ level: top.percent >= 95 ? 'bad' : 'warn', icon: I.dashboard,
        text: 'Claude ' + windowWord(top) + ' limit at ' + Math.round(top.percent) + '%' + (live.limits.length > 1 ? ' on ' + accountName(a) : '') + ', ' + resetText(top.resetsAt, now) + (now - a.at > 900 ? ' (read ' + ago(a.at, now) + ')' : '') + '.',
        act: ['Refresh', function (b) { refreshLimits(b); }], tip: 'Ask your laptop for a fresh reading of your Claude usage limits' });
    });
    working().filter(function (x) { return now - x.since >= STUCK; }).forEach(function (x) {
      out.push({ level: 'warn', icon: I.sync,
        text: (x.project === 'unassigned' ? 'A session with no project' : x.project) + ' has shown as working for ' + dur(now - x.since) + ' with no word since: still going, or closed without saying so.',
        act: ['Done', function (b) { closeSession(x, b.parentNode); }], tip: 'Take it off the list. Using it again in VS Code brings it back.' });
    });
    var b = freshBoard(now);
    if (b) {
      b.workers.forEach(function (x) {
        var quiet = now - (x.last || x.since), who = x.name + (x.project && x.project !== 'unassigned' ? ' (' + x.project + ')' : '');
        if (x.status === 'busy' && quiet >= WORKER_QUIET) out.push({ level: 'warn', icon: I.sync, text: 'Worker ' + who + ' has said nothing for ' + dur(quiet) + ': likely stuck.' });
        else if (x.status !== 'busy' && b.slots && quiet >= SLOT_IDLE) out.push({ level: 'warn', icon: I.sync, text: 'Worker ' + who + ' has been ' + x.status + ' for ' + dur(quiet) + ', holding a slot.' });
      });
      var ready = b.queue.filter(function (q) { return !q.waiting; }).length, free = b.slots ? b.slots - b.workers.length : 0;
      if (free > 0 && ready) out.push({ level: 'warn', icon: I.layout, text: free + ' slot' + (free === 1 ? ' is' : 's are') + ' free and ' + ready + ' item' + (ready === 1 ? ' is' : 's are') + ' ready to start.' });
    }
    var st = last && last.status;
    if (st) {
      if (HAS('tick') && (!st.lastTickAt || now - st.lastTickAt > 2 * 3600)) out.push({ level: 'bad', icon: I.mail,
        text: 'Check-ins not checked ' + (st.lastTickAt ? 'for ' + dur(now - st.lastTickAt) : 'yet') + ': no reminder emails go out. Is n8n\'s "Mission Control: Tick" on?', act: ['System', goBeep('settings')] });
      if (HAS('calendar') && (!st.lastCalendarSyncAt || now - st.lastCalendarSyncAt > 6 * 3600)) out.push({ level: 'warn', icon: I.calendar,
        text: 'The Projects calendar not synced ' + (st.lastCalendarSyncAt ? 'for ' + dur(now - st.lastCalendarSyncAt) : 'yet') + '. Is n8n\'s "Mission Control: Calendar sync" on?', act: ['System', goBeep('settings')] });
    }
    return out.sort(function (a, b) { return (a.level === 'bad' ? 0 : 1) - (b.level === 'bad' ? 0 : 1); });
  }
  // ── Workers (2026-11-25): background agents your sessions started and claude --bg
  // sessions, from the laptop's board (mc workers, every two minutes while Claude Code is in use), each
  // with its pace over the last ten minutes; and from a status feeder, slots and the work queued.
  var WORKERS_FRESH = 15 * 60, WORKER_QUIET = 30 * 60, SLOT_IDLE = 3600, wkOpen = {};
  function freshBoard(now) { var b = live.workers; return b && now - b.at <= WORKERS_FRESH ? b : null; }
  function busyWorkers(now) { var b = freshBoard(now); return b ? b.workers.filter(function (x) { return x.status === 'busy'; }) : []; }
  function renderWorkers(now) {
    var box = $('workers'), b = live.workers;
    box.textContent = '';
    box.hidden = !b || (!b.workers.length && !b.queue.length);
    if (box.hidden) return;
    var stale = now - b.at > WORKERS_FRESH;
    box.appendChild(add(el('div', 'wk-head'), el('h2', null, 'Workers'),
      el('span', 'muted', (b.slots ? b.workers.length + ' of ' + b.slots + ' slots in use · ' : '') + 'as of ' + ago(b.at, now) + (stale ? ', sent only while Claude Code is in use' : ''))));
    if (b.workers.length) {
      var list = el('div', 'panel wk-list' + (stale ? ' stale' : ''));
      b.workers.forEach(function (x) {
        var row = el('div', 'wk-row');
        var quiet = !stale && x.status === 'busy' && now - (x.last || x.since) >= WORKER_QUIET;
        var nm = add(el('div', 'wk-name'), el('span', 'sdot ' + (x.status !== 'busy' ? 'idle' : quiet ? 'warn' : 'info')), el('b', null, x.name));
        nm.title = x.name + ': ' + x.status + (quiet ? ', quiet a while' : '');
        var steps = x.workstream ? x.workstream + (x.stage ? ' · ' + x.stage : '') + (x.total ? ' · step ' + (x.done || 0) + ' of ' + x.total : '') : '';
        var where = add(el('div', 'wk-where'), projLink(x.project), steps ? el('span', 'muted', steps) : null);
        var pace = el('div', 'wk-pace mono', x.responses10 ? x.responses10 + (x.responses10 === 1 ? ' reply' : ' replies') + (x.cost10 != null ? ' · ' + money(x.cost10) : '') + ' in 10 min' : 'no replies in 10 min');
        pace.title = x.cost10 == null && x.responses10 ? 'A model with no price yet' : 'API value of its last ten minutes. ' + AI_NOTE;
        var when = el('div', 'wk-when muted', (x.last ? 'last reply ' + ago(x.last, now) : 'no reply yet') + ' · running ' + dur(now - x.since));
        if (x.next) row.title = 'Next: ' + x.next;
        list.appendChild(add(row, nm, where, pace, when));
      });
      box.appendChild(list);
    }
    if (b.queue.length) {
      var groups = {}, order = function (k) { return k === 'Waiting on you' ? 0 : k === 'Ready for a slot' ? 1 : 2; };
      b.queue.forEach(function (q) { var k = !q.waiting ? 'Ready for a slot' : q.waiting === 'me' ? 'Waiting on you' : 'Waiting on ' + q.waiting; (groups[k] = groups[k] || []).push(q); });
      var qbox = el('div', 'panel wk-queue');
      Object.keys(groups).sort(function (a, c) { return order(a) - order(c) || a.localeCompare(c); }).forEach(function (k) {
        var g = groups[k], det = el('details');
        det.open = !!wkOpen[k];
        det.ontoggle = function () { wkOpen[k] = det.open; };
        det.appendChild(add(el('summary'), el('span', null, k), el('span', 'pbadge', String(g.length))));
        g.slice(0, 50).forEach(function (q) { det.appendChild(add(el('div', 'wk-q'), el('span', null, q.name), q.project ? el('span', 'muted', q.project) : null)); });
        if (g.length > 50) det.appendChild(el('div', 'wk-q muted', (g.length - 50) + ' more'));
        qbox.appendChild(det);
      });
      box.appendChild(add(el('div', 'wk-sub'), el('span', 'lbl', 'Queued'), el('span', 'muted', String(b.queue.length))));
      box.appendChild(qbox);
    }
  }
  /** "2 need you · Claude is working: 1 session", and its dot: red with a red warning, amber when anything needs you, else green. */
  function statusLine(now) {
    var n = waitingCount(), w = working().length, wk = busyWorkers(now).length, al = alerts(now), parts = [];
    if (w) parts.push(w + ' session' + (w === 1 ? '' : 's'));
    if (wk) parts.push(wk + ' worker' + (wk === 1 ? '' : 's'));
    var level = al.some(function (a) { return a.level === 'bad'; }) ? 'bad' : n || al.length ? 'warn' : 'ok';
    var text = (n ? n + ' need' + (n === 1 ? 's' : '') + ' you' : 'Nothing needs you') + ' · ' + (parts.length ? 'Claude is working: ' + parts.join(', ') : 'Claude is idle');
    return { level: level, text: text, alerts: al };
  }
  function renderAlerts(box, list) {
    box.textContent = '';
    list.forEach(function (a) {
      var row = add(el('div', 'alert ' + a.level), ic(a.icon), el('span', 'txt', a.text));
      if (a.act) { var b = button('lnk', a.act[0], function () { a.act[1](b); }); if (a.tip) b.title = a.tip; row.appendChild(b); }
      box.appendChild(row);
    });
    box.hidden = !list.length;
    return box;
  }

  function renderPanel() {
    var box = $('bpanel');
    box.hidden = !panelOn();
    if (box.hidden || !last) return;
    var which = lsGet(K.panelTab) || 'due', tabsBox = $('bpanelTabs'), list = $('bpanelList');
    var f = fullest();
    var counts = { due: panelRows('due').length, next: panelRows('next').length, reports: panelRows('reports').length, limits: f ? Math.round(f.w.percent) + '%' : '–' };
    tabsBox.textContent = '';
    if (which === 'limits' && !HAS('limits')) which = 'due';
    [['due', 'Due today'], ['next', 'Next up'], ['reports', 'Reports'], ['limits', 'Claude usage']].filter(function (x) { return x[0] !== 'limits' || HAS('limits'); }).forEach(function (x) {
      var b = button('ptab', x[1], function () { beep('tab'); lsSet(K.panelTab, x[0]); renderPanel(); });
      b.setAttribute('role', 'tab'); b.setAttribute('aria-selected', String(which === x[0])); b.setAttribute('data-tab', x[0]);
      b.appendChild(el('span', 'pbadge', String(counts[x[0]])));
      tabsBox.appendChild(b);
    });
    var close = button('icb', null, function () { beep('tab'); lsSet(K.panel, 'off'); renderPanel(); }, I.close);
    close.setAttribute('aria-label', 'Hide the panel'); close.style.marginLeft = 'auto';
    tabsBox.appendChild(close);
    list.textContent = '';
    var rows = panelRows(which);
    if (!rows.length) list.appendChild(el('p', 'empty', which === 'due' ? 'Nothing due today.' : which === 'next' ? 'No next tasks in any PROJECT.md.' : 'No reports.'));
    rows.forEach(function (r) { list.appendChild(r); });
  }

  // ── Simple mode: the day, the sessions waiting on you (with their buttons), what is due today.
  // Nothing else: no figures, no tabs, no links off to other views.
  function renderSimple() {
    var box = $('vSimple'), now = nowS(), t = last.today, need = needing(), work = working().length, h = 0;
    (last.daily.rows || []).forEach(function (r) { if (r.date === t) h += r.hours; });
    box.textContent = '';
    box.appendChild(add(el('div', 'sm-head'), el('h1', null, longDay(t)),
      add(el('span', 'sm-right'), el('span', 'mono muted', fmt1(h) + ' h today' + (work ? ' · ' + work + ' working' : '')), sumBtn('day', t, 'Today, ' + longDay(t), 'lnk sum-lnk'))));
    var al = alerts(now);
    if (al.length) box.appendChild(renderAlerts(el('div', 'alerts sm-alerts'), al));
    var due = (last.due || []).filter(function (d) { return d.date <= t; });
    var high = (last.flags || []).filter(function (f) { return f.level === 'high' && !/^(due|overdue)/.test(f.kind || ''); });
    var waits = waitingOnMe();
    if (need.length) {
      box.appendChild(add(el('div', 'sm-sec'), el('span', 'lbl', 'Needs you'), el('span', 'sm-n mono', String(waitingCount()))));
      need.forEach(function (s) {
        var cs = cacheState(s.cache, now), item = el('article', 'sm-item');
        item.style.setProperty('--k', KIND[s.state][1]);
        var proj = ownerOf(s) === 'unassigned' ? 'no project' : ownerOf(s);
        var meta = add(el('div', 'sm-meta'), kindEl(s.state), el('b', null, titleOf(s) || proj), titleOf(s) ? el('span', 'muted', proj) : null, awayIn(s) ? el('span', 'muted', 'working in ' + awayIn(s)) : null, el('span', 'muted', whenText(s, now)));
        if (cs && cs.cls) { var c = el('span', 'sm-cache ' + cs.cls, cs.short); c.title = cs.text; meta.appendChild(c); }
        item.appendChild(meta);
        sayFor(s, item);
        box.appendChild(add(item, sessionActs(s, el('div', 'sm-acts'), isPhone())));
      });
    } else {
      var nextDue = due.filter(function (d) { return d.date === t && d.time && d.time > hmFmt.format(new Date()); })[0];
      box.appendChild(add(el('div', 'sm-clear'), ic(I.passFilled), el('b', null, 'Nothing needs you.'),
        el('span', 'muted', (due.length || high.length || waits.length ? '' : 'Nothing due today either.') + (nextDue ? ' Next: ' + nextDue.project + ' at ' + nextDue.time + '.' : ''))));
    }
    if (due.length || high.length || waits.length) {
      box.appendChild(add(el('div', 'sm-sec'), el('span', 'lbl', 'Due today'), el('span', 'sm-n mono', String(due.length + high.length + waits.length))));
      var list = el('div', 'sm-list');
      due.forEach(function (d) {
        var p = project(d.project), isTask = d.kind === 'task' || d.kind === 'overdue', row = el('div', 'prow');
        add(row, ic(isTask ? I.circle : I.bell, isTask && d.kind === 'overdue' ? 'var(--err)' : 'var(--t-muted)'),
          el('span', 'what', (d.kind === 'overdue' ? 'Overdue ' + shortDate(d.date) + ': ' : d.time ? d.time + '  ' : '') + d.what), el('span', 'src', d.project));
        if (isTask && p) row.appendChild(add(el('span', 'acts'), taskBtn(p, { task: d.what }, row, 'done', 'lnk')));
        list.appendChild(row);
      });
      high.forEach(function (f) { list.appendChild(flagRow(f, 'prow', true)); });
      waits.forEach(function (p) { list.appendChild(waitingRow(p)); });
      box.appendChild(list);
    }
  }

  // ── The frame: activity bar, sidebar, tabs, crumbs, status bar, the phone's bar ─
  var VIEWS = { sessions: ['Sessions', I.sessions], projects: ['All projects', I.projects], time: ['Time', I.time], graph: ['Graph', I.graph], settings: ['Settings', I.settings] };
  function current(key) { return active === key || (key === 'projects' && active.indexOf('p:') === 0); }
  function renderActbar() {
    var box = $('actbar'), n = waitingCount();
    box.textContent = '';
    ['sessions', 'projects', 'time', 'graph', 'search', '', 'settings'].filter(function (k) { return k !== 'graph' || HAS('graph'); }).forEach(function (k) {
      if (!k) return box.appendChild(el('span', 'ab-grow'));
      var b = k === 'search' ? button('ab', null, openPalette, I.search) : button('ab', null, goBeep(k), VIEWS[k][1]);
      var label = k === 'search' ? 'Search projects and commands' : VIEWS[k][0];
      b.setAttribute('aria-label', label); b.title = label;
      if (k !== 'search' && current(k)) b.setAttribute('aria-current', 'page');
      if (k === 'sessions' && n) b.appendChild(el('span', 'badge', String(n)));
      box.appendChild(b);
    });
  }
  function renderPnav() {
    var box = $('pnav'), n = waitingCount();
    box.textContent = '';
    ['sessions', 'projects', 'time', 'settings'].forEach(function (k) {
      var b = button('pn', null, goBeep(k), VIEWS[k][1]);
      b.appendChild(document.createTextNode(k === 'projects' ? 'Projects' : VIEWS[k][0]));
      if (current(k)) b.setAttribute('aria-current', 'page');
      if (k === 'sessions' && n) b.appendChild(el('span', 'badge', String(n)));
      box.appendChild(b);
    });
  }
  function tabMeta(id) { return id.indexOf('p:') === 0 ? [id.slice(2), I.folder] : VIEWS[id] || [id, I.info]; }
  function renderChrome() {
    var box = $('tabs');
    box.textContent = '';
    tabs.forEach(function (id) {
      var m = tabMeta(id), t = el('div', 'tab');
      if (id === active) t.setAttribute('aria-current', 'page');
      var b = button('tb', m[0], goBeep(id), m[1]);
      b.setAttribute('role', 'tab'); b.setAttribute('aria-selected', String(id === active));
      if (id.indexOf('p:') === 0) { b.firstChild.style.color = 'var(--gold-ink)'; var p = project(id.slice(2)); if (p) b.title = p.name; }
      var x = button('x', null, function () { closeTab(id); }, I.close);
      x.setAttribute('aria-label', 'Close ' + m[0]);
      box.appendChild(add(t, b, x));
    });
    var ms = $('modeSeg');
    ms.hidden = active !== 'sessions';
    seg(ms, [['wall', 'Wall', I.layout], ['timeline', 'Timeline', I.time]], sessMode(), function (k) { beep('tab'); lsSet(K.mode, k); renderChrome(); renderSessions(false); });
    var cr = $('crumbs'), parts = ['Mission Control'];
    if (active === 'sessions') parts.push('Sessions', sessMode() === 'wall' ? 'Wall' : 'Timeline');
    else if (active.indexOf('p:') === 0) parts.push('Projects', (project(active.slice(2)) || { name: active.slice(2) }).name);
    else if (active === 'time') parts.push('Time', (PERIODS.filter(function (x) { return x[0] === period; })[0] || [0, shortDate(period)])[1]);
    else if (VIEWS[active]) parts.push(VIEWS[active][0]);
    cr.textContent = '';
    parts.forEach(function (x, i) { if (i) cr.appendChild(document.createTextNode('›')); cr.appendChild(el(i === parts.length - 1 ? 'b' : 'span', null, x)); });
    $('tbTitle').textContent = isPhone() ? (active.indexOf('p:') === 0 ? active.slice(2) : (VIEWS[active] || ['Mission Control'])[0]) : 'Mission Control';
    renderActbar(); renderPnav();
  }
  function renderSideSessions() {
    var on = lsGet(K.secS) !== 'off', box = $('sideSessions'), now = nowS(), list = needing().concat(working());
    $('secS').setAttribute('aria-expanded', String(on)); $('secS').firstChild.textContent = String.fromCharCode(on ? I.chevD : I.chevR);
    $('secSCount').textContent = String(list.length);
    box.hidden = !on; box.textContent = '';
    list.forEach(function (s) {
      var k = KIND[s.state], cs = s.state !== 'working' && cacheState(s.cache, now);
      var r = button('row', null, function () {
        beep('tab'); go('sessions');
        setTimeout(function () { var t = $('tile-' + s.session); if (t && t.scrollIntoView) t.scrollIntoView({ block: 'nearest' }); }, 60);
      }, k[2]);
      r.firstChild.style.color = k[1];
      var sub = el('span', 'sub', cs && cs.cls ? cs.short : k[3]);
      sub.style.color = cs && cs.cls === 'cold' ? 'var(--err)' : cs && cs.cls === 'soon' ? 'var(--warn)' : k[1];
      var where = ownerOf(s) + (awayIn(s) ? ', in ' + awayIn(s) : '');
      add(r, el('span', 'nm', titleOf(s) || where), titleOf(s) ? el('span', 'in', where) : null, sub);
      r.title = (titleOf(s) ? titleOf(s) + ' (' + where + '), ' : '') + whenText(s, now);
      box.appendChild(r);
    });
    var closed = closedToday().length;
    if (closed || !list.length) box.appendChild(add(button('row quiet', null, goBeep('sessions'), I.check), el('span', 'nm', closed ? closed + ' closed in the last 12 hours' : 'No session open')));
  }
  function renderSide() {
    renderSideSessions();
    renderSideProjects();
  }

  // ── The Projects list is the projects folder as it is on disk (2026-11-26): a folder holding
  // projects is a row that opens and closes, and a project sits in its own folder, so
  // work/site/shop shows inside site inside work. A summary kept in Mission
  // Control sits at its folder (folderOf). Folders are open until closed; the closed ones are
  // remembered on this browser.
  var TREE_INDENT = 10;
  function placeOf(p) { return tildePath(folderOf(p)) || tildePath(localOf(p)); }
  function projectTree(projects) {
    var placed = [], loose = [];
    projects.forEach(function (p) { var at = placeOf(p); (at ? placed : loose).push({ p: p, at: at.split('/') }); });
    // The root is the folder every project's parent sits in (~/Projects), and is not drawn.
    var root = null;
    placed.forEach(function (x) {
      var up = x.at.slice(0, -1);
      if (!root) { root = up; return; }
      var i = 0; while (i < root.length && i < up.length && root[i] === up[i]) i++;
      root = root.slice(0, i);
    });
    root = root || [];
    var top = { kids: {} };
    function kid(node, name, path) { return node.kids[name] || (node.kids[name] = { name: name, path: path, kids: {}, project: null }); }
    placed.forEach(function (x) {
      var node = top, rel = x.at.slice(root.length);
      rel.forEach(function (seg, i) { node = kid(node, seg, x.at.slice(0, root.length + i + 1).join('/')); });
      if (node.project) node = kid(top, '\u0000' + x.p.id, node.path + '#' + x.p.id); // two summaries, one folder
      node.project = x.p;
    });
    loose.forEach(function (x) { kid(top, '\u0000' + x.p.id, '#' + x.p.id).project = x.p; });
    return top;
  }
  function treeKids(node) {
    return Object.keys(node.kids).map(function (k) { return node.kids[k]; }).sort(function (a, b) {
      return labelOf(a).localeCompare(labelOf(b), undefined, { numeric: true, sensitivity: 'base' });
    });
  }
  function labelOf(node) { return node.name.charAt(0) === '\u0000' ? node.project.id : node.name; }
  function treeShut() { try { var v = JSON.parse(lsGet(K.treeShut) || '[]'); return Array.isArray(v) ? v : []; } catch (e) { return []; } }
  function treeProjects(node) { var out = node.project ? [node.project] : []; treeKids(node).forEach(function (k) { out = out.concat(treeProjects(k)); }); return out; }
  function liveDot(s) {
    var d = ic(I.dot, KIND[s.state][1]); d.classList.add('pulse'); d.style.fontSize = '12px';
    d.setAttribute('aria-hidden', 'false'); d.setAttribute('aria-label', KIND[s.state][0]);
    return d;
  }
  function renderSideProjects(focusKey) {
    var on = lsGet(K.secP) !== 'off', box = $('sideProjects'), wk = weekRows();
    $('secP').setAttribute('aria-expanded', String(on)); $('secP').firstChild.textContent = String.fromCharCode(on ? I.chevD : I.chevR);
    $('secPCount').textContent = String(last.projects.length);
    box.hidden = !on; box.textContent = '';
    var shut = treeShut();
    function hoursOf(p) { return wk[p.id] ? wk[p.id].hours : momOf(p.id).week || 0; }
    function toggle(key, open) {
      var now = treeShut().filter(function (k) { return k !== key; });
      if (!open) now.push(key);
      lsSet(K.treeShut, JSON.stringify(now)); beep('tab');
      renderSideProjects(key);
    }
    function row(node, depth) {
      var p = node.project, kids = treeKids(node), has = kids.length > 0, open = has && shut.indexOf(node.path) < 0;
      var inside = has && !open ? treeProjects(node).filter(function (x) { return x !== p; }) : [];
      var here = p && active === 'p:' + p.id;
      var r = button('row tree' + (p && p.status !== 'active' ? ' quiet' : ''), null, p ? goBeep('p:' + p.id) : function () { toggle(node.path, !open); });
      r.style.paddingLeft = depth * TREE_INDENT + 'px';
      r.setAttribute('data-key', node.path);
      var tw = el('span', 'tw');
      if (has) {
        tw.appendChild(ic(open ? I.chevD : I.chevR));
        r.setAttribute('aria-expanded', String(open));
        // A project's own row opens its page; its chevron opens and closes what is inside.
        if (p) tw.onclick = function (e) { e.stopPropagation(); toggle(node.path, !open); };
        r.onkeydown = function (e) {
          if (e.key === 'ArrowRight' && !open) { e.preventDefault(); toggle(node.path, true); }
          else if (e.key === 'ArrowLeft' && open) { e.preventDefault(); toggle(node.path, false); }
        };
      }
      r.appendChild(tw);
      r.appendChild(ic(p ? (here ? I.folderOpen : I.folder) : (open ? I.folderOpen : I.folder), p ? 'var(--gold-ink)' : 'var(--t-muted)'));
      var nm = el('span', 'nm', labelOf(node));
      if (p && p.id !== labelOf(node)) nm.appendChild(el('span', 'idof', p.id));
      r.appendChild(nm);
      // A closed folder still shows what is going on inside it.
      var live = p && liveOf(p.id);
      inside.forEach(function (x) { live = live || liveOf(x.id); });
      if (live) r.appendChild(liveDot(live));
      var w = p ? hoursOf(p) : 0, w2 = 0;
      inside.forEach(function (x) { w2 += hoursOf(x); });
      var fig = el('span', 'fig mono', p ? (w ? fmt1(w) + ' h' : '') : (w2 ? fmt1(w2) + ' h' : ''));
      r.appendChild(fig);
      if (p) r.title = p.name + (p.id !== p.name ? ' (' + p.id + ')' : '') + (w ? ': ' + fmt1(w) + ' h in the last 7 days' : '') + (inside.length ? '. Inside: ' + inside.length + (inside.length === 1 ? ' project' : ' projects') : '');
      else r.title = node.path + ': ' + treeProjects(node).length + ' projects' + (!open && w2 ? ', ' + fmt1(w2) + ' h in the last 7 days' : '');
      if (here) r.setAttribute('aria-current', 'page');
      box.appendChild(r);
      if (open) kids.forEach(function (k) { row(k, depth + 1); });
    }
    treeKids(projectTree(last.projects)).forEach(function (k) { row(k, 0); });
    if (focusKey != null) for (var i = 0; i < box.children.length; i++) if (box.children[i].getAttribute('data-key') === focusKey) { box.children[i].focus(); break; }
  }
  /** Away mode (mission-control docs/AWAY-AND-JARVIS.md): on while Tenzin is away from the desk, so
   *  every session asks with question boxes, answered here. The hub has it on /live; a hub without it
   *  (an older one) sends none, and the button stays hidden. */
  function renderAway() {
    var b = $('awayBtn'), a = live.away;
    b.hidden = !a;
    if (!a) return;
    b.classList.toggle('on', a.on);
    b.setAttribute('aria-pressed', String(a.on));
    var t = a.on
      ? 'Away mode is on (since ' + lastWorked(a.at, last ? last.today : '', true) + '): every session asks with question boxes you answer here, and carries on with work that can be undone. Click when you are back.'
      : 'Away mode is off. Switch it on when you leave the desk: every session will ask with question boxes you can answer here, from your phone.';
    b.setAttribute('aria-label', t); b.title = t;
  }
  function toggleAway() {
    if (!live.away) return;
    var on = !live.away.on;
    beep('tab');
    live.away = { on: on, at: nowS() }; // shown at once; the hub's answer replaces it
    renderAway();
    api('/away', { on: on }).then(function (r) { if (r && typeof r.on === 'boolean') { live.away = r; renderAway(); } }, function () { loadLive(); });
  }
  function renderStatusbar() {
    var box = $('statusbar');
    if (!last) return;
    box.textContent = '';
    var n = waitingCount(), w = working().length, due = (last.due || []).filter(function (d) { return d.date <= last.today; }).length + waitingOnMe().length;
    var t = last.today, h = 0, u = 0;
    (last.daily.rows || []).forEach(function (r) { if (r.date === t) h += r.hours; });
    (last.daily.usage || []).forEach(function (r) { if (r.date === t) u += r.usd; });
    var home = button('sb home', 'Mission Control', openPalette, I.sessions); home.title = 'Search projects and commands';
    var s = soundPrefs();
    var snd = button('sb', null, function () { var x = soundPrefs(); x.on = !x.on; saveSounds(x); if (x.on) tone('done'); renderStatusbar(); if (active === 'settings') renderSettings(); }, s.on ? I.unmute : I.mute);
    snd.setAttribute('aria-label', s.on ? 'Sounds on: turn them off' : 'Sounds off: turn them on'); snd.title = snd.getAttribute('aria-label');
    var hrs = el('span', 'sb', fmt1(h) + ' h today'); hrs.insertBefore(ic(I.time), hrs.firstChild);
    var api_ = el('span', 'sb wide', money(u) + ' API value'); api_.title = AI_NOTE;
    var lk = button('sb wide', lookName(lookNow()), goBeep('settings'), I.color); lk.title = 'Colour theme: change it in Settings';
    var upd = el('span', 'sb wide', 'Updated ' + clock(nowS()));
    var al = alerts(nowS()), warns = null;
    if (al.length) {
      warns = button('sb hot', al.length + ' warning' + (al.length === 1 ? '' : 's'), goBeep('sessions'), al.some(function (a) { return a.level === 'bad'; }) ? I.error : I.warning);
      warns.title = al.map(function (a) { return a.text; }).join('\n');
    }
    var f = fullest(), lim = null;
    if (f) {
      var tone = limitTone(f.w.percent);
      lim = button('sb' + (tone ? ' hot' : ''), f.w.label + ' ' + Math.round(f.w.percent) + '%', function () { beep('tab'); lsSet(K.panel, 'on'); lsSet(K.panelTab, 'limits'); renderPanel(); }, tone ? I.warning : I.dashboard);
      lim.title = 'Claude usage, the fullest window' + (live.limits.length > 1 ? ' (' + accountName(f.a) + ')' : '') + ': ' + resetText(f.w.resetsAt, nowS()) + '. Click for every window.';
    }
    add(box, home, button('sb', n + ' need you', goBeep('sessions'), I.bell), button('sb', w + ' working', goBeep('sessions'), I.sync),
      button('sb', due + ' due today', function () { beep('tab'); lsSet(K.panel, 'on'); lsSet(K.panelTab, 'due'); renderPanel(); }, I.warning),
      lim, warns, el('span', 'sb-grow'), hrs, api_, lk, snd, upd);
  }
  function renderAll() {
    if (!last) return;
    ['vSimple', 'vSessions', 'vProjects', 'vProject', 'vTime', 'vGraph', 'vSettings', 'vEmpty'].forEach(function (v) { $(v).hidden = true; });
    var sg = $('simpleGear'), onSet = active === 'settings';
    sg.setAttribute('aria-pressed', String(onSet));
    sg.setAttribute('aria-label', onSet ? 'Back to what needs you' : 'Settings'); sg.title = sg.getAttribute('aria-label');
    if (simpleView()) {
      $('tbTitle').textContent = 'Mission Control';
      $('vSimple').hidden = false; renderSimple();
      return;
    }
    renderChrome(); renderSide(); renderStatusbar(); renderPanel();
    if (active === 'sessions' || (active === 'graph' && !HAS('graph'))) { $('vSessions').hidden = false; renderSessions(false); }
    else if (active === 'projects') { $('vProjects').hidden = false; renderProjects(); }
    else if (active.indexOf('p:') === 0) { $('vProject').hidden = false; renderProject(active.slice(2)); }
    else if (active === 'time') { $('vTime').hidden = false; renderTime(); }
    else if (active === 'graph') { $('vGraph').hidden = false; renderGraph(); }
    else if (active === 'settings') { $('vSettings').hidden = false; renderSettings(); }
    else $('vEmpty').hidden = false;
  }

  // ── Time (#time/<period>): the total, a bar per day for the last month (the period's days lit;
  // click one to see that day), and the period by project and tag.
  function rangeOf(key, today) {
    if (key === 'today') return [today, today, 'Today'];
    if (key === 'yesterday') return [addDays(today, -1), addDays(today, -1), 'Yesterday'];
    if (key === '30d') return [addDays(today, -29), today, 'Last 30 days'];
    if (key === 'month') return [today.slice(0, 8) + '01', today, 'This month'];
    if (/^\d{4}-\d{2}-\d{2}$/.test(key)) return [key, key, weekday(key) + ' ' + shortDate(key)];
    return [addDays(today, -6), today, 'Last 7 days'];
  }
  function hbars(box, rows, emptyText) {
    box.textContent = '';
    if (!rows.length) { box.appendChild(el('li', 'empty', emptyText)); return; }
    var max = rows[0].hours || 1, total = rows.reduce(function (a, r) { return a + r.hours; }, 0);
    rows.forEach(function (r, i) {
      var li = el('li'), track = el('span', 'track'), fill = el('i');
      fill.style.width = Math.max(r.hours > 0 ? 2 : 0, 100 * r.hours / max) + '%';
      track.appendChild(fill);
      li.title = r.label + ': ' + fmt1(r.hours) + ' h (' + Math.round(100 * r.hours / (total || 1)) + '%)' + (r.ai ? ' · ' + money(r.ai.usd) + ' API value, ' + tokenTip(r.ai) : '');
      add(li, el('span', 'rank mono', (i < 9 ? '0' : '') + (i + 1)), el('span', 'nm', r.label), el('span', 'fig mono', fmt1(r.hours)),
        el('span', 'fig usd mono', r.ai ? money(r.ai.usd) : '–'), track);
      box.appendChild(li);
    });
  }
  function setPeriod(key) {
    beep('tab');
    period = key;
    try { history.replaceState(null, '', '#time/' + key); } catch (e) { /* a sandboxed frame */ }
    renderChrome(); renderTime();
  }
  function renderTime() {
    var today = last.today, rg = rangeOf(period, today), from = rg[0], to = rg[1];
    function nameOf(id) { var p = project(id); return p ? p.name : id === 'unassigned' ? 'Folders with no PROJECT.md' : id + ' (removed)'; }
    var perDay = {}, perDayProj = {}, perProj = {};
    (last.daily.rows || []).forEach(function (r) {
      perDay[r.date] = (perDay[r.date] || 0) + r.hours;
      (perDayProj[r.date] = perDayProj[r.date] || []).push(r);
      if (r.date >= from && r.date <= to) perProj[r.project] = (perProj[r.project] || 0) + r.hours;
    });
    var usage = last.daily.usage || [], inPeriod = function (r) { return r.date >= from && r.date <= to; };
    var aiDay = sumUsage(usage, function (r) { return r.date; });
    var aiProj = sumUsage(usage, function (r) { return r.project; }, inPeriod);
    var aiAll = sumUsage(usage, function () { return 'all'; }, inPeriod).all;
    var deskDay = {}; (last.daily.desk || []).forEach(function (r) { deskDay[r.date] = r; });
    Object.keys(aiProj).forEach(function (k) { if (!(k in perProj)) perProj[k] = 0; });
    seg($('tvPeriods'), PERIODS, period, setPeriod);
    var total = 0; Object.keys(perProj).forEach(function (k) { total += perProj[k]; });
    $('tvRange').textContent = rg[2] + (from !== to ? ' · ' + shortDate(from) + ' to ' + shortDate(to) : '');
    var tt = $('tvTotal'); tt.textContent = fmt1(total) + ' h';
    var small = el('small', null, money(aiAll ? aiAll.usd : 0) + ' API value'); small.title = AI_NOTE; tt.appendChild(small);
    var note = $('tvNote'); note.hidden = false;
    note.textContent = AI_NOTE + (aiAll ? ' This period: ' + tokenTip(aiAll) + '.' : '') + (aiAll && aiAll.unpriced ? ' ' + tokens(aiAll.unpriced) + ' tokens are on a model with no price yet, so they count as $0.' : '');
    $('tvHint').textContent = 'Click a day to see just that day';
    var box = $('tvDays'); box.textContent = '';
    var start = addDays(today, -(CHART_DAYS - 1)), maxDay = 0, d, i = 0;
    for (d = start; d <= today; d = addDays(d, 1)) maxDay = Math.max(maxDay, perDay[d] || 0);
    for (d = start; d <= today; d = addDays(d, 1), i++) (function (day, n) {
      var h = perDay[day] || 0;
      var b = el('button', [day >= from && day <= to ? 'in' : '', from === to && day === from ? 'sel' : '', day === today ? 'today' : ''].join(' ').trim() || null);
      b.type = 'button';
      var bar = el('i'); bar.style.height = maxDay ? 'calc((100% - 18px) * ' + (h / maxDay).toFixed(4) + ')' : '2px';
      var lines = (perDayProj[day] || []).slice().sort(function (a, c) { return c.hours - a.hours; }).map(function (r) { return '  ' + nameOf(r.project) + ' ' + fmt1(r.hours) + ' h'; });
      b.title = weekday(day) + ' ' + shortDate(day) + ': ' + fmt1(h) + ' h · ' + money(aiDay[day] ? aiDay[day].usd : 0) + ' API value' + (deskDay[day] ? ' · ' + fmt1(deskDay[day].hours) + ' h at the desk' : '') + (lines.length ? '\n' + lines.join('\n') : '');
      b.setAttribute('aria-label', b.title);
      b.onclick = function () { setPeriod(day); };
      add(b, bar, el('span', 'mono', (CHART_DAYS - 1 - n) % 7 === 0 ? String(Number(day.slice(8))) : ''));
      box.appendChild(b);
    })(d, i);
    function shown(h, x) { return h >= 0.05 || (x && x.usd >= 0.01); }
    function byHours(a, b) { return b.hours - a.hours || (b.ai ? b.ai.usd : 0) - (a.ai ? a.ai.usd : 0); }
    var proj = Object.keys(perProj).filter(function (k) { return shown(perProj[k], aiProj[k]); })
      .map(function (k) { return { label: nameOf(k), hours: perProj[k], ai: aiProj[k] }; }).sort(byHours);
    hbars($('tvProjects'), proj, 'No time in this period.');
    $('tvProjMeta').textContent = proj.length ? proj.length + ' project' + (proj.length > 1 ? 's' : '') + (aiAll && aiAll.tokens ? ' · ' + tokens(aiAll.tokens) + ' tokens' : '') : '';
    var tags = {};
    function addTo(m, key, h, x) {
      var t = m[key] || (m[key] = { hours: 0, ai: null });
      t.hours += h;
      if (x) { t.ai = t.ai || { usd: 0, tokens: 0, cacheRead: 0, unpriced: 0 }; t.ai.usd += x.usd; t.ai.tokens += x.tokens; t.ai.cacheRead += x.cacheRead; }
    }
    Object.keys(perProj).forEach(function (k) {
      var p = project(k), h = perProj[k], x = aiProj[k];
      (p && p.tags && p.tags.length ? p.tags : [k === 'unassigned' ? 'unassigned' : 'untagged']).forEach(function (tg) { addTo(tags, tg, h, x); });
    });
    hbars($('tvTags'), Object.keys(tags).filter(function (k) { return shown(tags[k].hours, tags[k].ai); }).map(function (k) { return { label: k, hours: tags[k].hours, ai: tags[k].ai }; }).sort(byHours), 'No time in this period.');
    renderSpend(from, to, today);
    renderDesk(rg, deskDay);
  }

  // ── At the desk (2026-12-07, Tenzin asked; kept to the bottom of Time): hours per project add up
  // across sessions running at once; time at the desk counts them once, like looking down on the
  // timeline. At once = session time / time at the desk. The period chosen above (from /daily, cut at
  // midnight so days add up), today, the last 7 days and all time (from /time?detail=1).
  function renderDesk(rg, deskDay) {
    var rows = [], seen = {};
    function deskRow(label, desk, sess, key) {
      if (key && seen[key]) return;
      if (key) seen[key] = true;
      rows.push([label, desk, sess]);
    }
    var pd = 0, ps = 0;
    for (var d = rg[0]; d <= rg[1]; d = addDays(d, 1)) if (deskDay[d]) { pd += deskDay[d].hours; ps += deskDay[d].sessionHours; }
    var key = period === 'today' || period === last.today ? 'today' : period === '7d' ? 'week' : null;
    deskRow(rg[2], pd, ps, key);
    if (last.tToday) deskRow('Today', last.tToday.total.desk || 0, last.tToday.total.sessionHours || 0, 'today');
    if (last.tWeek) deskRow('Last 7 days', last.tWeek.total.desk || 0, last.tWeek.total.sessionHours || 0, 'week');
    if (last.tAll) deskRow('All time', last.tAll.total.desk || 0, last.tAll.total.sessionHours || 0, 'all');
    var tbl = el('table', 'sp-table'), head = el('tr'), body = el('tbody');
    ['', 'At the desk', 'Session time', 'At once'].forEach(function (h) { head.appendChild(el('th', null, h)); });
    rows.forEach(function (r) {
      body.appendChild(add(el('tr'), el('td', null, r[0]), el('td', 'mono', fmt1(r[1]) + ' h'), el('td', 'mono', fmt1(r[2]) + ' h'),
        el('td', 'mono', r[1] > 0 ? (Math.round(10 * r[2] / r[1]) / 10).toFixed(1) + '×' : '–')));
    });
    var box = $('tvDesk'); box.textContent = '';
    box.appendChild(add(tbl, add(el('thead'), head), body));
  }

  // ── API value by day (2026-11-25): the last 31 days, stacked by kind of
  // work. Each project counts once. The work groups are the hub's own (/status `spend`: up to two
  // [tag, label] pairs, the first a project has wins); a hub that names none has one, Client work (a
  // project with a client). Every other project is personal; folders with no PROJECT.md are no project. Its colours (missioncontrol.css)
  // were validated per light and dark theme. The legend gives each group's total for the period chosen
  // above, the tooltip each day's split, and the table every figure without hovering.
  var SPEND = []; // [key, label, colour class], set by renderSpend
  var spendTable = false;
  function spendGroups() {
    var s = last && last.status && last.status.spend, work = s && s.length ? s.slice(0, 2) : [['client:', 'Client work']];
    return work.map(function (g, i) { return [g[0], g[1], 'sp-g' + (i + 1)]; }).concat([['personal', 'Personal', 'sp-g3'], ['none', 'No project', 'sp-none']]);
  }
  function spendGroup(id) {
    if (id === 'unassigned') return 'none';
    var p = project(id), t = (p && p.tags) || [];
    for (var i = 0; i < SPEND.length - 2; i++) { var k = SPEND[i][0]; if (k === 'client:' ? !!(p && p.client) : t.indexOf(k) >= 0) return k; }
    return 'personal';
  }
  function spendNote() {
    var work = SPEND.slice(0, -2);
    return 'Each project counts once: ' + (work[0][0] === 'client:' ? 'a project with a client is client work, every other project personal'
      : 'a work tag wins (' + work.map(function (g) { return g[0]; }).join(', then ') + '); other tags and no tag count as personal')
      + '; folders with no PROJECT.md are no project. Not a charge: what Claude Code\'s tokens would cost at API prices.';
  }
  function renderSpend(from, to, today) {
    SPEND = spendGroups();
    $('spNote').textContent = spendNote();
    var start = addDays(today, -(CHART_DAYS - 1)), byDay = {}, inPeriod = {}, max = 0, maxDay = null, d;
    SPEND.forEach(function (g) { inPeriod[g[0]] = 0; });
    (last.daily.usage || []).forEach(function (r) {
      if (r.date < start || r.date > today || !(r.usd > 0)) return;
      var g = spendGroup(r.project), x = byDay[r.date] || (byDay[r.date] = { total: 0 });
      x[g] = (x[g] || 0) + r.usd; x.total += r.usd;
      if (r.date >= from && r.date <= to) inPeriod[g] += r.usd;
    });
    for (d = start; d <= today; d = addDays(d, 1)) if (byDay[d] && byDay[d].total > max) { max = byDay[d].total; maxDay = d; }
    $('spTip').hidden = true;
    var leg = $('spLegend'); leg.textContent = '';
    SPEND.forEach(function (g) { leg.appendChild(add(el('span', 'sp-key'), el('i', 'sp-sw ' + g[2]), el('span', null, g[1]), el('b', 'mono', money(inPeriod[g[0]])))); });
    $('spHint').textContent = max ? 'Highest day ' + money(max) + ', ' + weekday(maxDay) + ' ' + shortDate(maxDay) : 'No API value in these 31 days';
    var tb = $('spTable');
    tb.textContent = spendTable ? 'Chart' : 'Table';
    tb.setAttribute('aria-pressed', String(spendTable));
    tb.onclick = function () { beep('tab'); spendTable = !spendTable; renderSpend(from, to, today); };
    var box = $('spDays'), tbox = $('spTableBox');
    box.hidden = spendTable; tbox.hidden = !spendTable;
    box.textContent = ''; tbox.textContent = '';
    if (spendTable) { tbox.appendChild(spendTableOf(byDay, start, today)); return; }
    var i = 0;
    for (d = start; d <= today; d = addDays(d, 1), i++) (function (day, n) {
      var x = byDay[day] || { total: 0 };
      var b = el('button', ['sp-col', day >= from && day <= to ? 'in' : '', from === to && day === from ? 'sel' : '', day === today ? 'today' : ''].join(' ').trim());
      b.type = 'button';
      var stack = el('span', 'sp-stack');
      stack.style.height = max ? 'calc((100% - 16px) * ' + (x.total / max).toFixed(4) + ')' : '0px';
      SPEND.forEach(function (g) { var v = x[g[0]] || 0; if (v > 0) { var seg_ = el('i', g[2]); seg_.style.flexGrow = String(v); stack.appendChild(seg_); } });
      b.setAttribute('aria-label', weekday(day) + ' ' + shortDate(day) + ': ' + money(x.total) + ' API value' + SPEND.filter(function (g) { return x[g[0]]; }).map(function (g) { return ', ' + g[1] + ' ' + money(x[g[0]]); }).join(''));
      b.onclick = function () { setPeriod(day); };
      b.onpointerenter = b.onfocus = function () { spendTip(b, day, x); };
      b.onpointerleave = b.onblur = function () { $('spTip').hidden = true; };
      add(b, stack, el('span', 'mono', (CHART_DAYS - 1 - n) % 7 === 0 ? String(Number(day.slice(8))) : ''));
      box.appendChild(b);
    })(d, i);
  }
  /** One tooltip, every group that day: the value first, keyed by a short line of its colour. Beside the column, never over it. */
  function spendTip(b, day, x) {
    var t = $('spTip'); t.textContent = '';
    t.appendChild(add(el('div', 'h'), el('b', 'mono', money(x.total)), document.createTextNode(' ' + weekday(day) + ' ' + shortDate(day))));
    SPEND.forEach(function (g) { if (x[g[0]]) t.appendChild(add(el('div', 'r'), el('i', 'sp-line ' + g[2]), el('b', 'mono', money(x[g[0]])), el('span', null, g[1]))); });
    if (!x.total) t.appendChild(el('div', 'r', 'No API value'));
    t.hidden = false;
    var r = b.getBoundingClientRect(), host = $('spDays').getBoundingClientRect(), w = t.offsetWidth;
    var left = r.right - host.left + 6;
    if (left + w > host.width) left = Math.max(0, r.left - host.left - 6 - w);
    t.style.left = left + 'px';
  }
  function spendTableOf(byDay, start, today) {
    var any = false, tbl = el('table', 'sp-table'), head = el('tr'), body = el('tbody');
    ['Day'].concat(SPEND.map(function (g) { return g[1]; }), ['Total']).forEach(function (h) { head.appendChild(el('th', null, h)); });
    for (var d = today; d >= start; d = addDays(d, -1)) {
      var x = byDay[d];
      if (!x || !x.total) continue;
      any = true;
      var tr = add(el('tr'), el('td', null, weekday(d) + ' ' + shortDate(d)));
      SPEND.forEach(function (g) { tr.appendChild(el('td', 'mono', x[g[0]] ? money(x[g[0]]) : '–')); });
      body.appendChild(add(tr, el('td', 'mono', money(x.total))));
    }
    return any ? add(tbl, add(el('thead'), head), body) : el('p', 'empty', 'No API value in these 31 days.');
  }

  // ── The graph (#graph): graph.html in a frame, drawn by the journal's own engine (/thoughts.js).
  // The frame reloads only when the half-life changes (?h=); leaving the view empties it, so a
  // hidden canvas isn't animating. A click on a project there posts {type: 'mc:open', id}.
  function renderGraph() {
    var f = $('graphFrame'), want = 'graph.html?h=' + halfLife();
    if (f.getAttribute('src') !== want) f.setAttribute('src', want);
    seg($('graphHalflife'), CHOICES.map(function (c) { return [c[0], c[1]]; }), halfLife(), function (h) { beep('tab'); lsSet(K.halfLife, String(h)); renderGraph(); load(); });
    var box = $('graphFocus'); box.textContent = '';
    var p = graphFocus && project(graphFocus);
    if (!p) return;
    var m = momOf(p.id);
    box.appendChild(add(el('div', 'panel graph-focus'), ic(I.folder, 'var(--gold-ink)'), el('b', null, p.name),
      el('span', 'muted', fmt1(m.momentum) + ' momentum · ' + fmt1(m.week) + ' h in 7 days · last worked ' + lastWorked(m.lastAt, last.today, true)),
      button('btn', 'Its page', goBeep('p:' + p.id), I.folderOpen), openLink(p),
      button('lnk', 'Close', function () { graphFocus = null; renderGraph(); })));
  }
  window.addEventListener('message', function (e) {
    var f = $('graphFrame');
    if (e.origin !== location.origin || !f || e.source !== f.contentWindow) return;
    if (!e.data || e.data.type !== 'mc:open' || typeof e.data.id !== 'string') return;
    graphFocus = e.data.id;
    if (active === 'graph') renderGraph();
  });

  // ── Settings: themes, sounds, the phone, the figures, the system, connected apps ──
  function renderSettings() {
    var sm = $('simpleOn');
    sm.checked = simpleOn();
    sm.onchange = function () { setSimple(sm.checked); };
    var looks = $('looks'), cur = lookNow();
    looks.textContent = '';
    [['Light', 'light'], ['Dark', 'dark'], ['High contrast', 'hc']].forEach(function (g) {
      looks.appendChild(el('div', 'lbl', g[0]));
      var grid = el('div', 'looks-g');
      LOOKS.filter(function (t) { return g[1] === 'hc' ? t[2].indexOf('hc') === 0 : t[2] === g[1]; }).forEach(function (t) {
        var b = el('button', 'look'); b.type = 'button';
        var sw = el('span', 'sw'); sw.setAttribute('data-look', t[0]); sw.setAttribute('aria-hidden', 'true');
        add(sw, el('i'), el('i'), el('i'), el('i'));
        add(b, sw, el('span', null, t[1]));
        b.setAttribute('aria-pressed', String(t[0] === cur));
        b.onclick = function () { setLook(t[0]); };
        grid.appendChild(b);
      });
      looks.appendChild(grid);
    });
    var s = soundPrefs(), on = $('soundOn');
    on.checked = s.on;
    on.onchange = function () { var x = soundPrefs(); x.on = on.checked; saveSounds(x); if (x.on) tone('done'); renderStatusbar(); };
    var sigs = $('sigs'); sigs.textContent = '';
    SIGS.forEach(function (g) {
      var play = button('icb', null, function () { tone(g[0]); }, I.play); play.setAttribute('aria-label', 'Play: ' + g[1]);
      var cb = el('input'); cb.type = 'checkbox'; cb.checked = !s.off[g[0]];
      cb.onchange = function () { var x = soundPrefs(); if (cb.checked) delete x.off[g[0]]; else x.off[g[0]] = true; saveSounds(x); };
      var lab = add(el('label', 'check'), cb, document.createTextNode('On'));
      sigs.appendChild(add(el('div', 'sig'), play, el('span', 'nm', g[1]), el('span', 'd', g[2]), lab));
    });
    seg($('phoneDefault'), [['cards', 'Cards'], ['wall', 'Wall'], ['timeline', 'Timeline']], lsGet(K.phone) || 'cards', function (k) { beep('tab'); lsSet(K.phone, k); phoneView = k; renderSettings(); });
    var sl = $('slideOn'); sl.checked = lsGet(K.slide) !== 'off';
    sl.onchange = function () { lsSet(K.slide, sl.checked ? 'on' : 'off'); };
    renderSystem(last.status);
    renderApps(last.grants, last.status.now || nowS());
  }
  function renderSystem(st) {
    var box = $('status'), bad = 0; box.textContent = '';
    function led(label, ts, okWithin, warnWithin) {
      var age = ts ? st.now - ts : Infinity, state = age <= okWithin ? 'ok' : age <= warnWithin ? 'warn' : 'bad';
      if (state !== 'ok') bad++;
      box.appendChild(add(el('span'), el('i', state), document.createTextNode(label + ' ' + ago(ts, st.now))));
    }
    if (HAS('tick')) led('Emails checked', st.lastTickAt, 15 * 60, 2 * 3600);
    if (HAS('calendar')) led('Calendar checked', st.lastCalendarSyncAt, 45 * 60, 6 * 3600);
    led('Last Claude session', st.lastActivityAt, 2 * 86400, 7 * 86400);
    led(st.projects + ' projects synced', st.lastIndexAt, 2 * 86400, 7 * 86400);
    if ('lastUsageAt' in st) led('AI use counted', st.lastUsageAt, 2 * 86400, 7 * 86400);
    $('sysSummary').textContent = bad ? bad + ' part' + (bad > 1 ? 's' : '') + ' to look at' : 'Everything running';
  }
  function renderApps(grants, now) {
    var box = $('apps'); box.textContent = '';
    $('setApps').parentNode.hidden = !HAS('grants');
    if (!HAS('grants')) return;
    if (!grants.length) {
      return box.appendChild(el('p', 'empty', ' None yet. To use Mission Control from claude.ai or your phone: in claude.ai, Settings → Connectors → Add custom connector, and paste ' + location.origin + '/api/hub/mcp'));
    }
    grants.forEach(function (g) {
      var r = add(el('div', 'app-row'), add(el('div', 'main'), el('div', null, g.clientName), el('div', 'meta', 'Connected ' + ago(g.createdAt, now) + ' · last used ' + ago(g.lastUsedAt, now))));
      var b = button('btn2', 'Disconnect', function () {
        if (!window.confirm('Disconnect ' + g.clientName + '? It loses access straight away; connect it again from the app.')) return;
        b.disabled = true;
        api('/oauth/grants/' + encodeURIComponent(g.id) + '/revoke', {}).then(load, function (e) { b.disabled = false; window.alert('Could not disconnect: ' + e.message); });
      });
      r.appendChild(b);
      box.appendChild(r);
    });
  }

  // ── Summaries (2026-11-26): a sentence or a paragraph about a day, a project or a session, that
  // you can listen to. The hub writes it with a small model from what each session was asked and
  // answered (mc digests) and its own figures, and keeps it. Play reads it with an ElevenLabs voice
  // when the hub has a key (the hub makes the audio once and keeps it: voice.ts), or with the
  // browser's own voice. Short, Medium or Long, the voice and the speed are remembered.
  var SUM_LEN = [['short', 'Short'], ['medium', 'Medium'], ['long', 'Long'], ['last', 'Last message']], sumAsk = null, sumSeq = 0, sumId = null;
  // What a speaker reads (27 Nov): a summary at a length, or Claude's last message as it said it. Kept
  // apart for the day, projects and sessions (sessions on Last message and the day on Short, say), each
  // falling back to the one choice there was before.
  function sumLenOf(kind) {
    var ok = function (v) { return SUM_LEN.some(function (x) { return x[0] === v; }) ? v : ''; };
    return ok(lsGet(K.sumLen + ':' + kind)) || ok(lsGet(K.sumLen)) || 'short';
  }
  var SPEECH = 'speechSynthesis' in window && typeof SpeechSynthesisUtterance !== 'undefined';
  // The hub's voices: null until asked (once a page load), [] when it has none.
  var hubVoices = null, hubVoicesP = null, playSeq = 0, audioUrls = [], sumMetaText = '', sumNote = '';
  // Who is playing: the pop-up's Play ('pop'), or a Summary button (one click plays it, 27 Nov).
  // state: false, 'wait' (loading) or true (playing); text and voice: what is read, and in what voice.
  var player = { owner: null, state: false, text: '', voice: '' };
  var sumAudio = typeof Audio === 'function' ? new Audio() : null;
  var EL = 'el:';
  // Speed (2026-11-27) is the page's, not ElevenLabs': the kept MP3 is played faster (same pitch; the
  // browsers' default, kept explicit), so every speed is free and changes at once. ElevenLabs' own
  // speed setting stops at 1.2 and would be a new paid reading for each. The browser's voice takes it
  // as its rate. speechAt: where the browser's voice has got to, so a new speed carries on from there.
  var SPEEDS = [1, 1.25, 1.5, 1.75, 2], speechAt = 0;
  if (sumAudio) { if ('preservesPitch' in sumAudio) sumAudio.preservesPitch = true; else sumAudio.webkitPreservesPitch = true; }
  function sumSpeed() { var s = Number(lsGet(K.speed)); return SPEEDS.indexOf(s) >= 0 ? s : 1; }
  function fillSpeed() {
    var sel = $('sumSpeed'), now = sumSpeed();
    sel.textContent = '';
    SPEEDS.forEach(function (s) {
      var o = el('option', null, s + '×');
      o.value = String(s);
      if (s === now) o.selected = true;
      sel.appendChild(o);
    });
    sel.hidden = !canSpeak();
  }
  // A Summary button (27 Nov, Tenzin's call) is a speaker. One click reads the summary aloud with the
  // length, voice and speed picked last, and a click while it reads stops it. A double click opens the
  // pop-up to change them (so does a right click, or the keyboard's menu key). A single click waits a
  // moment for a second one, so a double click never starts the reading first.
  var DBL_MS = 260;
  function sumBtn(kind, id, title, cls, iconOnly) {
    if (!HAS('summaries')) return null;
    var b = button((cls || 'btn2') + ' sum-btn', iconOnly ? null : 'Summary', null, I.unmute), wait = null;
    var tip = 'Click to hear a summary of ' + title + '. Double-click for its length, voice and speed.';
    b.title = tip;
    b.setAttribute('data-tip', tip);
    b.setAttribute('aria-pressed', 'false');
    if (iconOnly) b.setAttribute('aria-label', 'Hear a summary of ' + title);
    b._sum = { kind: kind, id: id, title: title };
    var open = function (e) {
      if (e) { e.stopPropagation(); e.preventDefault(); }
      clearTimeout(wait); wait = null;
      if (player.owner === b) stopVoice();
      beep('tab');
      openSummary(kind, id, title);
    };
    b.onclick = function (e) {
      if (e) e.stopPropagation();
      if (player.owner === b && player.state) { clearTimeout(wait); wait = null; stopVoice(); return; }
      if (wait || (e && e.detail > 1)) return; // the second click of a double click
      wait = setTimeout(function () { wait = null; quickPlay(b); }, DBL_MS);
    };
    b.ondblclick = open;
    b.oncontextmenu = open;
    return b;
  }
  /** One click on a Summary button: the summary (written, or kept, by the hub) read aloud at once.
   *  Anything that goes wrong opens the pop-up, which says what it was. */
  function quickPlay(b) {
    var s = b._sum, last = b._last;
    stopVoice();
    player.owner = b;
    // A browser that plays sound only from a click (Safari) refused the last one: it is here now, so
    // this click plays it straight away, without asking the hub again first.
    if (last && last.ready) { last.ready = false; player.text = last.text; player.voice = last.voice; playHub(last.id, last.voice.slice(EL.length)); return; }
    var my = playSeq;
    setPlay('wait');
    api('/summary', { kind: s.kind, id: s.id, length: sumLenOf(s.kind) })
      .then(function (j) { return askHubVoices().then(function () { return j; }); })
      .then(function (j) {
        if (my !== playSeq) return; // stopped, or something else started since
        player.text = j.text; player.voice = pickVoice();
        b._last = { id: j.id, text: j.text, voice: player.voice, ready: false };
        if (player.voice.indexOf(EL) === 0 && j.id && sumAudio) playHub(j.id, player.voice.slice(EL.length));
        else if (SPEECH) speakFrom(0);
        else { setPlay(false); player.owner = null; openSummary(s.kind, s.id, s.title); }
      })
      .catch(function () {
        if (my !== playSeq) return;
        setPlay(false); player.owner = null;
        openSummary(s.kind, s.id, s.title); // it asks again and says why it could not be written
      });
  }
  function openSummary(kind, id, title, note) {
    sumNote = note || '';
    sumAsk = { kind: kind, id: id, title: title };
    $('sumTitle').textContent = title;
    $('sumPop').hidden = false;
    renderSumLen();
    fillVoices();
    askHubVoices();
    loadSummary(false);
    setTimeout(function () { $('sumClose').focus(); }, 0);
  }
  function closeSummary() { stopVoice(); $('sumPop').hidden = true; sumAsk = null; sumSeq++; }
  function renderSumLen() {
    var box = $('sumLen');
    box.textContent = '';
    var kind = sumAsk ? sumAsk.kind : 'day';
    seg(box, SUM_LEN, sumLenOf(kind), function (k) { beep('tab'); lsSet(K.sumLen + ':' + kind, k); renderSumLen(); loadSummary(false); });
  }
  function loadSummary(fresh) {
    var a = sumAsk, my = ++sumSeq, text = $('sumText');
    if (!a) return;
    var len = sumLenOf(a.kind), last = len === 'last';
    stopVoice();
    sumId = null;
    $('sumAgain').hidden = last; // nothing to write again: it is what Claude said
    text.textContent = last ? 'Finding it…' : fresh ? 'Writing it again…' : 'Writing…';
    text.classList.add('wait');
    $('sumMeta').textContent = '';
    $('sumPlay').disabled = true; $('sumAgain').disabled = true;
    api('/summary', { kind: a.kind, id: a.id, length: len, fresh: !!fresh })
      .then(function (j) {
        if (my !== sumSeq) return; // closed, or another length asked for since
        text.classList.remove('wait');
        $('sumAgain').disabled = false;
        text.textContent = j.text;
        sumId = j.id || null;
        $('sumPlay').disabled = !canSpeak();
        sumMetaText = (last ? 'Claude\'s last message, ' + ago(j.said || j.at, nowS()) : j.cached ? 'Written ' + ago(j.at, nowS()) : 'Just written') + (canSpeak() ? '' : ' · this browser cannot read it aloud');
        $('sumMeta').textContent = sumNote || sumMetaText; // why a one-click reading stopped, if it did
        sumNote = '';
      })
      .catch(function (e) {
        if (my !== sumSeq) return;
        text.classList.remove('wait');
        text.textContent = sumError(a, e);
        sumNote = '';
        $('sumAgain').disabled = false;
      });
  }
  /** The hub's refusals in words (its messages: app.ts POST /summary). */
  function sumError(a, e) {
    var m = (e && e.message) || '';
    if (e && e.gate) return 'Your sign-in has run out. Reload the page to sign in again.';
    if (/^no notes/.test(m)) return 'No notes from this session yet. They reach the hub within ten minutes of it working.';
    if (/^no message/.test(m)) return 'Claude has not said anything here yet that reached the hub.';
    if (/^no (day|project) called/.test(m)) return 'Nothing to summarise here.';
    if (/summaries are off/.test(m)) return 'Summaries are off: the hub has no model key.';
    if (/in a day is the limit/.test(m)) return 'That is the most summaries for one day. Try again tomorrow.';
    if (!m || /fetch|network|load failed/i.test(m)) return 'Could not reach the hub. Try again in a moment.';
    return 'The summary could not be written: ' + m;
  }
  /** English voices, the best first: Australian, then British, then any; enhanced ones first. */
  function voiceList() {
    if (!SPEECH) return [];
    var score = function (v) { return (/en[-_]AU/i.test(v.lang) ? 4 : /en[-_]GB/i.test(v.lang) ? 2 : 1) + (/premium|enhanced|natural|neural|siri/i.test(v.name) ? 3 : 0); };
    return speechSynthesis.getVoices().filter(function (v) { return /^en([-_]|$)/i.test(v.lang); })
      .sort(function (a, b) { return score(b) - score(a) || a.name.localeCompare(b.name); });
  }
  function canSpeak() { return SPEECH || !!(hubVoices && hubVoices.length && sumAudio); }
  /** The hub's ElevenLabs voices, asked once a page load. Without a key (a 503) the list is the browser's. */
  function askHubVoices() {
    if (!sumAudio) return Promise.resolve();
    if (!hubVoicesP) {
      hubVoicesP = optional(api('/summary/voices')).then(function (j) {
        hubVoices = j && j.voices ? j.voices : [];
        if ($('sumPop').hidden) return;
        fillVoices();
        if (sumId) $('sumPlay').disabled = !canSpeak();
      }, function () { hubVoices = []; });
    }
    return hubVoicesP;
  }
  /** The voice picked last while it is still offered, or else the first: ElevenLabs', then this browser's. */
  function pickVoice() {
    var hub = (sumAudio && hubVoices) || [], want = lsGet(K.voice) || '';
    var values = hub.map(function (v) { return EL + v.id; }).concat(voiceList().map(function (v) { return v.voiceURI; }));
    return values.indexOf(want) >= 0 ? want : values[0] || '';
  }
  function hubVoiceName(v) {
    var accent = v.accent ? v.accent.charAt(0).toUpperCase() + v.accent.slice(1) : '';
    return v.name + (accent ? ' (' + accent + ')' : '');
  }
  /** ElevenLabs' voices first (Australian first), then this browser's; the one picked last, or the first. */
  function fillVoices() {
    var sel = $('sumVoice'), list = voiceList(), hub = (sumAudio && hubVoices) || [], pick = pickVoice();
    sel.textContent = '';
    sel.hidden = !list.length && !hub.length;
    function opt(box, value, label) {
      var o = el('option', null, label);
      o.value = value;
      if (value === pick) o.selected = true;
      box.appendChild(o);
    }
    var group = function (label) { var g = document.createElement('optgroup'); g.label = label; sel.appendChild(g); return g; };
    if (hub.length) {
      var g1 = list.length ? group('ElevenLabs') : sel;
      hub.forEach(function (v) { opt(g1, EL + v.id, hubVoiceName(v)); });
    }
    if (list.length) {
      var g2 = hub.length ? group('This browser') : sel;
      list.forEach(function (v) { opt(g2, v.voiceURI, v.name + ' (' + v.lang.replace('_', '-') + ')'); });
    }
    fillSpeed();
  }
  /** Show the reading's state on whatever started it: the pop-up's Play, or a Summary button (its
   *  speaker becomes Stop while it reads, and pulses while it loads). */
  function setPlay(state) {
    var o = player.owner, on = !!state;
    player.state = state;
    if (o && o !== 'pop') {
      o.classList.toggle('sum-wait', state === 'wait');
      o.setAttribute('aria-pressed', String(on));
      o.querySelector('.ci').textContent = String.fromCharCode(state === true ? I.stop : I.unmute);
      var t = o.lastChild;
      if (t && t.nodeType === 3) t.textContent = state === 'wait' ? 'Loading' : state === true ? 'Stop' : 'Summary';
      return;
    }
    var b = $('sumPlay');
    b.textContent = '';
    add(b, ic(on ? I.stop : I.play), document.createTextNode(state === 'wait' ? 'Loading' : on ? 'Stop' : 'Play'));
    b.setAttribute('aria-pressed', String(on));
  }
  function stopVoice() {
    playSeq++;
    if (SPEECH) speechSynthesis.cancel();
    if (sumAudio) sumAudio.pause();
    setPlay(false);
    player.owner = null;
  }
  function playVoice() {
    if (player.owner === 'pop' && player.state) { stopVoice(); return; }
    var text = $('sumText').textContent, choice = $('sumVoice').value || '';
    if (!text || $('sumText').classList.contains('wait')) return;
    stopVoice(); // a Summary button's reading, if one is going
    player.owner = 'pop'; player.text = text; player.voice = choice;
    if (choice.indexOf(EL) === 0 && sumId && sumAudio) { playHub(sumId, choice.slice(EL.length)); return; }
    if (SPEECH) speakFrom(0);
  }
  /** The browser's voice, from a place in the summary, at the chosen speed. Each start invalidates the
   *  one before (playSeq), so a cancelled reading's late end never stops the new one. Voices that send
   *  no word boundaries (some network voices) carry on from where that reading began instead. */
  function speakFrom(from) {
    var my = ++playSeq, choice = player.voice || '';
    var u = new SpeechSynthesisUtterance(player.text.slice(from)), v = voiceList().filter(function (x) { return x.voiceURI === choice; })[0];
    if (v) { u.voice = v; u.lang = v.lang; } else u.lang = 'en-AU';
    u.rate = sumSpeed();
    speechAt = from;
    u.onboundary = function (e) { if (my === playSeq && e.name !== 'sentence') speechAt = from + e.charIndex; };
    u.onend = u.onerror = function () { if (my === playSeq) setPlay(false); };
    speechSynthesis.cancel();
    speechSynthesis.speak(u);
    setPlay(true);
  }
  /** The summary in an ElevenLabs voice: the hub makes it once and keeps it; this page keeps the
   *  last few it played, so Play again starts at once. */
  function playHub(id, voice) {
    var my = ++playSeq, key = id + '|' + voice, meta = $('sumMeta'), o = player.owner;
    var have = audioUrls.filter(function (x) { return x.key === key; })[0];
    if (SPEECH) speechSynthesis.cancel();
    function failed(e) {
      if (my !== playSeq) return;
      setPlay(false);
      var btn = o && o !== 'pop' ? o : null;
      // A browser that only plays sound started by a click (Safari): it is here now, so the next
      // press plays it straight from the click.
      if (e && e.name === 'NotAllowedError') {
        if (btn && btn._last) { btn._last.ready = true; btn.title = 'Ready: click to hear it.'; return; }
        meta.textContent = 'Ready: press Play to hear it.'; return;
      }
      if (btn) { player.owner = null; openSummary(btn._sum.kind, btn._sum.id, btn._sum.title, voiceError(e)); return; }
      meta.textContent = voiceError(e);
    }
    function start(url) {
      if (my !== playSeq) return; // stopped, closed or another voice since
      if (o && o !== 'pop') o.title = o.getAttribute('data-tip'); else meta.textContent = sumMetaText;
      sumAudio.src = url;
      // Loading a new source puts playbackRate back to defaultPlaybackRate, so both carry the speed.
      sumAudio.defaultPlaybackRate = sumAudio.playbackRate = sumSpeed();
      setPlay(true);
      var p = sumAudio.play();
      if (p && p.catch) p.catch(failed);
    }
    if (have) { start(have.url); return; } // played before: straight from the click
    setPlay('wait');
    apiBlob('/summary/audio', { id: id, voice: voice }).then(function (blob) {
      var url = URL.createObjectURL(blob);
      audioUrls.push({ key: key, url: url });
      while (audioUrls.length > 12) URL.revokeObjectURL(audioUrls.shift().url);
      start(url);
    }).catch(failed);
  }
  /** The hub's refusals for a voice in words (app.ts POST /summary/audio). */
  function voiceError(e) {
    var m = (e && e.message) || '';
    if (e && e.gate) return 'Your sign-in has run out. Reload the page to sign in again.';
    if (/voice is off/.test(m)) return 'The hub has no ElevenLabs key: pick a voice under This browser.';
    if (/characters of speech in a day/.test(m)) return 'That is the most speech for one day: pick a voice under This browser.';
    if (/^no such summary/.test(m)) return 'Press Write again, then Play.';
    if (/did not answer: (.*)/.test(m)) return 'ElevenLabs did not read it: ' + /did not answer: (.*)/.exec(m)[1];
    if (!m || /fetch|network|load failed/i.test(m)) return 'Could not reach the hub. Try again in a moment.';
    return 'It could not be read aloud: ' + m;
  }
  if (sumAudio) {
    sumAudio.addEventListener('ended', function () { setPlay(false); });
    sumAudio.addEventListener('error', function () {
      if (player.state !== true || !sumAudio.getAttribute('src')) return;
      var o = player.owner;
      setPlay(false);
      if (o && o !== 'pop') { player.owner = null; openSummary(o._sum.kind, o._sum.id, o._sum.title, 'The audio would not play in this browser.'); }
      else $('sumMeta').textContent = 'The audio would not play in this browser.';
    });
  }
  setPlay(false);
  $('sumClose').appendChild(ic(I.close));
  $('sumClose').onclick = closeSummary;
  $('sumVeil').onclick = closeSummary;
  $('sumPlay').onclick = playVoice;
  $('sumAgain').onclick = function () { beep('tab'); loadSummary(true); };
  $('sumVoice').onchange = function () { lsSet(K.voice, $('sumVoice').value); if (player.owner === 'pop' && player.state) { stopVoice(); playVoice(); } };
  // A new speed: an ElevenLabs reading speeds up where it is; the browser's voice cannot change pace
  // mid-sentence, so it carries on from the word it was on, at the new pace.
  $('sumSpeed').onchange = function () {
    var s = Number($('sumSpeed').value);
    lsSet(K.speed, String(s));
    if (sumAudio) sumAudio.defaultPlaybackRate = sumAudio.playbackRate = s;
    if (SPEECH && speechSynthesis.speaking && player.state === true) speakFrom(speechAt);
  };
  if (SPEECH) speechSynthesis.addEventListener('voiceschanged', function () { if (!$('sumPop').hidden) fillVoices(); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !$('sumPop').hidden) { e.preventDefault(); closeSummary(); } });

  // ── The command palette (Ctrl or Cmd K, or Ctrl or Cmd P) ───────────────────
  var pal = { sel: 0, hits: [] };
  function commands() {
    // Going to one of the full views from Simple mode leaves it: that view is what was asked for.
    var full = function (f) { return function () { if (simpleOn()) { lsSet(K.simple, 'off'); document.documentElement.removeAttribute('data-simple'); } f(); }; };
    var c = [
      [simpleOn() ? 'View: Leave Simple Mode' : 'View: Simple Mode', simpleOn() ? I.screenNormal : I.screenFull, 'only what needs you', function () { setSimple(!simpleOn()); }],
      ['Sessions: Show Wall', I.layout, '', full(function () { lsSet(K.mode, 'wall'); phoneView = 'wall'; go('sessions'); })],
      ['Sessions: Show Timeline', I.time, '', full(function () { lsSet(K.mode, 'timeline'); phoneView = 'timeline'; go('sessions'); })],
      ['View: Sessions', I.sessions, '', full(function () { go('sessions'); })],
      ['View: All Projects', I.projects, '', full(function () { go('projects'); })],
      ['View: Time', I.time, '', full(function () { go('time'); })],
      ['View: Graph', I.graph, '', full(function () { go('graph'); })],
      ['View: Toggle Panel', I.panel, '', full(function () { lsSet(K.panel, panelOn() ? 'off' : 'on'); renderAll(); })],
      ['Preferences: Settings', I.settings, '', function () { go('settings'); }],
      ['Preferences: Color Theme', I.color, lookName(lookNow()), function () { go('settings'); }],
    ];
    if (last) sortedProjects('week').forEach(function (p) { c.push(['Go to Project: ' + p.id, I.folder, p.name !== p.id ? p.name : '', full(function () { go('p:' + p.id); })]); });
    LOOKS.forEach(function (t) { c.push(['Theme: ' + t[1], I.color, t[0] === lookNow() ? 'current' : '', function () { setLook(t[0]); }]); });
    var s = soundPrefs();
    c.push([s.on ? 'Sounds: Turn Off' : 'Sounds: Turn On', s.on ? I.mute : I.unmute, '', function () { var x = soundPrefs(); x.on = !x.on; saveSounds(x); if (x.on) tone('done'); renderStatusbar(); }]);
    c.push([lsGet(K.slide) === 'off' ? 'Figures: Slide Again' : 'Figures: Stop Sliding', I.play, '', function () { lsSet(K.slide, lsGet(K.slide) === 'off' ? 'on' : 'off'); }]);
    c.push(['Refresh', I.refresh, '', function () { load(); }]);
    return HAS('graph') ? c : c.filter(function (x) { return x[0] !== 'View: Graph'; });
  }
  function openPalette() {
    beep('tab');
    $('palette').hidden = false;
    var q = $('paletteQ'); q.value = ''; pal.sel = 0;
    renderPalette();
    q.focus();
  }
  function closePalette() { $('palette').hidden = true; }
  function renderPalette() {
    var words = $('paletteQ').value.toLowerCase().split(/\s+/).filter(Boolean);
    pal.hits = commands().filter(function (c) { var l = (c[0] + ' ' + c[2]).toLowerCase(); return words.every(function (w) { return l.indexOf(w) >= 0; }); });
    pal.sel = Math.max(0, Math.min(pal.sel, pal.hits.length - 1));
    var list = $('paletteList'); list.textContent = '';
    if (!pal.hits.length) return list.appendChild(el('div', 'empty', 'No matching commands'));
    pal.hits.forEach(function (c, i) {
      var b = button('cmd', null, function () { runCmd(i); }, c[1]);
      add(b, el('span', null, c[0]), c[2] ? el('small', null, c[2]) : null);
      b.setAttribute('role', 'option'); b.setAttribute('aria-selected', String(i === pal.sel));
      b.onmouseenter = function () { pal.sel = i; list.querySelectorAll('.cmd').forEach(function (x, j) { x.setAttribute('aria-selected', String(j === i)); }); };
      list.appendChild(b);
    });
    var on = list.children[pal.sel];
    if (on && on.scrollIntoView) on.scrollIntoView({ block: 'nearest' });
  }
  function runCmd(i) { var c = pal.hits[i]; closePalette(); if (c) { beep('tab'); c[3](); } }
  $('paletteQ').addEventListener('input', function () { pal.sel = 0; renderPalette(); });
  $('paletteQ').addEventListener('keydown', function (e) {
    if (e.key === 'ArrowDown') { e.preventDefault(); pal.sel = Math.min(pal.sel + 1, pal.hits.length - 1); renderPalette(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); pal.sel = Math.max(pal.sel - 1, 0); renderPalette(); }
    else if (e.key === 'Enter') { e.preventDefault(); runCmd(pal.sel); }
    else if (e.key === 'Escape') { e.preventDefault(); closePalette(); }
  });
  $('paletteVeil').onclick = closePalette;
  $('cmdBtn').onclick = openPalette;
  document.addEventListener('keydown', function (e) {
    if ((e.metaKey || e.ctrlKey) && !e.altKey && (e.key === 'k' || e.key === 'K' || e.key === 'p' || e.key === 'P') && !$('app').hidden) { e.preventDefault(); openPalette(); }
    else if (e.key === 'Escape' && !$('palette').hidden) closePalette();
  });

  // ── Loading ────────────────────────────────────────────────────────────────
  function load() {
    if (!lsGet(ACCESS)) { gate('Sign in to open Mission Control.', ['Sign in', SIGN_IN]); return; }
    var today = dayMel(), from7 = addDays(today, -6);
    var needAll = !last || !last.tAll || Date.now() - allAt > ALL_MS;
    var detail = function (from) { return optional(api('/time?by=project&detail=1&from=' + from + '&to=' + today)); };
    return Promise.all([api('/projects'), api('/momentum?h=' + halfLife()), api('/flags'), api('/status'), optional(api('/oauth/grants')), api('/daily?days=' + CHART_DAYS),
      optional(api('/due?days=14')), detail(today), detail(from7), needAll ? detail('2020-01-01') : Promise.resolve(last.tAll), optional(api('/stretches'))]).then(function (r) {
      var projects = (r[0].projects || []).filter(function (p) { return !p.missing; }), byId = {};
      projects.forEach(function (p) { byId[p.id] = p; });
      var has = function (x) { return x && x.total ? x : null; };
      if (needAll && has(r[9])) allAt = Date.now();
      last = { projects: projects, byId: byId, mom: r[1], flags: r[2].flags || [], status: r[3], grants: (r[4] && r[4].grants) || [], daily: r[5],
        due: r[6] ? r[6].items || [] : [], today: today, tToday: has(r[7]), tWeek: has(r[8]), tAll: has(r[9]), stretches: r[10] ? r[10].stretches || [] : null };
      $('gate').hidden = true; $('app').hidden = false;
      themeColor();
      renderAll();
      loadLive();
    }).catch(function (e) {
      if (e && e.gate) return refused();
      gate('Could not reach the hub: ' + (e && e.message ? e.message : e));
    });
  }

  function tickClock() { $('tbClock').textContent = new Date().toLocaleString('en-AU', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: TZ }).replace(/\s(am|pm)$/i, ' $1'); }
  $('secS').onclick = function () { lsSet(K.secS, lsGet(K.secS) === 'off' ? 'on' : 'off'); renderSideSessions(); };
  $('secP').onclick = function () { lsSet(K.secP, lsGet(K.secP) === 'off' ? 'on' : 'off'); if (last) renderSide(); };
  $('panelBtn').onclick = function () { beep('tab'); lsSet(K.panel, panelOn() ? 'off' : 'on'); renderPanel(); };
  $('simpleGear').onclick = function () { beep('tab'); go(active === 'settings' ? 'sessions' : 'settings'); };
  $('simpleExit').onclick = function () { setSimple(false); };
  $('awayBtn').onclick = toggleAway;
  if (phoneMq && phoneMq.addEventListener) phoneMq.addEventListener('change', function () { renderAll(); });
  window.addEventListener('hashchange', onRoute);
  var first = tabOfHash();
  active = first.tab; if (first.period) period = first.period;
  if (active && tabs.indexOf(active) < 0) { tabs.push(active); saveTabs(); }
  tickClock();
  load();
  // Live enough: everything every 2 minutes while the tab is visible; the sessions every 10 seconds
  // and at once when the tab comes back; the figures slide every 8 seconds on Sessions. While the
  // page is hidden (another tab, or a window behind VS Code) the sessions are still checked if a
  // sound could play for them, so a session that needs you pings. Chrome slows a hidden page to
  // about once a minute after 5 minutes.
  function listening() { var s = soundPrefs(); return s.on && ['waiting', 'cacheSoon', 'cacheClosed'].some(function (k) { return !s.off[k]; }); }
  setInterval(function () { if (!document.hidden) load(); }, 120000);
  setInterval(function () { if (!document.hidden || listening()) loadLive(); }, LIVE_MS);
  setInterval(tickClock, 30000);
  setInterval(function () {
    if (document.hidden || !last || active !== 'sessions' || simpleOn() || lsGet(K.slide) === 'off' || !$('palette').hidden) return;
    slideAt = (slideAt + 1) % 3; renderSlider(true);
  }, SLIDE_MS);
  document.addEventListener('visibilitychange', function () { if (!document.hidden) loadLive(); });
})();
