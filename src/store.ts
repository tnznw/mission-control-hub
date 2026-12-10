// Every query takes the person it is for, and every one filters on it: no function here can read or
// write across people. Postgres placeholders are $1, $2, ...; values are never put into SQL text.
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { stretches, type ActivityEvent } from './shared/time.js';
import type { ReportStore } from './shared/reports.js';

/** pg's Pool and PGlite both fit this. */
export interface Db {
  query(sql: string, params?: unknown[]): Promise<{ rows: any[] }>;
}

export type TokenKind = 'laptop' | 'page';
const PREFIX = { laptop: 'mcl_', page: 'mcp_', invite: 'mci_' } as const;

export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

/** A new secret: shown once, only its hash is kept. */
export function newSecret(kind: keyof typeof PREFIX) {
  const secret = PREFIX[kind] + randomBytes(24).toString('base64url');
  return { secret, hash: sha256(secret), hint: secret.slice(-4) };
}

export interface Person { id: string; name: string }

/** The person a live token of this kind belongs to, marking it used; null for anything else. */
export async function personByToken(db: Db, kind: TokenKind, secret: string): Promise<Person | null> {
  if (!secret.startsWith(PREFIX[kind])) return null;
  const { rows } = await db.query(
    `UPDATE tokens t SET last_used_at = now() FROM people p
      WHERE t.hash = $1 AND t.kind = $2 AND t.revoked_at IS NULL AND p.id = t.person_id
      RETURNING p.id, p.name`,
    [sha256(secret), kind],
  );
  return rows[0] ? { id: rows[0].id, name: rows[0].name } : null;
}

/** Make an invite for `name`; returns the code (goes in the join link, never stored). */
export async function createInvite(db: Db, name: string, days = 14): Promise<string> {
  const { secret, hash } = newSecret('invite');
  await db.query(`INSERT INTO invites (code_hash, name, expires_at) VALUES ($1, $2, now() + make_interval(days => $3))`, [hash, name, days]);
  return secret;
}

/** Claim an invite once: the person, their first laptop key and their first page token, in one
 *  statement, so a half-claimed invite can't happen. Null if the code is unknown, used or expired. */
export async function claimInvite(db: Db, code: string): Promise<{ person: Person; laptopKey: string; pageToken: string } | null> {
  if (!code.startsWith(PREFIX.invite)) return null;
  const id = randomUUID();
  const laptop = newSecret('laptop');
  const page = newSecret('page');
  const { rows } = await db.query(
    `WITH inv AS (
        UPDATE invites SET used_at = now(), person_id = $2
         WHERE code_hash = $1 AND used_at IS NULL AND expires_at > now()
         RETURNING name),
      p AS (INSERT INTO people (id, name) SELECT $2, name FROM inv RETURNING id, name),
      t AS (INSERT INTO tokens (person_id, kind, hash, label, hint)
            SELECT p.id, x.kind, x.hash, x.label, x.hint FROM p,
              (VALUES ('laptop', $3, 'first laptop', $4), ('page', $5, 'joined', $6)) AS x(kind, hash, label, hint)
            RETURNING 1)
     SELECT p.id, p.name, (SELECT count(*) FROM t) AS tokens FROM p`,
    [sha256(code), id, laptop.hash, laptop.hint, page.hash, page.hint],
  );
  if (!rows[0]) return null;
  return { person: { id: rows[0].id, name: rows[0].name }, laptopKey: laptop.secret, pageToken: page.secret };
}

export async function createToken(db: Db, person: string, kind: TokenKind, label: string): Promise<{ id: number; secret: string; hint: string }> {
  const t = newSecret(kind);
  const { rows } = await db.query(`INSERT INTO tokens (person_id, kind, hash, label, hint) VALUES ($1, $2, $3, $4, $5) RETURNING id`, [person, kind, t.hash, label, t.hint]);
  return { id: Number(rows[0].id), secret: t.secret, hint: t.hint };
}

