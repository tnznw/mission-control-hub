/**
 * Mission Control's figures, worked out when asked from the raw events, token counts and hand-logged
 * time (never stored): hours by project, client or tag, time at the desk, a day's timeline, hours per
 * day, Claude Code sessions, momentum and flags. Moved out of app.ts unchanged (2026-12-10) so that
 * the hub people run on their own Awesomate account (mission-control's app/, published as
 * tnznw/mission-control-hub) works out the same figures: it keeps a copy of this file and due.ts in its
 * src/shared/. This one is the one changed; copy it there after (mission-control docs/HUB-PORT.md).
 */
import { activeSeconds, hours, momentum, decay, stretches, deskTime, type ActivityEvent } from './time.js';
import { costOf, tokensOf, type UsageRow } from './cost.js';
import { dueBetween, todayLocal, addDays, TZ } from './due.js';
import type { Project } from './format.js';

/** What the figures read. Journal's HubStore fits it, and so does the hub app's store for one person. */
export interface ReportStore {
  projects(): Promise<(Project & { missing: boolean })[]>;
  events(fromTs: number, toTs: number): Promise<ActivityEvent[]>;
  usage(fromTs: number, toTs: number): Promise<UsageRow[]>;
  /** Sessions moved to another project: events() and usage() already return the moved one. */
  sessionMoves(): Promise<Map<string, string>>;
  messages(f: { status?: 'open' | 'done'; direction?: 'to_project' | 'to_mc' }): Promise<{ id: string; project: string; kind: string; body: string; createdAt: number }[]>;
  manual(from: string, to: string): Promise<{ project: string; date: string; minutes: number }[]>;
  undelivered(from: number, before: number): Promise<{ key: string; subject: string | null }[]>;
}

/** Epoch seconds of local (Melbourne) midnight starting `date`. */
export function localMidnight(date: string): number {
  const guess = Date.parse(`${date}T00:00:00Z`);
  const off = new Intl.DateTimeFormat('en-US', { timeZone: TZ, timeZoneName: 'longOffset' })
    .formatToParts(new Date(guess))
    .find((p) => p.type === 'timeZoneName')!.value; // "GMT+11:00"
  const m = /GMT([+-])(\d{2}):(\d{2})/.exec(off);
  const mins = m ? (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3])) : 0;
  return Math.floor((guess - mins * 60_000) / 1000);
}

/** Hours, and AI use in US$ at API prices (Claude Code tokens priced by cost.ts at query time). */
export interface TimeRow { key: string; hours: number; usd: number }

const cents = (usd: number) => Math.round(usd * 100) / 100;

export async function timeReport(store: ReportStore, from: string, to: string, by: 'project' | 'client' | 'tag'): Promise<TimeRow[]> {
  return (await timeDetail(store, from, to, by)).rows.map(({ key, hours, usd }) => ({ key, hours, usd }));
}

/** The dashboard's figures (/time?detail=1, 2026-11-24): each row's hours and API value, plus every
 *  token, how many Claude Code sessions, and its first and last activity (epoch s); and the whole
 *  period's total, where a session that touched two projects counts once. */
