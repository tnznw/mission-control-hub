// The API against a real Postgres (PGlite, in memory), through Hono's own request handling.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { createApi } from '../src/api.ts';
import { createInvite, laptopKeyFor, type Db } from '../src/store.ts';

const NOW = 1_800_000_000;

async function setup() {
  const pg = new PGlite();
  for (const f of readdirSync(new URL('../migrations/', import.meta.url)).filter((x) => x.endsWith('.sql')).sort()) {
    await pg.exec(readFileSync(new URL(`../migrations/${f}`, import.meta.url), 'utf8'));
  }
  const db = pg as unknown as Db;
  let now = NOW;
  const app = createApi({ db: () => db, appUrl: 'https://mc.test', install: 'git clone x', now: () => now });
  const call = async (method: string, path: string, token?: string, body?: unknown) => {
    const res = await app.request(path, {
      method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
    });
    return { status: res.status, data: (await res.json().catch(() => null)) as any };
  };
  const join = async (name: string) => {
    const code = await createInvite(db, name);
    const r = await call('POST', '/api/join', undefined, { code });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    return { code, laptop: r.data.laptopKey as string, page: r.data.pageToken as string, hub: r.data.hub as string };
  };
  return { pg, db, call, join, setNow: (t: number) => (now = t) };
}

const project = (id: string, extra: Record<string, unknown> = {}) => ({
  id, name: id.toUpperCase(), status: 'active', tags: [], where: [{ local: `~/code/${id}` }],
  cadence: [], next: [{ task: 'Ship it', due: '2026-11-20' }], updated: '2026-11-18', body: '## What it is\nA thing.', path: `/Users/sam/code/${id}/PROJECT.md`, ...extra,
});

test('an invite is claimed once and gives a laptop key and a page token', async () => {
  const { call, join, db } = await setup();
  const sam = await join('Sam');
  assert.match(sam.laptop, /^mcl_/);
  assert.match(sam.page, /^mcp_/);
  assert.equal(sam.hub, 'https://mc.test/api/hub');
  assert.equal((await call('POST', '/api/join', undefined, { code: sam.code })).status, 404); // used
  assert.equal((await call('POST', '/api/join', undefined, { code: 'mci_nonsense' })).status, 404);
  const expired = await createInvite(db, 'Old', 1);
  await (db as any).query(`UPDATE invites SET expires_at = now() - interval '1 minute'`);
  assert.equal((await call('POST', '/api/join', undefined, { code: expired })).status, 404);
  assert.equal((await call('GET', '/api/hub/whoami', sam.laptop)).data.name, 'Sam');
});

test('each token opens only its own side', async () => {
  const { call, join } = await setup();
  const sam = await join('Sam');
  assert.equal((await call('GET', '/api/hub/info')).status, 200); // mc setup asks before it has a key
  assert.equal((await call('GET', '/api/hub/info')).data.features.tools, false);
  assert.equal((await call('GET', '/api/hub/whoami')).status, 401);
  assert.equal((await call('GET', '/api/hub/whoami', 'mcl_wrong')).status, 401);
  assert.equal((await call('GET', '/api/hub/whoami', sam.page)).status, 403); // a page token can't push
  assert.equal((await call('POST', '/api/hub/index', sam.page, { projects: [] })).status, 403);
  assert.equal((await call('GET', '/api/hub/projects', sam.page)).status, 200); // but the dashboard reads with it
  assert.equal((await call('GET', '/api/page', sam.laptop)).status, 401); // a laptop key isn't a page link
  assert.equal((await call('GET', '/api/page', sam.page)).status, 200);
});