/** A new laptop key for the person called `name` (case ignored), made on the server over SSH
 *  (admin.ts `key`): how whoever runs their own hub connects a laptop, with no invite. Like
 *  createInvite, it is for the server's own admin, so it looks across people. The person is made when
 *  the hub has nobody yet; on a hub with people, a new name needs `allowNew`, so a typo never makes a
 *  second person. The key is returned once; only its hash is kept. */
export async function laptopKeyFor(db: Db, name: string, label: string, allowNew: boolean): Promise<{ key: string; person: Person; made: boolean }> {
  const { rows } = await db.query(`SELECT id, name FROM people ORDER BY created_at`);
  const same = rows.filter((r) => String(r.name).toLowerCase() === name.toLowerCase());
  if (same.length > 1) throw new Error(`${same.length} people here are called ${name}; give each a key from their own page`);
  let person: Person;
  let made = false;
  if (same.length) person = { id: same[0].id, name: same[0].name };
  else {
    if (rows.length && !allowNew) throw new Error(`nobody here is called ${name} (here: ${rows.map((r) => r.name).join(', ')}). Nothing changed. Add --new to make them.`);
    person = { id: randomUUID(), name };
    await db.query(`INSERT INTO people (id, name) VALUES ($1, $2)`, [person.id, person.name]);
    made = true;
  }
  const t = await createToken(db, person.id, 'laptop', label);
  return { key: t.secret, person, made };
}

export async function laptops(db: Db, person: string) {
  const { rows } = await db.query(
    `SELECT id, label, hint, extract(epoch FROM created_at)::bigint AS created, extract(epoch FROM last_used_at)::bigint AS used
       FROM tokens WHERE person_id = $1 AND kind = 'laptop' AND revoked_at IS NULL ORDER BY id`,
    [person],
  );
  return rows.map((r) => ({ id: Number(r.id), label: r.label as string, hint: r.hint as string, created: Number(r.created), used: r.used === null ? null : Number(r.used) }));
}

/** Revoke one of this person's laptop keys. False if it isn't theirs or is already revoked. */
export async function revokeLaptop(db: Db, person: string, id: number): Promise<boolean> {
  const { rows } = await db.query(`UPDATE tokens SET revoked_at = now() WHERE id = $1 AND person_id = $2 AND kind = 'laptop' AND revoked_at IS NULL RETURNING id`, [id, person]);
  return rows.length > 0;
}

/** Sign a browser out: its page token stops working. */
export async function revokePageToken(db: Db, secret: string): Promise<void> {
  await db.query(`UPDATE tokens SET revoked_at = now() WHERE hash = $1 AND kind = 'page' AND revoked_at IS NULL`, [sha256(secret)]);
}

/** Upsert projects as sent. With `all`, the push is the whole list: projects not in it are marked missing. */
export async function putProjects(db: Db, person: string, projects: { id: string }[], now: number, all: boolean): Promise<void> {
  if (projects.length) {
    await db.query(
      `INSERT INTO projects (person_id, id, data, indexed_at, missing)
       SELECT $1, x->>'id', x, $3, false FROM jsonb_array_elements($2::jsonb) x
       ON CONFLICT (person_id, id) DO UPDATE SET data = EXCLUDED.data, indexed_at = EXCLUDED.indexed_at, missing = false`,
      [person, JSON.stringify(projects), now],
    );
  }
  if (all) {
    await db.query(`UPDATE projects SET missing = true WHERE person_id = $1 AND id NOT IN (SELECT jsonb_array_elements_text($2::jsonb))`, [person, JSON.stringify(projects.map((p) => p.id))]);
  }
}

