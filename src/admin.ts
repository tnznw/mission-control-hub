/**
 * Admin, run on the server over SSH, so the app itself has no admin password or admin page:
 *   node dist/admin.js key "Sam" [--new]          a laptop key for Sam, alone on stdout, to pipe into
 *                                                 mc connect: the hub's own owner needs no invite
 *   node dist/admin.js invite "Sam" [--days 14]   a one-time join link, to have someone else on this hub
 *   node dist/admin.js people                     everyone, with projects, last push and laptops
 * From the app's folder (~/apps/missioncontrol-<env>); it reads that env's .env.
 */
import 'dotenv/config';
import pg from 'pg';
import { createInvite, laptopKeyFor } from './store.js';

async function main(): Promise<number> {
  const [cmd, ...args] = process.argv.slice(2);
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is not set: run this in the app folder on the server');
  const db = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
  try {
    // The key alone goes to stdout, for `| mc connect <address>`, which saves it without showing it.
    if (cmd === 'key') {
      const allowNew = args.includes('--new');
      const name = args.filter((a) => a !== '--new').join(' ').trim();
      if (!name || name.length > 80) throw new Error('usage: node dist/admin.js key "Your name" [--new]');
      const r = await laptopKeyFor(db, name, 'made on the server', allowNew);
      console.log(r.key);
      console.error(`${r.made ? `${r.person.name} is new on this hub. ` : ''}A laptop key for ${r.person.name}, shown this once: pipe it into mc connect.`);
      return 0;
    }
    if (cmd === 'invite') {
      const i = args.indexOf('--days');
      const days = i >= 0 ? Number(args.splice(i, 2)[1]) : 14;
      const name = args.join(' ').trim();
      if (!name || !Number.isInteger(days) || days < 1 || days > 60) throw new Error('usage: node dist/admin.js invite "Name" [--days 1-60]');
      const code = await createInvite(db, name, days);
      const url = (process.env.APP_URL ?? '').replace(/\/+$/, '');
      console.log(`${url}/join#${code}`);
      console.error(`One-time invite for ${name}, valid ${days} days.`);
      return 0;
    }
    if (cmd === 'people') {
      const { rows } = await db.query(
        `SELECT p.name, p.created_at::date AS joined,
                (SELECT count(*) FROM projects x WHERE x.person_id = p.id AND NOT x.missing) AS projects,
                (SELECT to_timestamp(max(indexed_at))::date FROM projects x WHERE x.person_id = p.id) AS last_push,
                (SELECT count(*) FROM tokens t WHERE t.person_id = p.id AND t.kind = 'laptop' AND t.revoked_at IS NULL) AS laptops
           FROM people p ORDER BY p.created_at`,
      );
      for (const r of rows) console.log(`${String(r.name).padEnd(24)} joined ${r.joined?.toISOString?.().slice(0, 10) ?? r.joined}  ${r.projects} projects  last push ${r.last_push ? (r.last_push.toISOString?.().slice(0, 10) ?? r.last_push) : 'never'}  ${r.laptops} laptop(s)`);
      if (!rows.length) console.log('Nobody yet.');
      return 0;
    }
    console.error('usage: node dist/admin.js key "Name" [--new] | invite "Name" [--days 14] | people');
    return 1;
  } finally {
    await db.end();
  }
}

main().then((code) => process.exit(code), (e) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