test('push: projects, then the session events and hours, reports, and a page link', async () => {
  const { call, join, pg, setNow } = await setup();
  const sam = await join('Sam');

  const bad = await call('POST', '/api/hub/index', sam.laptop, { projects: [project('app'), { ...project('web'), status: 'busy' }] });
  assert.equal(bad.status, 400);
  assert.match(bad.data.error, /^project web: status/);
  assert.equal((await call('POST', '/api/hub/index', sam.laptop, { projects: [project('app'), project('app')] })).data.error, 'duplicate project id: app');

  assert.equal((await call('POST', '/api/hub/index', sam.laptop, { projects: [project('app'), project('web')] })).status, 200);
  const stored = await pg.query<{ data: any }>(`SELECT data FROM projects WHERE id = 'app'`);
  assert.equal(stored.rows[0].data.path, undefined); // the laptop's own path is not kept
  assert.equal(stored.rows[0].data.where[0].local, '~/code/app');
  // PROJECT.md v1.2 (2026-11-27): a project's progress block is kept, not dropped.
  const progress = { stage: 'build', phases: [{ Design: 'done' }, { Build: 'now' }], waiting: 'me' };
  assert.equal((await call('POST', '/api/hub/project', sam.laptop, project('web', { progress }))).status, 200);
  assert.deepEqual((await pg.query<{ data: any }>(`SELECT data FROM projects WHERE id = 'web'`)).rows[0].data.progress, progress);

  // A session in `app`: three events 10 minutes apart = 20 minutes; a repeat upload changes nothing.
  const events = [0, 600, 1200].map((o, i) => ({ id: `e${i}`, session: 's1', project: 'app', kind: i === 0 ? 'start' : 'tick', ts: NOW - 3600 + o, cwd: '~/code/app' }));
  assert.equal((await call('POST', '/api/hub/activity', sam.laptop, { events })).data.added, 3);
  assert.equal((await call('POST', '/api/hub/activity', sam.laptop, { events })).data.added, 0);
  assert.equal((await call('POST', '/api/hub/usage', sam.laptop, { rows: [{ id: 'm1', ts: NOW, project: 'app', model: 'claude-opus-5-5', input: 10 }] })).data.added, 1);

  // A session-end push of one project, then a full push without `web`.
  assert.equal((await call('POST', '/api/hub/project', sam.laptop, project('app', { next: [] }))).status, 200);
  assert.equal((await call('POST', '/api/hub/index', sam.laptop, { projects: [project('app', { next: [] })] })).status, 200);

  assert.equal((await call('POST', '/api/hub/messages', sam.laptop, { project: 'app', direction: 'to_mc', kind: 'flag', body: 'Client waiting on a quote' })).status, 201);
  assert.deepEqual((await call('GET', '/api/hub/messages?project=app&status=open&direction=to_project', sam.laptop)).data, { messages: [] });

  const page = (await call('GET', '/api/page', sam.page)).data;
  assert.equal(page.name, 'Sam');
  const app = page.projects.find((p: any) => p.id === 'app');
  assert.equal(app.hours7, 0.3); // 20 minutes
  assert.equal(app.lastWorked, NOW - 3600 + 1200);
  assert.deepEqual(app.next, []);
  assert.equal(page.projects.find((p: any) => p.id === 'web').missing, true);
  assert.equal(page.messages.length, 1);
  assert.equal((await call('POST', `/api/page/messages/${page.messages[0].id}/done`, sam.page, {})).status, 200);
  assert.equal((await call('GET', '/api/page', sam.page)).data.messages.length, 0);

  // Eight days later the 7-day figure is 0 and the 30-day one keeps it.
  setNow(NOW + 8 * 86400);
  const later = (await call('GET', '/api/page', sam.page)).data.projects.find((p: any) => p.id === 'app');
  assert.deepEqual([later.hours7, later.hours30], [0, 0.3]);

  const link = await call('POST', '/api/hub/page-link', sam.laptop, {});
  const v = /^https:\/\/mc\.test\/#v=(mcp_\S+)$/.exec(link.data.url)?.[1];
  assert.ok(v, link.data.url);
  assert.equal((await call('GET', '/api/page', v)).status, 200);
  assert.equal((await call('POST', '/api/hub/page-link', sam.laptop)).status, 200); // no body is fine

  // Signing out kills that link, and only that one.
  assert.equal((await call('POST', '/api/page/signout', v, {})).status, 200);
  assert.equal((await call('GET', '/api/page', v)).status, 401);
  assert.equal((await call('GET', '/api/page', sam.page)).status, 200);
});

