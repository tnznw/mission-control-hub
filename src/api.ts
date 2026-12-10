// The routes. Two kinds of caller, each with its own token:
//   - mc on a person's laptop: Bearer mcl_... on /api/hub/* (the same paths Tenzin's hub has, so mc
//     works against either), pushing projects, session events, token counts and reports;
//   - the person's page in a browser: Bearer mcp_... on /api/page*, reading their page and
//     managing their laptop keys.
// Plus /api/join, which claims an invite made on the server (src/admin.ts).
import { Hono, type Context, type Next } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { z } from 'zod';
import { Frontmatter } from './shared/format.js';
import { costOf, type UsageRow } from './shared/cost.js';
import { addDays, dueBetween, todayLocal } from './shared/due.js';
import { computeFlags, dailyHours, dayStretches, momentumReport, recentSessions, timeDetail, timeReport } from './shared/reports.js';
import * as store from './store.js';
import type { Db, Person, TokenKind } from './store.js';

/** The parts of Tenzin's own setup this hub has not got (yet), for the dashboard to leave out:
 *  reminder emails (tick), the calendar, connected apps (grants), the graph, summaries read aloud,
 *  tasks done or dropped from the page, question boxes answered from it, Claude limits, workers,
 *  away mode and time logged by hand. */
const HUB_HAS = { tick: false, calendar: false, grants: false, graph: false, summaries: false, tasks: false, answers: false, limits: false, workers: false, away: false, manual: false };

/** A waiting session's prompt cache as the dashboard shows it: when it closes, and what the next
 *  message costs at API prices while it is warm and once it has gone cold (journal's cacheView). */
function cacheView(c?: { at: number; ttl: number; tokens: number; model: string }) {
  if (!c) return undefined;
  const row = (o: Partial<UsageRow>): UsageRow => ({ id: '', session: '', project: '', model: c.model, ts: 0, input: 0, output: 0, cacheRead: 0, cacheWrite5m: 0, cacheWrite1h: 0, webSearch: 0, fast: false, ...o });
  return {
    expires: c.at + c.ttl, ttl: c.ttl, tokens: c.tokens,
    warmUsd: costOf(row({ cacheRead: c.tokens })),
    coldUsd: costOf(row(c.ttl >= 3600 ? { cacheWrite1h: c.tokens } : { cacheWrite5m: c.tokens })),
  };
}

/** A project as mc sends it: PROJECT.md's frontmatter, its body, and (dropped here) its local path. */
const ProjectIn = Frontmatter.extend({ body: z.string().max(20_000).default(''), path: z.string().max(2000).optional() });

const EventIn = z.object({
  id: z.string().min(1).max(100),
  session: z.string().min(1).max(100),
  project: z.string().min(1).max(100),
  kind: z.enum(['start', 'tick', 'end']),
  ts: z.number().int().nonnegative(),
  cwd: z.string().max(1000).default(''),
});
const UsageIn = z.looseObject({ id: z.string().min(1).max(200), ts: z.number().int().nonnegative(), project: z.string().max(100) });
const MessageIn = z.object({ project: z.string().min(1).max(100), direction: z.literal('to_mc').default('to_mc'), kind: z.enum(['flag', 'question', 'note']), body: z.string().min(1).max(4000) });
const LabelIn = z.object({ label: z.string().trim().min(1).max(80) });
/* One update from mc's hooks about an open Claude Code session (live sessions, 2026-11-24; sent only
   when the person has switched them on). `cwd` is the session's folder on their laptop, kept with
   the row so their page can open it in VS Code. */
