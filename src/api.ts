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
import * as store from './store.js';
import type { Db, Person, TokenKind } from './store.js';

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
  request: z.object({ id: z.string().min(1).max(64), tool: z.string().max(100), summary: z.string().max(2000) }).optional(),
  questions: z.array(z.object({ question: z.string().max(1000), options: z.array(z.string().max(300)).max(10) })).max(5).optional(),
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

  app.use('/api/hub/*', async (c, next) => (c.req.path === '/api/hub/info' ? next() : auth('laptop')(c, next)));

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
    const detail = x.state === 'waiting' ? { text: x.text ?? '' }
      : x.state === 'permission' ? { request: x.request }
      : x.state === 'question' ? { questions: x.questions ?? [] }
      : {};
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