export async function addEvents(db: Db, person: string, events: ActivityEvent[]): Promise<number> {
  if (!events.length) return 0;
  const { rows } = await db.query(
    `INSERT INTO events (person_id, id, session, project, kind, ts, cwd)
     SELECT $1, e->>'id', e->>'session', e->>'project', e->>'kind', (e->>'ts')::bigint, coalesce(e->>'cwd', '')
       FROM jsonb_array_elements($2::jsonb) e
     ON CONFLICT (person_id, id) DO NOTHING RETURNING 1`,
    [person, JSON.stringify(events)],
  );
  return rows.length;
}

export async function addUsage(db: Db, person: string, rows: { id: string; ts: number }[]): Promise<number> {
  if (!rows.length) return 0;
  const r = await db.query(
    `INSERT INTO usage_rows (person_id, id, ts, row)
     SELECT $1, u->>'id', (u->>'ts')::bigint, u FROM jsonb_array_elements($2::jsonb) u
     ON CONFLICT (person_id, id) DO NOTHING RETURNING 1`,
    [person, JSON.stringify(rows)],
  );
  return r.rows.length;
}

export async function addMessage(db: Db, person: string, m: { project: string; kind: string; body: string }, now: number): Promise<string> {
  const id = randomUUID();
  await db.query(`INSERT INTO messages (id, person_id, project, kind, body, created_at) VALUES ($1, $2, $3, $4, $5, $6)`, [id, person, m.project, m.kind, m.body, now]);
  return id;
}

export async function closeMessage(db: Db, person: string, id: string, now: number): Promise<boolean> {
  const { rows } = await db.query(`UPDATE messages SET done_at = $3 WHERE id = $1 AND person_id = $2 AND done_at IS NULL RETURNING id`, [id, person, now]);
  return rows.length > 0;
}

const DAY = 86400;

/** Everything the person's page shows. Hours are worked out here from raw events. */
export async function pageData(db: Db, person: Person, now: number) {
  const [projects, recent, last, open, keys] = await Promise.all([
    db.query(`SELECT id, data, missing, indexed_at FROM projects WHERE person_id = $1`, [person.id]),
    db.query(`SELECT id, session, project, kind, ts, cwd FROM events WHERE person_id = $1 AND ts >= $2 ORDER BY ts`, [person.id, now - 31 * DAY]),
    db.query(`SELECT project, max(ts) AS last FROM events WHERE person_id = $1 GROUP BY project`, [person.id]),
    db.query(`SELECT id, project, kind, body, created_at FROM messages WHERE person_id = $1 AND done_at IS NULL ORDER BY created_at DESC LIMIT 100`, [person.id]),
    laptops(db, person.id),
  ]);
  const events: ActivityEvent[] = recent.rows.map((r) => ({ ...r, ts: Number(r.ts) }));
  const sum = new Map<string, { h7: number; h30: number }>();
  for (const s of stretches(events)) {
    const t = sum.get(s.project) ?? { h7: 0, h30: 0 };
    if (s.start >= now - 7 * DAY) t.h7 += s.seconds;
    if (s.start >= now - 30 * DAY) t.h30 += s.seconds;
    sum.set(s.project, t);
  }
  const hrs = (sec = 0) => Math.round((sec / 3600) * 10) / 10;
  const lastOf = new Map<string, number>(last.rows.map((r) => [r.project as string, Number(r.last)]));
  return {
    name: person.name,
    now,
    lastPush: projects.rows.reduce((m, r) => Math.max(m, Number(r.indexed_at)), 0) || null,
    projects: projects.rows.map((r) => ({
      ...r.data,
      missing: r.missing as boolean,
      hours7: hrs(sum.get(r.id)?.h7),
      hours30: hrs(sum.get(r.id)?.h30),
      lastWorked: lastOf.get(r.id) ?? null,
    })),
    unassigned: { hours7: hrs(sum.get('unassigned')?.h7), hours30: hrs(sum.get('unassigned')?.h30) },
    messages: open.rows.map((r) => ({ id: r.id as string, project: r.project as string, kind: r.kind as string, body: r.body as string, created: Number(r.created_at) })),
    laptops: keys,
  };
}

