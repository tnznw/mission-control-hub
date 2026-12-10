// Mission Control: one person's page. Everything shown comes from /api/page with this browser's page
// token (kept in localStorage). Every value from the server goes in as text, never as HTML.
const main = document.getElementById('main');
const who = document.getElementById('who');
const STORE = 'mc_page';
// The dashboard (/mission-control/, the same page Tenzin uses: mission-control docs/HUB-PORT.md) signs in
// with this same page token, which it reads where journal's sign-in keeps its own (2026-12-10).
const DASH = 'auth_access_token';

/** el('div', {class: 'x', onclick: fn}, 'text', child, ...): elements with text children only. */
function el(tag, attrs, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) e.append(kid instanceof Node ? kid : String(kid));
  return e;
}
const show = (...nodes) => main.replaceChildren(...nodes.flat().filter((n) => n != null && n !== false));
const token = {
  get() { try { return localStorage.getItem(STORE); } catch { return null; } },
  set(v) { try { localStorage.setItem(STORE, v); localStorage.setItem(DASH, v); } catch { /* private window: works until the tab closes */ } memory = v; },
  clear() { try { localStorage.removeItem(STORE); localStorage.removeItem(DASH); localStorage.removeItem('auth_refresh_token'); } catch { /* nothing kept */ } memory = null; },
};
let memory = null;

async function api(path, opts = {}) {
  const t = memory || token.get();
  const res = await fetch(path, {
    ...opts,
    headers: { 'Content-Type': 'application/json', ...(t ? { Authorization: 'Bearer ' + t } : {}) },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || 'Something went wrong (' + res.status + ')'), { status: res.status });
  return data;
}

function ago(ts, now) {
  if (!ts) return 'never';
  const s = Math.max(0, now - ts);
  if (s < 90) return 'just now';
  if (s < 5400) return Math.round(s / 60) + ' min ago';
  if (s < 129600) return Math.round(s / 3600) + ' h ago';
  return Math.round(s / 86400) + ' days ago';
}
const today = () => new Date().toLocaleDateString('en-CA'); // YYYY-MM-DD, this browser's own day

async function copy(text, button) {
  try {
    await navigator.clipboard.writeText(text);
    button.textContent = 'Copied';
  } catch {
    button.textContent = 'Select and copy it';
  }
}

function secretBox(value) {
  const b = el('button', { class: 'small', type: 'button', onclick: () => copy(value, b) }, 'Copy');
  return el('div', { class: 'secret' }, el('code', {}, value), b);
}

// --- Joining ----------------------------------------------------------------------------------
function joinView(code) {
  const status = el('p', { class: 'error', role: 'alert' });
  const go = el('button', { class: 'main', type: 'button' }, 'Create my Mission Control');
  go.addEventListener('click', async () => {
    go.disabled = true;
    status.textContent = '';
    try {
      const r = await api('/api/join', { method: 'POST', body: JSON.stringify({ code }) });
      token.set(r.pageToken);
      history.replaceState(null, '', '/');
      joined(r);
    } catch (e) {
      status.textContent = e.message;
      go.disabled = false;
    }
  });
  show(
    el('h1', {}, "You're invited to Mission Control"),
    el('p', {}, 'One page over every project you work on with Claude Code: what each one is, what is next, and where your hours go.'),
    el('p', { class: 'muted' }, 'Your Claude Code sessions send each project’s short summary and their session times here, using a key that stays on your laptop. Only you can see your page.'),
    el('p', {}, go),
    status,
  );
}