export interface TimeDetailRow extends TimeRow { tokens: number; sessions: number; first: number | null; last: number | null }
export async function timeDetail(store: ReportStore, from: string, to: string, by: 'project' | 'client' | 'tag') {
  const projects = new Map((await store.projects()).map((p) => [p.id, p]));
  const fromTs = localMidnight(from), toTs = localMidnight(addDays(to, 1));
  const events = await store.events(fromTs, toTs);
  const secs = activeSeconds(events);
  for (const t of await store.manual(from, to)) secs.set(t.project, (secs.get(t.project) ?? 0) + t.minutes * 60);
  type Acc = { usd: number; tokens: number; sessions: Set<string>; first: number; last: number };
  const blank = (): Acc => ({ usd: 0, tokens: 0, sessions: new Set(), first: Infinity, last: 0 });
  const per = new Map<string, Acc>(), used = new Set<string>(), everyone = new Set<string>();
  const seen = (pid: string, session: string, ts: number) => {
    let x = per.get(pid);
    if (!x) per.set(pid, (x = blank()));
    x.sessions.add(session); everyone.add(session);
    x.first = Math.min(x.first, ts); x.last = Math.max(x.last, ts);
    return x;
  };
  for (const e of events) seen(e.project, e.session, e.ts);
  for (const r of await store.usage(fromTs, toTs)) {
    const x = seen(r.project, r.session, r.ts);
    x.usd += costOf(r) ?? 0; x.tokens += tokensOf(r);
    used.add(r.project);
  }
  const totals = new Map<string, { s: number; a: Acc }>();
  for (const pid of new Set([...secs.keys(), ...used])) {
    const p = projects.get(pid), x = per.get(pid);
    // A project with several tags counts toward each, so tag totals can sum to more than the whole.
    const keys = by === 'project' ? [pid]
      : by === 'client' ? [p?.client ?? (pid === 'unassigned' ? 'unassigned' : 'no client')]
      : p?.tags.length ? p.tags : [pid === 'unassigned' ? 'unassigned' : 'untagged'];
    for (const key of keys) {
      const t = totals.get(key) ?? { s: 0, a: blank() };
      t.s += secs.get(pid) ?? 0;
      if (x) {
        t.a.usd += x.usd; t.a.tokens += x.tokens;
        for (const s of x.sessions) t.a.sessions.add(s);
        t.a.first = Math.min(t.a.first, x.first); t.a.last = Math.max(t.a.last, x.last);
      }
      totals.set(key, t);
    }
  }
  const rows: TimeDetailRow[] = [...totals].map(([key, t]) => ({
    key, hours: hours(t.s), usd: cents(t.a.usd), tokens: t.a.tokens, sessions: t.a.sessions.size,
    first: Number.isFinite(t.a.first) ? t.a.first : null, last: t.a.last || null,
  })).sort((a, b) => b.hours - a.hours || b.usd - a.usd);
  let s = 0, usd = 0, tokens = 0;
  for (const v of secs.values()) s += v;
  for (const pid of used) { usd += per.get(pid)!.usd; tokens += per.get(pid)!.tokens; }
  // Time at the desk: Claude Code sessions running at once count once (time logged by hand has no
  // clock times, so it is left out of both), and the same sessions added up, for the ratio.
  const d = deskTime(stretches(events), fromTs, toTs);
  return { rows, total: { hours: hours(s), usd: cents(usd), tokens, sessions: everyone.size, desk: hours(d.desk), sessionHours: hours(d.stacked) } };
}

/** When each project was worked on during one local day, by the same rule as /time (each gap capped
 *  at the idle limit): the dashboard's timeline. Back-to-back or overlapping stretches of one
 *  project (two sessions on it at once, say) are one bar. */
export async function dayStretches(store: ReportStore, date: string) {
  const list = stretches(await store.events(localMidnight(date), localMidnight(addDays(date, 1))))
    .map((s) => ({ project: s.project, start: s.start, end: s.start + s.seconds }))
    .sort((a, b) => a.project.localeCompare(b.project) || a.start - b.start);
  const out: { project: string; start: number; end: number }[] = [];
  for (const s of list) {
    const p = out[out.length - 1];
    if (p && p.project === s.project && s.start <= p.end + 60) p.end = Math.max(p.end, s.end);
    else out.push({ ...s });
  }
  return out;
}

export interface DailyUsage { date: string; project: string; usd: number; tokens: number; cacheRead: number; unpriced?: number }

/** Hours and AI use per local day per project over the last `days` days (oldest first), for the
 *  dashboard. usd is at API prices; tokens are every token, cacheRead the cheap part of them, and
 *  unpriced the tokens on a model cost.ts has no price for (never guessed). */
export async function dailyHours(store: ReportStore, today: string, days: number) {
  const from = addDays(today, -(days - 1));
  const dates = Array.from({ length: days }, (_, i) => addDays(from, i));
  const starts = dates.map(localMidnight);
  const end = localMidnight(addDays(today, 1));
  const events = await store.events(starts[0], end);
  const dayOf = (ts: number) => { let i = dates.length - 1; while (i > 0 && ts < starts[i]) i--; return i; };
  // Each stretch counts on the day it starts, by the same rule as /time, so the days add up to
  // its totals (splitting sessions at midnight instead dropped each overnight gap's capped time).
  const secs = dates.map(() => new Map<string, number>());
  for (const s of stretches(events)) {
    const i = dayOf(s.start);
    secs[i].set(s.project, (secs[i].get(s.project) ?? 0) + s.seconds);
  }
  const use = dates.map(() => new Map<string, { usd: number; tokens: number; cacheRead: number; unpriced: number }>());
  for (const r of await store.usage(starts[0], end)) {
    const i = dayOf(r.ts), x = use[i].get(r.project) ?? { usd: 0, tokens: 0, cacheRead: 0, unpriced: 0 };
    const c = costOf(r);
    if (c === null) x.unpriced += tokensOf(r); else x.usd += c;
    x.tokens += tokensOf(r);
    x.cacheRead += r.cacheRead;
    use[i].set(r.project, x);
  }
  const usage: DailyUsage[] = [];
  dates.forEach((date, i) => { for (const [project, x] of use[i]) usage.push({ date, project, usd: Math.round(x.usd * 10000) / 10000, tokens: x.tokens, cacheRead: x.cacheRead, ...(x.unpriced ? { unpriced: x.unpriced } : {}) }); });
  for (const t of await store.manual(from, today)) {
    const i = dates.indexOf(t.date);
    if (i >= 0) secs[i].set(t.project, (secs[i].get(t.project) ?? 0) + t.minutes * 60);
  }
  const rows: { date: string; project: string; hours: number }[] = [];
  dates.forEach((d, i) => { for (const [project, s] of secs[i]) if (s > 0) rows.push({ date: d, project, hours: Math.round((s / 3600) * 100) / 100 }); });
  // Each day's time at the desk and its sessions added up, cut at midnight (deskTime), so days add up.
  const all = stretches(events), h2 = (x: number) => Math.round((x / 3600) * 100) / 100;
  const desk = dates.map((date, i) => { const x = deskTime(all, starts[i], i + 1 < starts.length ? starts[i + 1] : end); return { date, hours: h2(x.desk), sessionHours: h2(x.stacked) }; })
    .filter((x) => x.sessionHours > 0);
  return { from, to: today, rows, usage, desk };
}