const LiveUpdateIn = z.object({
  session: z.string().min(1).max(100),
  project: z.string().min(1).max(100),
  cwd: z.string().max(1000),
  state: z.enum(['working', 'waiting', 'permission', 'question', 'ended']),
  since: z.number().int().nonnegative(),
  seq: z.number().int().nonnegative(),
  text: z.string().max(4000).optional(),
  request: z.object({ id: z.string().min(1).max(64), tool: z.string().max(100), summary: z.string().max(2000), auto: z.boolean().optional(), why: z.string().max(500).optional() }).optional(),
  questions: z.array(z.object({ question: z.string().max(1000), options: z.array(z.string().max(300)).max(10), multiSelect: z.boolean().optional() })).max(5).optional(),
  // For the dashboard (2026-12-10): when a waiting session's prompt cache closes, the project it was
  // opened in when it now works in another's folder, and the session's own name.
  cache: z.object({ at: z.number().int().nonnegative(), ttl: z.number().int().positive().max(86_400), tokens: z.number().int().nonnegative(), model: z.string().max(100) }).optional(),
  home: z.string().max(100).optional(),
  title: z.string().max(200).optional(),
});
const DecisionIn = z.object({ request: z.string().min(1).max(64), decision: z.enum(['allow', 'deny']) });
const LIVE_SHOWN = 24 * 3600; // a session silent for a day is not shown (it likely crashed)
const LIVE_KEPT = 3 * 24 * 3600; // and is deleted after three

type Env = { Variables: { person: Person; secret: string } };

export interface ApiOptions {
  db: () => Db | null; // null: no database configured (local dev)
  appUrl: string; // https://missioncontrol.tenzin.awesomate.app
  install: string; // the shell line that gets the mc engine onto a laptop, shown on the join page
  now?: () => number; // epoch seconds
}

/** Parse each project on its own, so the answer can say which one is wrong. */
function parseProjects(list: unknown[]): { ok: true; projects: Record<string, unknown>[] } | { ok: false; error: string } {
  const out: Record<string, unknown>[] = [];
  const seen = new Set<string>();
  for (const [i, raw] of list.entries()) {
    const r = ProjectIn.safeParse(raw);
    if (!r.success) {
      const id = (raw as { id?: unknown })?.id;
      return { ok: false, error: `project ${typeof id === 'string' ? id : i}: ${r.error.issues.map((x) => `${x.path.join('.')} ${x.message}`).slice(0, 3).join('; ')}` };
    }
    if (seen.has(r.data.id)) return { ok: false, error: `duplicate project id: ${r.data.id}` };
    seen.add(r.data.id);
    const { path: _path, ...kept } = r.data; // their laptop's absolute path: not needed, not kept
    out.push(kept);
  }
  return { ok: true, projects: out };
}