async function joined(r) {
  let install = '';
  try { install = (await api('/api/hub/info')).install || ''; } catch { /* the step still reads */ }
  const name = r.name.replace(/"/g, '');
  show(
    el('h1', {}, 'Welcome, ' + r.name + '.'),
    el('h2', {}, '1. Your laptop key'),
    secretBox(r.laptopKey),
    el('p', { class: 'muted' }, 'Shown once. It belongs on your laptop only: don’t paste it into a chat. You can make another one from your page any time.'),
    el('h2', {}, '2. Set up your laptop'),
    el('ol', { class: 'steps' },
      el('li', {}, 'Get Mission Control’s command, mc:', el('pre', {}, install || '(ask the person who invited you)')),
      el('li', {}, 'Make your Mission Control folder:', el('pre', {}, '~/mission-control-engine/bin/mc init ~/mission-control --owner "' + name + '"')),
      el('li', {}, 'Copy your key (above), then connect. This reads the key from your clipboard:', el('pre', {}, '~/mission-control/bin/mc connect ' + r.hub + ' --paste')),
      el('li', {}, 'Open Claude Code in that folder and say “set me up”. It finds the projects you work on, writes a short summary of each, and sends them here.', el('pre', {}, 'cd ~/mission-control && claude')),
    ),
    el('h2', {}, '3. Your page'),
    el('p', {}, 'This browser now opens your page. On another device, run ', el('code', {}, 'mc open'), ' on your laptop.'),
    el('p', {}, el('button', { class: 'main', type: 'button', onclick: () => load() }, 'Open my page')),
  );
}

// --- The page ---------------------------------------------------------------------------------
function projectCard(p, now) {
  const local = (p.where || []).map((w) => w.local).find(Boolean);
  const day = today();
  const next = (p.next || []).slice(0, 6);
  return el('article', { class: 'card' },
    el('div', { class: 'card-head' }, el('strong', {}, p.name), el('span', { class: 'pill ' + p.status }, p.status)),
    el('div', { class: 'card-body' },
      el('div', { class: 'meta' }, [p.client || 'personal', ...(p.tags || [])].join(' · ')),
      local ? el('div', { class: 'folder mono' }, local) : null,
      el('div', { class: 'figs' },
        el('div', {}, el('div', { class: 'label' }, '7 days'), el('div', { class: 'fig' }, p.hours7 + ' h')),
        el('div', {}, el('div', { class: 'label' }, '30 days'), el('div', { class: 'fig' }, p.hours30 + ' h')),
        el('div', {}, el('div', { class: 'label' }, 'Last worked'), el('div', { class: 'meta' }, ago(p.lastWorked, now))),
      ),
      next.length
        ? el('div', {}, el('div', { class: 'label' }, 'Next'),
            el('ul', { class: 'tasks' }, next.map((t) => el('li', {}, el('span', {}, t.task),
              t.due ? el('span', { class: 'due' + (t.due < day ? ' late' : '') }, t.due) : null))))
        : null,
    ),
  );
}

function needsYou(messages, refresh) {
  if (!messages.length) return null;
  return [
    el('h2', {}, 'Needs you'),
    el('div', { class: 'needs' }, messages.map((m) => {
      const done = el('button', { class: 'small', type: 'button' }, 'Done');
      done.addEventListener('click', async () => {
        done.disabled = true;
        try { await api('/api/page/messages/' + m.id + '/done', { method: 'POST', body: '{}' }); refresh(); } catch (e) { done.disabled = false; alert(e.message); }
      });
      return el('div', { class: 'need' }, el('span', { class: 'pill ' + m.kind }, m.kind),
        el('div', { class: 'text' }, el('div', { class: 'meta' }, m.project), m.body), done);
    })),
  ];
}

function laptopsSection(list, now, refresh) {
  const out = el('div');
  const add = el('button', { class: 'small', type: 'button' }, 'Add a laptop');
  add.addEventListener('click', async () => {
    const label = (prompt('A name for this laptop (for example "work MacBook")') || '').trim();
    if (!label) return;
    try {
      const r = await api('/api/page/laptops', { method: 'POST', body: JSON.stringify({ label }) });
      out.replaceChildren(el('p', {}, 'Key for ' + label + ' (shown once):'), secretBox(r.key),
        el('p', { class: 'muted' }, 'On that laptop, after mc init: mc connect ' + location.origin + '/api/hub --paste'),
        el('button', { class: 'small', type: 'button', onclick: refresh }, 'Done'));
    } catch (e) { alert(e.message); }
  });
  const rows = list.map((k) => {
    const revoke = el('button', { class: 'small', type: 'button' }, 'Revoke');
    revoke.addEventListener('click', async () => {
      if (!confirm('Revoke the key for "' + k.label + '"? That laptop stops sending until it gets a new key.')) return;
      try { await api('/api/page/laptops/' + k.id, { method: 'DELETE' }); refresh(); } catch (e) { alert(e.message); }
    });
    return el('tr', {}, el('td', {}, k.label), el('td', { class: 'mono' }, '…' + k.hint), el('td', {}, ago(k.used, now)), el('td', {}, revoke));
  });
  out.append(
    list.length
      ? el('div', { class: 'scroll' }, el('table', {}, el('thead', {}, el('tr', {}, el('th', {}, 'Laptop'), el('th', {}, 'Key'), el('th', {}, 'Last sent'), el('th', {}))), el('tbody', {}, rows)))
      : el('p', { class: 'muted' }, 'No laptop keys. Add one to start sending.'),
    el('p', {}, add),
  );
  return out;
}

// --- Live sessions (2026-11-24) ----------------------------------------------------------------
// The person's open Claude Code sessions, from /api/page/live, kept current by mc's hooks once they
// switch it on (mc config live on, then mc setup). The ones waiting for them come first, as cards:
// Claude's last message, a permission request (Allow and Deny answer it from here; Claude Code
// shows its own prompt as well, and whichever is answered first wins), or a question box. Open in
// VS Code brings the project's window forward; the session is one of its Claude tabs. There is no
// reply box on purpose: Claude Code takes a reply sent through a hook as a background event, never
// as the person's own answer. Done takes off a session they have finished with but left open (it
// comes back if they use it again); closing its tab in Claude Code ends it. Either way it is listed
// under Closed for 12 hours. Checked every 10 seconds while the page is in view.
const LIVE_MS = 10000;
const CLOSED_SHOWN = 12 * 3600;
const NEEDS = { permission: 0, question: 1, waiting: 2 };
const BASE_TITLE = document.title;
let liveBox = null, liveNames = {}, liveSig = '', liveLabels = [];
const liveDecided = {};

function since(ts, now) {
  const m = Math.max(0, Math.round((now - ts) / 60));
  return m < 1 ? 'just now' : m < 60 ? m + ' min' : Math.floor(m / 60) + ' h ' + (m % 60) + ' min';
}
const folderUrl = (folder) => 'vscode://file' + folder.split('/').map(encodeURIComponent).join('/') + '?windowId=_blank';

async function refreshLive() {
  if (!liveBox || !liveBox.isConnected) return;
  let r;
  try { r = await api('/api/page/live'); } catch { return; } // the full refresh shows any sign-in problem
  renderLive(r.sessions || [], r.now || Math.floor(Date.now() / 1000));
}

function renderLive(list, now) {
  const needs = list.filter((x) => Object.prototype.hasOwnProperty.call(NEEDS, x.state))
    .sort((a, b) => NEEDS[a.state] - NEEDS[b.state] || a.since - b.since);
  const working = list.filter((x) => x.state === 'working').sort((a, b) => a.since - b.since);
  const closed = list.filter((x) => (x.state === 'closed' || x.state === 'ended') && x.since >= now - CLOSED_SHOWN)
    .sort((a, b) => b.since - a.since);
  document.title = (needs.length ? '(' + needs.length + ') ' : '') + BASE_TITLE;
  const sig = JSON.stringify([list, liveDecided]);
  if (sig === liveSig) { // nothing new: only the times move, so a message being read keeps its place
    for (const x of liveLabels) x.el.textContent = x.label + ' · ' + since(x.since, now);
    return;
  }
  liveSig = sig; liveLabels = [];
  if (!needs.length && !working.length && !closed.length) return liveBox.replaceChildren();
  liveBox.replaceChildren(
    el('h2', {}, needs.length ? needs.length + (needs.length === 1 ? ' session waiting for you' : ' sessions waiting for you') : 'Sessions'),
    needs.length ? el('div', { class: 'grid' }, needs.map((x) => liveCard(x, now))) : null,
    working.length ? el('p', { class: 'muted live-working' }, 'Working: ' + working.map((x) => (liveNames[x.project] || x.project) + ' · ' + since(x.since, now)).join(', ')) : null,
    closed.length ? el('p', { class: 'muted live-working live-closed' }, 'Closed: ' + closed.slice(0, 10).map((x) => {
      const when = since(x.since, now);
      return (liveNames[x.project] || x.project) + ' · ' + (when === 'just now' ? when : when + ' ago') + (x.state === 'ended' ? ' in Claude Code' : '');
    }).join(', ') + (closed.length > 10 ? ' and ' + (closed.length - 10) + ' more' : '')) : null,
  );
  // Claude's question is usually the end of its message: show the end, faded at the top while
  // there is more above.
  for (const t of liveBox.querySelectorAll('.live-text.end')) {
    const fade = () => t.classList.toggle('more', t.scrollTop > 2);
    t.scrollTop = t.scrollHeight;
    fade();
    t.addEventListener('scroll', fade);
  }
}

function liveCard(x, now) {
  const d = x.detail || {};
  const label = x.state === 'permission' ? 'Needs permission' : x.state === 'question' ? 'Asking you' : 'Waiting for you';
  const state = el('span', { class: 'meta' + (x.state === 'permission' ? ' hot' : '') }, label + ' · ' + since(x.since, now));
  liveLabels.push({ el: state, label, since: x.since });
  const acts = el('div', { class: 'live-acts' });
  if (x.state === 'permission' && d.request) {
    const done = liveDecided[x.session + ' ' + d.request.id] || x.decision;
    if (done) acts.append(el('span', { class: 'meta' }, (done === 'allow' ? 'Allowed' : 'Denied') + '. The session carries on in a moment.'));
    else acts.append(decide(x, 'allow', 'Allow', acts), decide(x, 'deny', 'Deny', acts));
  }
  acts.append(closeButton(x, acts));
  if (x.cwd) acts.append(el('a', { class: 'button-link', href: folderUrl(x.cwd), title: 'Bring ' + x.cwd + ' forward in VS Code. The session is one of its Claude tabs.' }, 'Open in VS Code'));
  return el('article', { class: 'card live ' + x.state },
    el('div', { class: 'card-head' }, el('strong', {}, liveNames[x.project] || x.project), state),
    el('div', { class: 'card-body' },
      x.state === 'waiting' ? el('div', { class: 'live-text end' }, d.text || 'Claude finished without a message.') : null,
      x.state === 'permission' && d.request ? [el('div', { class: 'meta' }, 'Claude wants to use ' + d.request.tool + ':'), el('div', { class: 'live-cmd mono' }, d.request.summary || d.request.tool)] : null,
      x.state === 'question' ? (d.questions || []).flatMap((q) => [
        el('div', { class: 'live-text' }, q.question),
        q.options && q.options.length ? el('ul', { class: 'tasks' }, q.options.map((o) => el('li', {}, o))) : null,
      ]) : null,
      acts,
    ),
  );
}

// Done: finished with this session but left it open. Using it again brings it back.
function closeButton(x, acts) {
  return el('button', { class: 'small', type: 'button', title: 'Finished with it: take it off this list. Using it again brings it back.', onclick: async () => {
    for (const b of acts.querySelectorAll('button')) b.disabled = true;
    try { await api('/api/page/live/' + encodeURIComponent(x.session) + '/close', { method: 'POST', body: '{}' }); } catch { /* ended or closed meanwhile */ }
    liveSig = '';
    refreshLive();
  } }, 'Done');
}

function decide(x, decision, text, acts) {
  return el('button', { class: 'small' + (decision === 'allow' ? ' main' : ''), type: 'button', onclick: async () => {
    for (const b of acts.querySelectorAll('button')) b.disabled = true;
    try {
      await api('/api/page/live/' + encodeURIComponent(x.session) + '/decision', { method: 'POST', body: JSON.stringify({ request: x.detail.request.id, decision }) });
      liveDecided[x.session + ' ' + x.detail.request.id] = decision;
    } catch {
      acts.prepend(el('span', { class: 'meta' }, 'Already answered in Claude Code.'));
    }
    liveSig = '';
    refreshLive();
  } }, text);
}

setInterval(() => { if (!document.hidden) refreshLive(); }, LIVE_MS);
document.addEventListener('visibilitychange', () => { if (!document.hidden) refreshLive(); });

async function load() {
  let d;
  try {
    d = await api('/api/page');
  } catch (e) {
    if (e.status === 401) { token.clear(); return privateView('That page link no longer works. Run mc open on your laptop for a fresh one.'); }
    return show(el('p', { class: 'error' }, e.message), el('button', { type: 'button', onclick: () => load() }, 'Try again'));
  }
  who.textContent = d.name;
  liveNames = Object.fromEntries(d.projects.map((p) => [p.id, p.name]));
  liveBox = el('section', { class: 'live-box', 'aria-live': 'polite' });
  liveSig = '';
  const live = d.projects.filter((p) => !p.missing && (p.status === 'active' || p.status === 'paused'))
    .sort((a, b) => (b.lastWorked || 0) - (a.lastWorked || 0) || a.name.localeCompare(b.name));
  const closed = d.projects.filter((p) => !p.missing && !live.includes(p));
  const missing = d.projects.filter((p) => p.missing);
  const sum = (k) => Math.round(d.projects.reduce((s, p) => s + (p[k] || 0), 0) * 10) / 10;
  show(
    el('h1', {}, d.name + '’s projects'),
    el('p', {}, el('a', { href: '/mission-control/', class: 'dash-link' }, 'Open Mission Control →')),
    el('p', { class: 'muted' }, d.lastPush ? 'Last sent ' + ago(d.lastPush, d.now) + '.' : 'Nothing sent yet.'),
    liveBox,
    needsYou(d.messages, load),
    el('div', { class: 'stats' },
      el('div', { class: 'stat' }, el('div', { class: 'label' }, 'Active projects'), el('div', { class: 'fig' }, String(d.projects.filter((p) => !p.missing && p.status === 'active').length))),
      el('div', { class: 'stat' }, el('div', { class: 'label' }, 'Hours, 7 days'), el('div', { class: 'fig' }, String(sum('hours7')))),
      el('div', { class: 'stat' }, el('div', { class: 'label' }, 'Hours, 30 days'), el('div', { class: 'fig' }, String(sum('hours30')))),
    ),
    el('h2', {}, 'Projects'),
    live.length
      ? el('div', { class: 'grid' }, live.map((p) => projectCard(p, d.now)))
      : el('p', { class: 'muted' }, 'No projects yet. On your laptop, open Claude Code in your Mission Control folder and say “set me up”, or run mc push.'),
    d.unassigned.hours7 > 0 ? el('p', { class: 'muted' }, d.unassigned.hours7 + ' h this week was in folders with no project summary.') : null,
    closed.length ? el('details', {}, el('summary', {}, 'Done and archived (' + closed.length + ')'), el('div', { class: 'grid' }, closed.map((p) => projectCard(p, d.now)))) : null,
    missing.length ? el('details', {}, el('summary', {}, 'Not in the last push (' + missing.length + ')'), el('div', { class: 'grid' }, missing.map((p) => projectCard(p, d.now)))) : null,
    el('h2', {}, 'Laptops'),
    laptopsSection(d.laptops, d.now, load),
    el('div', { class: 'foot' },
      el('button', { class: 'small', type: 'button', onclick: () => load() }, 'Refresh'),
      el('button', { class: 'small', type: 'button', onclick: async () => {
        // Signing out ends this link everywhere it was copied, and there is no password to sign back
        // in with: say so first (someone signed out and could not get back, 2026-11-24).
        if (!confirm('Sign out? This page link will stop working everywhere. To get back in, run mc open on your laptop (once it is connected), or ask whoever invited you for a new link.')) return;
        try { await api('/api/page/signout', { method: 'POST', body: '{}' }); } catch { /* signed out here either way */ }
        token.clear(); who.textContent = ''; privateView('Signed out of this browser. This page link no longer works.');
      } }, 'Sign out of this browser'),
    ),
  );
  refreshLive();
}

function privateView(note) {
  show(
    el('h1', {}, 'Mission Control'),
    note ? el('p', {}, note) : null,
    el('p', { class: 'muted' }, 'This is a private page. Open the link to your page, or run mc open on your laptop. New here? You need an invite.'),
  );
}

// --- Start ------------------------------------------------------------------------------------
const hash = new URLSearchParams(location.hash.slice(1));
if (location.pathname === '/join') {
  const code = location.hash.slice(1);
  if (code) joinView(code); else privateView('This invite link is incomplete.');
} else {
  const v = hash.get('v');
  // A fresh page link (mc open) opens the dashboard; this page stays for laptop keys and signing out.
  if (v) { token.set(v); location.replace('/mission-control/'); }
  else if (memory || token.get()) { token.set(memory || token.get()); load(); } else privateView();
}