test('two people never see or change each other’s things', async () => {
  const { call, join } = await setup();
  const sam = await join('Sam');
  const kim = await join('Kim');
  await call('POST', '/api/hub/index', sam.laptop, { projects: [project('app', { name: 'Sam app' })] });
  await call('POST', '/api/hub/index', kim.laptop, { projects: [project('app', { name: 'Kim app' })] }); // same id, own row
  await call('POST', '/api/hub/messages', sam.laptop, { project: 'app', kind: 'question', body: 'Sam only' });
  await call('POST', '/api/hub/activity', sam.laptop, { events: [{ id: 'x', session: 's', project: 'app', kind: 'start', ts: NOW, cwd: '' }, { id: 'y', session: 's', project: 'app', kind: 'tick', ts: NOW + 300, cwd: '' }] });

  const samPage = (await call('GET', '/api/page', sam.page)).data;
  const kimPage = (await call('GET', '/api/page', kim.page)).data;
  assert.deepEqual(samPage.projects.map((p: any) => p.name), ['Sam app']);
  assert.deepEqual(kimPage.projects.map((p: any) => p.name), ['Kim app']);
  assert.equal(kimPage.messages.length, 0);
  assert.equal(kimPage.projects[0].hours7, 0);

  // Kim can't close Sam's message or revoke Sam's laptop.
  assert.equal((await call('POST', `/api/page/messages/${samPage.messages[0].id}/done`, kim.page, {})).status, 404);
  assert.equal((await call('DELETE', `/api/page/laptops/${samPage.laptops[0].id}`, kim.page)).status, 404);
  assert.equal((await call('GET', '/api/hub/whoami', sam.laptop)).status, 200);

  // Sam revokes their own laptop key: it stops working at once; a new one works.
  assert.equal((await call('DELETE', `/api/page/laptops/${samPage.laptops[0].id}`, sam.page)).status, 200);
  assert.equal((await call('GET', '/api/hub/whoami', sam.laptop)).status, 401);
  const fresh = await call('POST', '/api/page/laptops', sam.page, { label: 'work laptop' });
  assert.equal(fresh.status, 201);
  assert.equal((await call('GET', '/api/hub/whoami', fresh.data.key)).data.name, 'Sam');
});

test('bad input is refused with a reason, never a crash', async () => {
  const { call, join } = await setup();
  const sam = await join('Sam');
  assert.equal((await call('POST', '/api/hub/index', sam.laptop, 'not json')).status, 400);
  assert.equal((await call('POST', '/api/hub/activity', sam.laptop, { events: [{ id: 'a' }] })).status, 400);
  assert.equal((await call('POST', '/api/hub/messages', sam.laptop, { project: 'app', kind: 'shout', body: 'x' })).status, 400);
  assert.equal((await call('DELETE', '/api/page/laptops/abc', sam.page)).status, 400);
  assert.equal((await call('POST', '/api/page/messages/not-a-uuid/done', sam.page, {})).status, 400);
  assert.equal((await call('POST', '/api/page/laptops', sam.page, { label: '' })).status, 400);
});