export function createApi(o: ApiOptions) {
  const now = o.now ?? (() => Math.floor(Date.now() / 1000));
  const app = new Hono<Env>();

  const db = (c: Context): Db => {
    const d = o.db();
    if (!d) throw new HttpError(503, 'database not configured');
    return d;
  };
  const auth = (kind: TokenKind) => async (c: Context<Env>, next: Next) => {
    const m = /^Bearer (\S+)$/.exec(c.req.header('Authorization') ?? '');
    const person = m ? await store.personByToken(db(c), kind, m[1]) : null;
    if (!person) return c.json({ error: kind === 'laptop' ? 'unknown or revoked laptop key' : 'this page link is not valid any more' }, 401);
    c.set('person', person);
    c.set('secret', m![1]);
    await next();
  };
  const body = async <T>(c: Context, schema: z.ZodType<T>): Promise<T> => {
    const r = schema.safeParse(await c.req.json().catch(() => undefined));
    if (!r.success) throw new HttpError(400, r.error.issues.map((x) => `${x.path.join('.') || 'body'}: ${x.message}`).slice(0, 3).join('; '));
    return r.data;
  };

  app.onError((err, c) => {
    if (err instanceof HttpError) return c.json({ error: err.message }, err.status);
    console.error(err);
    return c.json({ error: 'something went wrong' }, 500);
  });
  app.use('/api/*', bodyLimit({ maxSize: 8 * 1024 * 1024, onError: (c) => c.json({ error: 'too large' }, 413) }));

  // --- For mc ---------------------------------------------------------------------------------
  // What this hub offers, so `mc setup` knows not to add MCP tools it doesn't have yet.
  app.get('/api/hub/info', (c) => c.json({ name: 'Mission Control', features: { tools: false, inbox: false, reports: true, live: true }, install: o.install }));

  // The dashboard (public/mission-control/, the same page Tenzin uses: mission-control docs/HUB-PORT.md)
  // reads these same paths, as it does on Tenzin's hub, with the person's page token: only the reads it
  // makes and its few writes. Everything else here takes a laptop key.
  const PAGE_READS = /^\/api\/hub\/(projects|momentum|flags|status|daily|due|time|stretches|sessions|live|oauth\/grants)$/;
  const PAGE_WRITES = /^\/api\/hub\/(live\/[^/]+\/(decision|close)|messages\/[0-9a-f-]{36}\/done)$/;
  app.use('/api/hub/*', async (c, next) => {
    if (c.req.path === '/api/hub/info') return next();
    if (!/^Bearer mcp_/.test(c.req.header('Authorization') ?? '')) return auth('laptop')(c, next);
    const ok = c.req.method === 'GET' ? PAGE_READS.test(c.req.path) : c.req.method === 'POST' && PAGE_WRITES.test(c.req.path);
    return ok ? auth('page')(c, next) : c.json({ error: 'a page link cannot do that' }, 403);
  });

  app.get('/api/hub/whoami', (c) => c.json({ name: c.get('person').name }));

  // Every project at once (mc push): the full list, so any project not in it is marked missing.
  app.post('/api/hub/index', async (c) => {
    const { projects } = await body(c, z.object({ projects: z.array(z.unknown()).max(500) }));
    const p = parseProjects(projects);
    if (!p.ok) return c.json({ error: p.error }, 400);
    await store.putProjects(db(c), c.get('person').id, p.projects as { id: string }[], now(), true);
    return c.json({ projects: p.projects.length, dismissed: {} });
  });

  // One project, at the end of a session in it.
  app.post('/api/hub/project', async (c) => {
    const p = parseProjects([await c.req.json().catch(() => null)]);
    if (!p.ok) return c.json({ error: p.error }, 400);
    await store.putProjects(db(c), c.get('person').id, p.projects as { id: string }[], now(), false);
    return c.json({ dismissed: [] });
  });

  app.post('/api/hub/activity', async (c) => {
    const { events } = await body(c, z.object({ events: z.array(EventIn).max(5000) }));
    return c.json({ added: await store.addEvents(db(c), c.get('person').id, events) });
  });

  app.post('/api/hub/usage', async (c) => {
    const { rows } = await body(c, z.object({ rows: z.array(UsageIn).max(2000) }));
    if (rows.some((r) => JSON.stringify(r).length > 4000)) return c.json({ error: 'a usage row is too large' }, 400);
    return c.json({ added: await store.addUsage(db(c), c.get('person').id, rows) });
  });

  // A session's inbox at its start. Nothing is sent down to projects from this hub yet.
  app.get('/api/hub/messages', (c) => c.json({ messages: [] }));

  // mc report flag|question|note: shown on the page under "Needs you".
  app.post('/api/hub/messages', async (c) => {
    const m = await body(c, MessageIn);
    return c.json({ id: await store.addMessage(db(c), c.get('person').id, m, now()) }, 201);
  });

  // Live sessions: each state from mc's hooks, and a pending permission request's answer, which
  // the session's PermissionRequest hook polls for (Claude Code shows its own prompt meanwhile;
  // whichever is answered first wins).
  app.post('/api/hub/live', async (c) => {
    const x = await body(c, LiveUpdateIn);
    if (x.state === 'permission' && !x.request) return c.json({ error: 'a permission state needs its request' }, 400);
    const detail = {
      ...(x.state === 'waiting' ? { text: x.text ?? '' } : x.state === 'permission' ? { request: x.request } : x.state === 'question' ? { questions: x.questions ?? [] } : {}),
      ...(x.cache ? { cache: x.cache } : {}), ...(x.home ? { home: x.home } : {}), ...(x.title ? { title: x.title } : {}),
    };
    await store.liveSet(db(c), c.get('person').id, { session: x.session, project: x.project, cwd: x.cwd, state: x.state, since: x.since, seq: x.seq, detail }, now());
    await store.livePrune(db(c), now() - LIVE_KEPT);
    return c.json({ ok: true });
  });

  app.get('/api/hub/live/:session/decision', async (c) =>
    c.json(await store.livePending(db(c), c.get('person').id, c.req.param('session'), c.req.query('request') ?? '')));

  // mc open: a fresh link to the person's page.
  app.post('/api/hub/page-link', async (c) => {
    const { label } = await body(c, LabelIn.partial().default({}));
    const t = await store.createToken(db(c), c.get('person').id, 'page', label ?? 'mc open');
    return c.json({ url: `${o.appUrl}/#v=${t.secret}` });
  });

  // --- The dashboard's reads, in the shapes Tenzin's hub gives (journal's server/src/hub/app.ts) --
  // The figures come from shared/reports.ts, journal's own, over this person's things.
  const rs = (c: Context<Env>) => store.reportStore(db(c), c.get('person').id);
  const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
  const days = (c: Context, dflt: number) => Math.min(90, Math.max(1, Number(c.req.query('days') ?? dflt) || dflt));

  app.get('/api/hub/projects', async (c) => c.json({ projects: await rs(c).projects() }));
  app.get('/api/hub/sessions', async (c) => c.json({ sessions: await recentSessions(rs(c), now(), days(c, 7), c.req.query('project') || undefined) }));
  app.get('/api/hub/due', async (c) => {
    const from = todayLocal(new Date(now() * 1000));
    return c.json({ from, items: dueBetween(await rs(c).projects(), from, addDays(from, days(c, 7) - 1)) });
  });
  app.get('/api/hub/time', async (c) => {
    const today = todayLocal(new Date(now() * 1000));
    const from = c.req.query('from') ?? today.slice(0, 8) + '01';
    const to = c.req.query('to') ?? today;
    const q = c.req.query('by');
    const by = q === 'project' || q === 'tag' ? q : 'client';
    if (![from, to].every((d) => ISO_DAY.test(d))) return c.json({ error: 'dates are YYYY-MM-DD' }, 400);
    if (c.req.query('detail') === '1') return c.json({ from, to, by, ...(await timeDetail(rs(c), from, to, by)) });
    return c.json({ from, to, by, rows: await timeReport(rs(c), from, to, by) });
  });
  app.get('/api/hub/stretches', async (c) => {
    const date = c.req.query('date') ?? todayLocal(new Date(now() * 1000));
    if (!ISO_DAY.test(date)) return c.json({ error: 'date is YYYY-MM-DD' }, 400);
    return c.json({ date, stretches: await dayStretches(rs(c), date) });
  });
  app.get('/api/hub/daily', async (c) => c.json(await dailyHours(rs(c), todayLocal(new Date(now() * 1000)), days(c, 28))));
  app.get('/api/hub/momentum', async (c) => {
    const h = Number(c.req.query('h') ?? 7);
    if (!(h >= 1 && h <= 60)) return c.json({ error: 'h is a half-life in days, 1 to 60' }, 400);
    return c.json({ now: now(), halfLifeDays: h, projects: await momentumReport(rs(c), now(), h) });
  });
  app.get('/api/hub/flags', async (c) => c.json({ flags: await computeFlags(rs(c), todayLocal(new Date(now() * 1000)), now()) }));
  // `has` tells the dashboard which parts of Tenzin's setup this hub has not got, so it leaves them
  // out (no warning that reminder emails or the calendar have stopped, when there are none).
  app.get('/api/hub/status', async (c) => c.json({ now: now(), ...(await store.lastHeard(db(c), c.get('person').id)), has: HUB_HAS }));
  app.get('/api/hub/live', async (c) => c.json({
    sessions: (await store.live(db(c), c.get('person').id, now() - LIVE_SHOWN)).map(({ detail: { cache, home, title, ...detail }, ...s }) => ({ ...s, home, title, detail, cache: cacheView(cache) })),
    now: now(),
  }));
  app.get('/api/hub/oauth/grants', (c) => c.json({ grants: [] }));
  // Its writes: Allow or Deny, Done, and a report dealt with.
  app.post('/api/hub/live/:session/decision', async (c) => {
    const d = await body(c, DecisionIn);
    return (await store.liveDecide(db(c), c.get('person').id, c.req.param('session'), d.request, d.decision))
      ? c.json({ ok: true })
      : c.json({ error: 'that request is no longer waiting' }, 409);
  });
  app.post('/api/hub/live/:session/close', async (c) =>
    (await store.liveClose(db(c), c.get('person').id, c.req.param('session'), now()))
      ? c.json({ ok: true })
      : c.json({ error: 'that session is not open' }, 409));
  app.post('/api/hub/messages/:id/done', async (c) =>
    (await store.closeMessage(db(c), c.get('person').id, c.req.param('id'), now())) ? c.json({ done: true }) : c.json({ error: 'not found' }, 404));

  // --- For the page ---------------------------------------------------------------------------
  app.use('/api/page', auth('page'));
  app.use('/api/page/*', auth('page'));

  app.get('/api/page', async (c) => c.json(await store.pageData(db(c), c.get('person'), now())));

  // Sign out of this browser: its page token stops working everywhere it was copied.
  app.post('/api/page/signout', async (c) => {
    await store.revokePageToken(db(c), c.get('secret'));
    return c.json({ signedOut: true });
  });

  app.post('/api/page/laptops', async (c) => {
    const { label } = await body(c, LabelIn);
    const t = await store.createToken(db(c), c.get('person').id, 'laptop', label);
    return c.json({ id: t.id, key: t.secret, hint: t.hint }, 201);
  });

  app.delete('/api/page/laptops/:id', async (c) => {
    const id = Number(c.req.param('id'));
    if (!Number.isInteger(id) || id <= 0) return c.json({ error: 'invalid id' }, 400);
    return (await store.revokeLaptop(db(c), c.get('person').id, id)) ? c.json({ revoked: true }) : c.json({ error: 'not found' }, 404);
  });

  // Live sessions: the person's own open sessions, and their answer to a permission request.
  app.get('/api/page/live', async (c) => c.json({ sessions: await store.live(db(c), c.get('person').id, now() - LIVE_SHOWN), now: now() }));

  // Done: finished with a session but left it open. Using it again brings it back.
  app.post('/api/page/live/:session/close', async (c) =>
    (await store.liveClose(db(c), c.get('person').id, c.req.param('session'), now()))
      ? c.json({ ok: true })
      : c.json({ error: 'that session is not open' }, 409));

  app.post('/api/page/live/:session/decision', async (c) => {
    const d = await body(c, DecisionIn);
    return (await store.liveDecide(db(c), c.get('person').id, c.req.param('session'), d.request, d.decision))
      ? c.json({ ok: true })
      : c.json({ error: 'that request is no longer waiting' }, 409);
  });

  app.post('/api/page/messages/:id/done', async (c) => {
    const id = c.req.param('id');
    if (!/^[0-9a-f-]{36}$/.test(id)) return c.json({ error: 'invalid id' }, 400);
    return (await store.closeMessage(db(c), c.get('person').id, id, now())) ? c.json({ done: true }) : c.json({ error: 'not found' }, 404);
  });

  // --- Joining --------------------------------------------------------------------------------
  app.post('/api/join', async (c) => {
    const { code } = await body(c, z.object({ code: z.string().min(1).max(200) }));
    const r = await store.claimInvite(db(c), code);
    if (!r) return c.json({ error: 'This invite has been used or has expired. Ask for a new one.' }, 404);
    return c.json({ name: r.person.name, laptopKey: r.laptopKey, pageToken: r.pageToken, hub: `${o.appUrl}/api/hub` }, 201);
  });

  return app;
}

export class HttpError extends Error {
  constructor(public status: 400 | 401 | 404 | 413 | 503, message: string) {
    super(message);
  }
}