export interface SessionRow {
  session: string;
  project: string; // where most of it counts (after any move)
  projects: { id: string; hours: number; usd: number }[];
  cwd: string; // where it started
  start: number;
  end: number;
  hours: number;
  usd: number;
  tokens: number;
  moved: boolean;
}

/** Claude Code sessions with activity between fromTs and toTs, newest first, with their hours and
 *  API value per project. Moves are already applied by the store. */
export async function sessionsReport(store: ReportStore, fromTs: number, toTs: number): Promise<SessionRow[]> {
  const moves = await store.sessionMoves();
  type Acc = { evs: ActivityEvent[]; usd: Map<string, number>; tokens: number; cwd: string; start: number; end: number };
  const by = new Map<string, Acc>();
  const acc = (session: string, ts: number) => {
    let x = by.get(session);
    if (!x) by.set(session, (x = { evs: [], usd: new Map(), tokens: 0, cwd: '', start: ts, end: ts }));
    x.start = Math.min(x.start, ts);
    x.end = Math.max(x.end, ts);
    return x;
  };
  for (const e of (await store.events(fromTs, toTs)).sort((a, b) => a.ts - b.ts)) {
    const x = acc(e.session, e.ts);
    x.evs.push(e);
    if (!x.cwd) x.cwd = e.cwd;
  }
  for (const u of await store.usage(fromTs, toTs)) {
    const x = acc(u.session, u.ts);
    x.usd.set(u.project, (x.usd.get(u.project) ?? 0) + (costOf(u) ?? 0));
    x.tokens += tokensOf(u);
  }
  const rows: SessionRow[] = [];
  for (const [session, x] of by) {
    const secs = activeSeconds(x.evs);
    const projects = [...new Set([...secs.keys(), ...x.usd.keys()])]
      .map((id) => ({ id, hours: hours(secs.get(id) ?? 0), usd: cents(x.usd.get(id) ?? 0) }))
      .sort((a, b) => b.hours - a.hours || b.usd - a.usd);
    rows.push({
      session, project: projects[0]?.id ?? 'unassigned', projects, cwd: x.cwd, start: x.start, end: x.end,
      hours: hours([...secs.values()].reduce((a, b) => a + b, 0)), usd: cents([...x.usd.values()].reduce((a, b) => a + b, 0)),
      tokens: x.tokens, moved: moves.has(session),
    });
  }
  return rows.sort((a, b) => b.end - a.end);
}

export async function recentSessions(store: ReportStore, now: number, days: number, project?: string) {
  const rows = await sessionsReport(store, localMidnight(addDays(todayLocal(new Date(now * 1000)), -(days - 1))), now + 1);
  return project ? rows.filter((r) => r.projects.some((p) => p.id === project)) : rows;
}

export interface MomentumRow { id: string; momentum: number; week: number; lastAt: number }

/** The dashboard's ranking (mission-control docs/DASHBOARD.md): per project, hours with each one
 *  counting half as much every `halfLifeDays`, plus hours in the last 7 days and when it was last
 *  worked on. Hand-logged time counts from the middle of its day. Most momentum first. */