test('live sessions: newest update wins; only the person sees and answers their own; the hook sees the answer', async () => {
  const { call, join } = await setup();
  const sam = await join('Sam');
  const kim = await join('Kim');
  const state = (who: { laptop: string }, seq: number, st: string, extra: object = {}) =>
    call('POST', '/api/hub/live', who.laptop, { session: 's1', project: 'shop', cwd: '/Users/sam/shop', state: st, since: seq, seq, ...extra });
  const page = async (who: { page: string }) => (await call('GET', '/api/page/live', who.page)).data.sessions as any[];

  assert.equal((await state(sam, 100, 'working')).status, 200);
  assert.equal((await state(sam, 200, 'waiting', { text: 'Shall I deploy?' })).status, 200);
  assert.equal((await state(sam, 150, 'working')).status, 200); // older: ignored
  assert.deepEqual((await page(sam)).map((x) => [x.state, x.detail.text, x.cwd]), [['waiting', 'Shall I deploy?', '/Users/sam/shop']]);
  assert.deepEqual(await page(kim), [], 'Kim sees none of Sam\'s sessions');

  // Kim's laptop uses the same session id: it is Kim's own row, and Sam's stays as it was.
  await state(kim, 300, 'working');
  assert.deepEqual((await page(sam)).map((x) => x.state), ['waiting']);
  assert.deepEqual((await page(kim)).map((x) => x.state), ['working']);

  assert.equal((await state(sam, 400, 'permission')).status, 400, 'a permission state needs its request');
  await state(sam, 400, 'permission', { request: { id: 'r1', tool: 'Bash', summary: 'npm run deploy' } });
  const poll = async (who: { laptop: string }, r = 'r1') => (await call('GET', `/api/hub/live/s1/decision?request=${r}`, who.laptop)).data;
  assert.deepEqual(await poll(sam), { pending: true, decision: null });
  assert.deepEqual(await poll(kim), { pending: false, decision: null }, 'Kim\'s laptop cannot see Sam\'s request');

  // Kim can never answer Sam's request, not even knowing its ids; a laptop key cannot either.
  assert.equal((await call('POST', '/api/page/live/s1/decision', kim.page, { request: 'r1', decision: 'allow' })).status, 409);
  assert.equal((await call('POST', '/api/page/live/s1/decision', sam.laptop, { request: 'r1', decision: 'allow' })).status, 401);
  assert.deepEqual(await poll(sam), { pending: true, decision: null });

  assert.equal((await call('POST', '/api/page/live/s1/decision', sam.page, { request: 'r0', decision: 'allow' })).status, 409);
  assert.equal((await call('POST', '/api/page/live/s1/decision', sam.page, { request: 'r1', decision: 'maybe' })).status, 400);
  assert.equal((await call('POST', '/api/page/live/s1/decision', sam.page, { request: 'r1', decision: 'allow' })).status, 200);
  assert.equal((await call('POST', '/api/page/live/s1/decision', sam.page, { request: 'r1', decision: 'deny' })).status, 409, 'answered once');
  assert.deepEqual(await poll(sam), { pending: true, decision: 'allow' });
  assert.deepEqual((await page(sam))[0].decision, 'allow');

  // The session moves on, then ends: no longer pending, gone from the page, and not brought back late.
  await state(sam, 500, 'working');
  assert.deepEqual(await poll(sam), { pending: false, decision: null });
  await state(sam, 600, 'ended');
  await state(sam, 550, 'waiting', { text: 'late' });
  assert.deepEqual((await page(sam)).map((x) => [x.state, x.detail]), [['ended', {}]]);
  assert.deepEqual((await page(kim)).map((x) => x.state), ['working']);
});

test('live sessions: Done closes the person\'s own session, forgets its message, and using it again reopens it', async () => {
  const { call, join, setNow } = await setup();
  const sam = await join('Sam');
  const kim = await join('Kim');
  const state = (seq: number, st: string, extra: object = {}) =>
    call('POST', '/api/hub/live', sam.laptop, { session: 's1', project: 'shop', cwd: '/w', state: st, since: seq, seq, ...extra });
  const page = async () => (await call('GET', '/api/page/live', sam.page)).data.sessions as any[];

  await state(100, 'waiting', { text: 'All done. Anything else?' });
  assert.equal((await call('POST', '/api/page/live/s1/close', kim.page, {})).status, 409, 'Kim cannot close Sam\'s session');
  assert.equal((await call('POST', '/api/page/live/s1/close', sam.laptop, {})).status, 401, 'nor can a laptop key');
  setNow(1_800_000_050);
  assert.equal((await call('POST', '/api/page/live/s1/close', sam.page, {})).status, 200);
  assert.deepEqual((await page()).map((x) => [x.state, x.since, x.detail]), [['closed', 1_800_000_050, {}]]);
  assert.equal((await call('POST', '/api/page/live/s1/close', sam.page, {})).status, 409, 'already closed');

  await state(200, 'working'); // used again
  assert.deepEqual((await page()).map((x) => x.state), ['working']);
  await state(300, 'ended');
  assert.equal((await call('POST', '/api/page/live/s1/close', sam.page, {})).status, 409, 'an ended session is closed already');
});

