// "What's due": cadence occurrences + dated tasks inside a window of local dates.
// All dates are 'YYYY-MM-DD' strings in Australia/Melbourne. RRULEs are expanded on
// floating dates (rrule.js treats them as UTC midnight), so no timezone math is needed.
import rrulePkg from 'rrule';
import type { Project } from './format.js';

const { RRule } = rrulePkg;
export const TZ = 'Australia/Melbourne';

export function todayLocal(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(now); // en-CA → YYYY-MM-DD
}

export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Fixed anchor for every rule (format v1.1 requires explicit BYDAY/BYMONTHDAY, so it only
 *  matters for DAILY+INTERVAL). Never a project's `updated`: editing a file must not move a schedule. */
const ANCHOR = new Date('2026-01-01T00:00:00Z');

/** Local dates ('YYYY-MM-DD') a rule falls on, from..to inclusive. */
export function expandRule(rrule: string, from: string, to: string): string[] {
  const rule = new RRule({ ...RRule.parseString(rrule), dtstart: ANCHOR });
  return rule.between(new Date(`${from}T00:00:00Z`), new Date(`${to}T23:59:59Z`), true).map((d) => d.toISOString().slice(0, 10));
}

/** The last date the rule fell on strictly before `date`, or null. */
export function previousDate(rrule: string, date: string): string | null {
  const rule = new RRule({ ...RRule.parseString(rrule), dtstart: ANCHOR });
  const d = rule.before(new Date(`${date}T00:00:00Z`), false);
  return d ? d.toISOString().slice(0, 10) : null;
}

export interface DueItem {
  date: string;
  time?: string;
  project: string;
  projectName: string;
  kind: 'cadence' | 'task' | 'overdue';
  what: string;
  /** Cadence items only: how Tenzin hears about it, and the report it carries. */
  notify?: string[];
  report?: string;
}

export function dueBetween(projects: Project[], from: string, to: string): DueItem[] {
  const out: DueItem[] = [];
  for (const p of projects) {
    if (p.status !== 'active') continue;
    for (const c of p.cadence) {
      for (const date of expandRule(c.rrule, from, to)) {
        out.push({ date, time: c.time, project: p.id, projectName: p.name, kind: 'cadence', what: c.what, notify: c.notify, ...(c.report ? { report: c.report } : {}) });
      }
    }
    for (const t of p.next) {
      if (!t.due || t.due > to) continue;
      out.push({ date: t.due, project: p.id, projectName: p.name, kind: t.due < from ? 'overdue' : 'task', what: t.task });
    }
  }
  return out.sort((a, b) => a.date.localeCompare(b.date) || (a.time ?? '').localeCompare(b.time ?? ''));
}