export async function momentumReport(store: ReportStore, now: number, halfLifeDays: number): Promise<MomentumRow[]> {
  const today = todayLocal(new Date(now * 1000));
  // Past 10 half-lives an hour weighs under 0.1%, so older time can't change the order.
  const from = addDays(today, -Math.min(365, Math.ceil(halfLifeDays * 10)));
  const weekFrom = addDays(today, -6), weekStart = localMidnight(weekFrom);
  const events = await store.events(localMidnight(from), now + 1);
  const mom = momentum(events, now, halfLifeDays);
  const week = activeSeconds(events.filter((e) => e.ts >= weekStart));
  const last = new Map<string, number>();
  const seen = (p: string, ts: number) => { if (ts > (last.get(p) ?? 0)) last.set(p, ts); };
  for (const e of events) seen(e.project, e.ts);
  for (const t of await store.manual(from, today)) {
    const mid = Math.min(now, localMidnight(t.date) + 12 * 3600);
    mom.set(t.project, (mom.get(t.project) ?? 0) + (t.minutes / 60) * decay(now - mid, halfLifeDays));
    if (t.date >= weekFrom) week.set(t.project, (week.get(t.project) ?? 0) + t.minutes * 60);
    seen(t.project, mid);
  }
  return [...mom]
    .map(([id, m]) => ({ id, momentum: Math.round(m * 100) / 100, week: hours(week.get(id) ?? 0), lastAt: last.get(id) ?? 0 }))
    .sort((a, b) => b.momentum - a.momentum || a.id.localeCompare(b.id));
}

export interface Flag { level: 'high' | 'normal'; kind: string; project?: string; text: string; messageId?: string }

const STALE_DAYS = 30, QUIET_DAYS = 21, UNPICKED_DAYS = 7;

/** Everything that needs Tenzin's attention, most urgent first. */
export async function computeFlags(store: ReportStore, today: string, now: number): Promise<Flag[]> {
  const projects = await store.projects();
  const active = projects.filter((p) => p.status === 'active' && !p.missing);
  const flags: Flag[] = [];
  for (const i of dueBetween(projects, today, today)) {
    if (i.kind === 'overdue') flags.push({ level: 'high', kind: 'overdue', project: i.project, text: `Overdue since ${i.date}: ${i.what}` });
    else if (i.kind === 'task') flags.push({ level: 'high', kind: 'due-today', project: i.project, text: `Due today: ${i.what}` });
  }
  for (const m of await store.messages({ direction: 'to_mc', status: 'open' })) {
    flags.push({ level: m.kind === 'flag' ? 'high' : 'normal', kind: `report:${m.kind}`, project: m.project, text: m.body, messageId: m.id });
  }
  for (const m of await store.messages({ direction: 'to_project', status: 'open' })) {
    if (now - m.createdAt > UNPICKED_DAYS * 86400) flags.push({ level: 'normal', kind: 'unanswered', project: m.project, text: `Sent ${Math.floor((now - m.createdAt) / 86400)} days ago, still open: ${m.body}`, messageId: m.id });
  }
  for (const p of active) {
    if (p.updated < addDays(today, -STALE_DAYS)) flags.push({ level: 'normal', kind: 'stale-summary', project: p.id, text: `PROJECT.md not updated since ${p.updated}` });
  }
  for (const p of projects.filter((x) => x.missing)) flags.push({ level: 'normal', kind: 'missing', project: p.id, text: 'Not found on the last push (moved or deleted?)' });
  // Quiet projects: only once tracking has run long enough for silence to mean something.
  const windowStart = localMidnight(addDays(today, -QUIET_DAYS));
  const earlier = await store.events(0, windowStart);
  if (earlier.length) {
    const recent = new Set([...(await store.events(windowStart, now + 1)).map((e) => e.project), ...(await store.manual(addDays(today, -QUIET_DAYS), today)).map((t) => t.project)]);
    for (const p of active) if (!recent.has(p.id)) flags.push({ level: 'normal', kind: 'quiet', project: p.id, text: `Active, but no time logged in ${QUIET_DAYS} days. Pause it?` });
  }
  const stuck = await store.undelivered(now - 24 * 3600, now - 15 * 60);
  if (stuck.length) flags.push({ level: 'high', kind: 'undelivered', text: `${stuck.length} check-in email${stuck.length > 1 ? 's' : ''} not delivered (${stuck.map((s) => s.subject ?? s.key).join('; ')}). Check the n8n Tick workflow and its Gmail login; it retries every 10 min for 24 h.` });
  const unassigned = (await timeReport(store, addDays(today, -6), today, 'project')).find((r) => r.key === 'unassigned');
  if (unassigned && unassigned.hours >= 0.5) flags.push({ level: 'normal', kind: 'unassigned', text: `${unassigned.hours} h this week in folders with no PROJECT.md (mc time shows where)` });
  return flags.sort((a, b) => (a.level === b.level ? 0 : a.level === 'high' ? -1 : 1));
}