// --- Live sessions (2026-11-24) -------------------------------------------------------------------
// What each of a person's open Claude Code sessions is doing (migrations/002_live.sql). The page
// shows the ones waiting for them, and may answer a permission request, which that session's
// PermissionRequest hook polls for.

export type LiveState = 'working' | 'waiting' | 'permission' | 'question' | 'ended' | 'closed'; // closed: Done on their page
export interface LiveDetail {
  text?: string;
  request?: { id: string; tool: string; summary: string; auto?: boolean; why?: string };
  questions?: { question: string; options: string[]; multiSelect?: boolean }[];
  cache?: { at: number; ttl: number; tokens: number; model: string }; // a waiting session's prompt cache
  home?: string; // the project it was opened in, when it works in another's folder now
  title?: string; // the session's own name
}
export interface LiveIn { session: string; project: string; cwd: string; state: LiveState; since: number; seq: number; detail: LiveDetail }

/** A newer update (by seq) replaces the stored one and clears any decision; an older one is ignored. */
export async function liveSet(db: Db, person: string, x: LiveIn, now: number): Promise<void> {
  const detail = x.state === 'ended' ? null : JSON.stringify(x.detail);
  const request = x.state === 'permission' ? x.detail.request?.id ?? null : null;
  await db.query(
    `INSERT INTO live (person_id, session_id, project, cwd, state, detail, request_id, decision, since, seq, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, NULL, $8, $9, $10)
     ON CONFLICT (person_id, session_id) DO UPDATE SET
       project = EXCLUDED.project, cwd = EXCLUDED.cwd, state = EXCLUDED.state, detail = EXCLUDED.detail,
       request_id = EXCLUDED.request_id, decision = NULL, since = EXCLUDED.since, seq = EXCLUDED.seq,
       updated_at = EXCLUDED.updated_at
     WHERE live.seq < EXCLUDED.seq`,
    [person, x.session, x.project, x.cwd, x.state, detail, request, x.since, x.seq, now],
  );
}

export interface LiveSession { session: string; project: string; cwd: string; state: LiveState; detail: LiveDetail; since: number; decision: 'allow' | 'deny' | null }

/** This person's sessions heard from since `since`, longest-standing first; ended and closed ones
 *  included, which their page lists as closed. */
export async function live(db: Db, person: string, since: number): Promise<LiveSession[]> {
  const { rows } = await db.query(
    `SELECT session_id, project, cwd, state, detail, since, decision FROM live
      WHERE person_id = $1 AND updated_at >= $2 ORDER BY since`,
    [person, since],
  );
  return rows.map((r) => ({
    session: r.session_id, project: r.project, cwd: r.cwd, state: r.state,
    detail: (typeof r.detail === 'string' ? JSON.parse(r.detail) : r.detail) ?? {},
    since: Number(r.since), decision: r.decision ?? null,
  }));
}

/** The hook's poll: is this request still the session's pending one, and has it been answered? */
export async function livePending(db: Db, person: string, session: string, request: string): Promise<{ pending: boolean; decision: 'allow' | 'deny' | null }> {
  const { rows } = await db.query(
    `SELECT decision FROM live WHERE person_id = $1 AND session_id = $2 AND state = 'permission' AND request_id = $3`,
    [person, session, request],
  );
  return rows.length ? { pending: true, decision: rows[0].decision ?? null } : { pending: false, decision: null };
}

/** The person's answer to their own pending request; false when it is not pending (or not theirs). */
export async function liveDecide(db: Db, person: string, session: string, request: string, decision: 'allow' | 'deny'): Promise<boolean> {
  const { rows } = await db.query(
    `UPDATE live SET decision = $4
      WHERE person_id = $1 AND session_id = $2 AND state = 'permission' AND request_id = $3 AND decision IS NULL
      RETURNING session_id`,
    [person, session, request, decision],
  );
  return rows.length > 0;
}

