/**
 * Mission Control for anyone: server entry point. Managed by pm2 as missioncontrol-{env}, behind
 * https://missioncontrol.tenzin.awesomate.app (prod). Design: mission-control/docs/SHELL.md.
 *
 * /api/health  lenient, always 200, DB state in the body.
 * /api/ready   strict: 200 only when the DB is up and migrations ran (the deploy waits on it).
 * /api/hub/*   for mc on people's laptops (laptop keys).   /api/page*  for their page (page tokens).
 * /, /join     the page: public/ (index.html, app.js, style.css), served from memory, never cached.
 */
import 'dotenv/config';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { serve } from '@hono/node-server';
import { Hono } from 'hono';
import { secureHeaders } from 'hono/secure-headers';
import pg from 'pg';
import { createApi } from './api.js';

const port = Number(process.env.PORT ?? 3000);

/** Lazy pool: only when the env has a connection string, so `npm run dev` runs without a DB. */
let pool: pg.Pool | null = null;
function getPool(): pg.Pool | null {
  if (pool) return pool;
  const url = process.env.DATABASE_URL;
  if (url) pool = new pg.Pool({ connectionString: url, max: 10 });
  else if (process.env.DB_USER && process.env.DB_NAME) {
    pool = new pg.Pool({
      host: process.env.DB_HOST ?? '127.0.0.1',
      port: Number(process.env.DB_PORT ?? 5432),
      user: process.env.DB_USER,
      password: process.env.DB_PASS,
      database: process.env.DB_NAME,
      max: 10,
    });
  } else return null;
  return pool;
}

const appUrl = (process.env.APP_URL ?? `http://localhost:${port}`).replace(/\/+$/, '');
// How someone gets the mc engine: the public repository, published from mission-control
// (scripts/export-engine.sh). MC_INSTALL overrides it.
const install = process.env.MC_INSTALL ?? 'git clone https://github.com/tnznw/mission-control-engine ~/mission-control-engine\ncd ~/mission-control-engine && npm install';

const app = new Hono();

app.use('*', secureHeaders({
  contentSecurityPolicy: {
    defaultSrc: ["'self'"],
    scriptSrc: ["'self'"],
    styleSrc: ["'self'"],
    imgSrc: ["'self'", 'data:'],
    connectSrc: ["'self'"],
    frameAncestors: ["'none'"],
    baseUri: ["'none'"],
    formAction: ["'none'"],
  },
  referrerPolicy: 'no-referrer',
}));

app.get('/api/health', async (c) => {
  const env = process.env.AWESOMATE_ENV ?? process.env.NODE_ENV ?? 'development';
  const p = getPool();
  if (!p) return c.json({ status: 'ok', db: 'offline', reason: 'DATABASE_URL not set (local dev mode)', env });
  try {
    await p.query('SELECT 1');
    return c.json({ status: 'ok', db: 'online', env });
  } catch (err) {
    return c.json({ status: 'ok', db: 'offline', reason: (err as Error).message, env });
  }
});

app.get('/api/ready', async (c) => {
  const p = getPool();
  if (!p) return c.json({ status: 'not_ready', reason: 'DATABASE_URL not set' }, 503);
  try {
    await p.query('SELECT 1');
  } catch (err) {
    return c.json({ status: 'not_ready', reason: 'DB connection failed: ' + (err as Error).message }, 503);
  }
  try {
    await p.query('SELECT 1 FROM _migrations LIMIT 1');
    await p.query('SELECT 1 FROM people LIMIT 1');
    return c.json({ status: 'ready', db: 'online', migrations: 'applied' });
  } catch (err) {
    return c.json({ status: 'not_ready', reason: 'migrations never ran: ' + (err as Error).message }, 503);
  }
});

app.route('/', createApi({ db: getPool, appUrl, install }));

// The page. dist/public after a build, ../public when run from src with tsx.
const here = import.meta.dirname;
const publicDir = existsSync(join(here, 'public')) ? join(here, 'public') : join(here, '..', 'public');
const files: Record<string, [string, string]> = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/join': ['index.html', 'text/html; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/style.css': ['style.css', 'text/css; charset=utf-8'],
};
for (const [route, [file, type]] of Object.entries(files)) {
  const body = readFileSync(join(publicDir, file), 'utf8');
  app.get(route, (c) => c.body(body, 200, { 'Content-Type': type, 'Cache-Control': 'no-cache' }));
}
// Icons: bytes, kept for an hour. Cloudflare sits in front and keeps them too, so index.html links
// them with ?v=N: bump it whenever an icon changes, and the new one shows at once.
const icons: Record<string, [string, string]> = {
  '/favicon.ico': ['favicon.ico', 'image/x-icon'],
  '/favicon.svg': ['favicon.svg', 'image/svg+xml'],
  '/apple-touch-icon.png': ['apple-touch-icon.png', 'image/png'],
};
for (const [route, [file, type]] of Object.entries(icons)) {
  const bytes = new Uint8Array(readFileSync(join(publicDir, file)));
  app.get(route, (c) => c.body(bytes, 200, { 'Content-Type': type, 'Cache-Control': 'public, max-age=3600' }));
}
app.get('/robots.txt', (c) => c.text('User-agent: *\nDisallow: /\n'));
// Never let Cloudflare keep a 404: it would go on serving it after the file exists.
app.notFound((c) => c.json({ error: 'not found' }, 404, { 'Cache-Control': 'no-store' }));

serve({ fetch: app.fetch, port }, (info) => {
  console.log(`missioncontrol listening on :${info.port} (${process.env.AWESOMATE_ENV ?? 'local'})`);
});