test('whoever runs their own hub makes their laptop key on the server, with no invite', async () => {
  const { db, call } = await setup();
  const a = await laptopKeyFor(db, 'Sam', 'made on the server', false);
  assert.equal(a.made, true);
  assert.match(a.key, /^mcl_/);
  assert.equal((await call('GET', '/api/hub/whoami', a.key)).data.name, 'Sam');
  // Another laptop: the same person (case ignored), a key of its own, and the first still works.
  const b = await laptopKeyFor(db, 'sam', 'made on the server', false);
  assert.equal(b.made, false);
  assert.equal(b.person.id, a.person.id);
  assert.notEqual(b.key, a.key);
  assert.equal((await call('GET', '/api/hub/whoami', a.key)).status, 200);
  // Their page, from the link mc open asks for.
  const link = await call('POST', '/api/hub/page-link', b.key, { label: 'laptop' });
  const page = new URL(link.data.url).hash.replace(/^#v=/, '');
  assert.equal((await call('GET', '/api/page', page)).data.name, 'Sam');
  // A typo never makes a second person; --new does, and they see only their own things.
  await assert.rejects(laptopKeyFor(db, 'Sma', 'made on the server', false), /nobody here is called Sma.*Nothing changed/);
  const c = await laptopKeyFor(db, 'Alex', 'made on the server', true);
  assert.equal(c.made, true);
  assert.notEqual(c.person.id, a.person.id);
  assert.equal((await call('GET', '/api/hub/whoami', c.key)).data.name, 'Alex');
});

test("the dashboard reads in the shapes Tenzin's hub gives, each person only their own", async () => {
  const { call, join } = await setup();
  const sam = await join('Sam'), alex = await join('Alex');
  const day = '2027-01-15'; // NOW is 7 pm on it in Melbourne
  await call('POST', '/api/hub/index', sam.laptop, { projects: [project('app', { client: 'Acme', tags: ['freelance'] }), project('web')] });
  // Two sessions at once for an hour: 2 hours on projects, 1 at the desk.
  const ev = (session: string, p: string) => [0, 1, 2, 3, 4].map((i) => ({ id: `${session}-${i}`, session, project: p, kind: i === 0 ? 'start' : i === 4 ? 'end' : 'tick', ts: NOW - 3600 + i * 900, cwd: `/Users/sam/code/${p}` }));
  assert.equal((await call('POST', '/api/hub/activity', sam.laptop, { events: [...ev('s1', 'app'), ...ev('s2', 'web')] })).data.added, 10);
  await call('POST', '/api/hub/usage', sam.laptop, { rows: [{ id: 'msg_1', session: 's1', project: 'app', model: 'claude-opus-5-5', ts: NOW - 1000, input: 100_000, output: 10_000, cacheRead: 0, cacheWrite5m: 0, cacheWrite1h: 0, webSearch: 0, fast: false }] });
  await call('POST', '/api/hub/live', sam.laptop, { session: 's1', project: 'app', cwd: '/Users/sam/code/app', state: 'waiting', since: NOW - 60, seq: 1, text: 'Done.', title: 'Fix the login', cache: { at: NOW - 60, ttl: 300, tokens: 50_000, model: 'claude-opus-5-5' } });
  const get = async (path: string, who = sam) => { const r = await call('GET', `/api/hub${path}`, who.page); assert.equal(r.status, 200, `${path}: ${JSON.stringify(r.data)}`); return r.data; };

  const t = await get(`/time?by=project&detail=1&from=${day}&to=${day}`);
  assert.deepEqual([t.total.hours, t.total.desk, t.total.sessionHours, t.total.sessions], [2, 1, 2, 2]);
  assert.equal(t.total.usd, 0.6); // 100k in at $4, 10k out at $20 a million
  assert.deepEqual(t.rows.map((r: any) => [r.key, r.hours]).sort(), [['app', 1], ['web', 1]]);
  assert.deepEqual((await get(`/time?by=client&from=${day}&to=${day}`)).rows.map((r: any) => r.key).sort(), ['Acme', 'no client']);
  assert.deepEqual((await get(`/time?by=tag&from=${day}&to=${day}`)).rows.map((r: any) => r.key).sort(), ['freelance', 'untagged']);
  const d = await get('/daily?days=7');
  assert.deepEqual(d.rows.filter((r: any) => r.date === day).map((r: any) => [r.project, r.hours]).sort(), [['app', 1], ['web', 1]]);
  assert.deepEqual(d.desk, [{ date: day, hours: 1, sessionHours: 2 }]);
  assert.equal(d.usage[0].project, 'app');
  assert.equal((await get(`/stretches?date=${day}`)).stretches.length, 2);
  assert.equal((await get('/sessions?days=7')).sessions.length, 2);
  assert.deepEqual((await get('/sessions?days=90&project=app')).sessions.map((s: any) => s.session), ['s1']);
  assert.deepEqual((await get('/momentum?h=7')).projects.map((p: any) => [p.id, p.week]).sort(), [['app', 1], ['web', 1]]);
  assert.ok((await get('/flags')).flags.some((f: any) => f.kind === 'overdue' && f.project === 'app'));
  assert.ok((await get('/due?days=14')).items.some((i: any) => i.project === 'web' && i.kind === 'overdue'));
  const st = await get('/status');
  assert.equal(st.projects, 2);
  assert.equal(st.lastActivityAt, NOW);
  assert.equal(st.has.calendar, false);
  const live = (await get('/live')).sessions;
  assert.equal(live[0].title, 'Fix the login');
  assert.equal(live[0].detail.text, 'Done.');
  assert.equal(live[0].detail.cache, undefined);
  assert.equal(live[0].cache.expires, NOW + 240);
  assert.ok(live[0].cache.coldUsd > live[0].cache.warmUsd);
  assert.deepEqual((await get('/oauth/grants')).grants, []);

  // Alex sees none of it.
  assert.deepEqual((await get('/projects', alex)).projects, []);
  assert.equal((await get(`/time?by=project&detail=1&from=${day}&to=${day}`, alex)).total.hours, 0);
  assert.deepEqual((await get('/live', alex)).sessions, []);
  assert.equal((await call('POST', '/api/hub/live/s1/close', alex.page, {})).status, 409);
  // The page's writes, and nothing a laptop sends.
  assert.equal((await call('POST', '/api/hub/live/s1/close', sam.page, {})).status, 200);
  assert.equal((await call('POST', '/api/hub/live', sam.page, { session: 's9', project: 'app', cwd: '/', state: 'working', since: NOW, seq: 2 })).status, 403);
  assert.equal((await call('POST', '/api/hub/usage', sam.page, { rows: [] })).status, 403);
});

test('every request the dashboard makes when it opens answers its page link', async () => {
  const { call, join } = await setup();
  const sam = await join('Sam');
  const today = '2027-01-15', from7 = '2027-01-09';
  for (const path of ['/projects', '/momentum?h=7', '/flags', '/status', '/oauth/grants', '/daily?days=31', '/due?days=14',
    `/time?by=project&detail=1&from=${today}&to=${today}`, `/time?by=project&detail=1&from=${from7}&to=${today}`, `/time?by=project&detail=1&from=2020-01-01&to=${today}`,
    '/stretches', '/live', '/sessions?days=90&project=app']) {
    const r = await call('GET', `/api/hub${path}`, sam.page);
    assert.equal(r.status, 200, `${path}: ${JSON.stringify(r.data)}`);
  }
  // A link that no longer works is a 401, which the dashboard answers with its sign-in gate.
  assert.equal((await call('GET', '/api/hub/projects', 'mcp_' + 'x'.repeat(32))).status, 401);
});