/** Done on their page: the person has finished with this session but left it open. Off their list of
 *  sessions waiting, its detail forgotten; seq stays, so the laptop's next update opens it again.
 *  False when it is not open (or not theirs). */
export async function liveClose(db: Db, person: string, session: string, now: number): Promise<boolean> {
  const { rows } = await db.query(
    `UPDATE live SET state = 'closed', detail = NULL, request_id = NULL, decision = NULL, since = $3, updated_at = $3
      WHERE person_id = $1 AND session_id = $2 AND state NOT IN ('ended', 'closed')
      RETURNING session_id`,
    [person, session, now],
  );
  return rows.length > 0;
}

/** Everyone's sessions not heard from since `before` (they crashed, or the laptop went away). */
export async function livePrune(db: Db, before: number): Promise<void> {
  await db.query(`DELETE FROM live WHERE updated_at < $1`, [before]);
}

// --- The dashboard's figures (2026-12-10, mission-control docs/HUB-PORT.md) ------------------------
// Tenzin's dashboard works out its figures with journal's reports.ts (a copy in shared/), which reads
// through a ReportStore. This is that store for one person, over this app's tables. What the app has
// no table for yet comes back empty: time logged by hand, sessions moved to another project, messages
// sent to a project, and reminder emails not delivered.

/** The figures' view of one person's things. Every query filters on the person. */
export function reportStore(db: Db, person: string): ReportStore {
  return {
    async projects() {
      const { rows } = await db.query(`SELECT data, missing FROM projects WHERE person_id = $1 ORDER BY id`, [person]);
      return rows.map((r) => ({ ...(typeof r.data === 'string' ? JSON.parse(r.data) : r.data), missing: r.missing as boolean }));
    },
    async events(fromTs, toTs) {
      const { rows } = await db.query(
        `SELECT id, session, project, kind, ts, cwd FROM events WHERE person_id = $1 AND ts >= $2 AND ts < $3 ORDER BY ts`,
        [person, fromTs, toTs],
      );
      return rows.map((r) => ({ id: r.id, session: r.session, project: r.project, kind: r.kind, ts: Number(r.ts), cwd: r.cwd }));
    },
    async usage(fromTs, toTs) {
      const { rows } = await db.query(`SELECT row FROM usage_rows WHERE person_id = $1 AND ts >= $2 AND ts < $3 ORDER BY ts`, [person, fromTs, toTs]);
      return rows.map((r) => (typeof r.row === 'string' ? JSON.parse(r.row) : r.row));
    },
    async sessionMoves() { return new Map(); },
    async messages(f) {
      if (f.direction === 'to_project') return [];
      const { rows } = await db.query(
        `SELECT id, project, kind, body, created_at FROM messages
          WHERE person_id = $1 AND ($2::text = 'any' OR (done_at IS NULL) = ($2::text = 'open'))
          ORDER BY created_at DESC LIMIT 200`,
        [person, f.status ?? 'any'],
      );
      return rows.map((r) => ({ id: r.id, project: r.project, kind: r.kind, body: r.body, createdAt: Number(r.created_at) }));
    },
    async manual() { return []; },
    async undelivered() { return []; },
  };
}

/** When this person's laptop was last heard from, for the dashboard's status line. */
export async function lastHeard(db: Db, person: string) {
  const { rows } = await db.query(
    `SELECT (SELECT max(ts) FROM events WHERE person_id = $1) AS activity, (SELECT max(indexed_at) FROM projects WHERE person_id = $1) AS indexed,
            (SELECT max(ts) FROM usage_rows WHERE person_id = $1) AS usage, (SELECT count(*) FROM projects WHERE person_id = $1) AS projects`,
    [person],
  );
  const n = (v: unknown) => (v === null || v === undefined ? null : Number(v));
  return { lastActivityAt: n(rows[0].activity), lastIndexAt: n(rows[0].indexed), lastUsageAt: n(rows[0].usage), projects: Number(rows[0].projects) };
}
