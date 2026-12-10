/**
 * Mission Control for anyone: server entry point. Managed by pm2 as missioncontrol-{env}, behind
 * https://missioncontrol.tenzin.awesomate.app (prod). Design: mission-control/docs/SHELL.md.
 *
 * /api/health  lenient, always 200, DB state in the body.
 * /api/ready   strict: 200 only when the DB is up and migrations ran (the deploy waits on it).
 * /api/hub/*   for mc on people's laptops (laptop keys).   /api/page*  for their page (page tokens).
 * /, /join     the page: public/ (index.html, app.js, style.css), served from memory, never cached.
 * /mission-control/  the dashboard, the same page Tenzin uses (public/mission-control/, copied from journal by
 *               mission-control's scripts/sync-hub-page.sh; docs/HUB-PORT.md), with headers of its own.
 */
import 'dotenv/config';
import { createHash } from 'node:crypto';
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

// The page and dashboard files, read once (dist/public after a build, ../public when run from src with tsx).
const here = import.meta.dirname;
const publicDir = existsSync(join(here, 'public')) ? join(here, 'public') : join(here, '..', 'public');
const dashDir = join(publicDir, 'mission-control');
const dashHtml = existsSync(join(dashDir, 'index.html')) ? readFileSync(join(dashDir, 'index.html'), 'utf8') : null;
// The dashboard's one inline script (it sets the theme before the page draws) is allowed by its hash,
// and its few inline style attributes by 'unsafe-inline' for styles; nothing else differs.
const inlineScripts = dashHtml ? [...dashHtml.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => `'sha256-${createHash('sha256').update(m[1]).digest('base64')}'`) : [];
const csp = (dash: boolean) => ({
  defaultSrc: ["'self'"],
  scriptSrc: dash ? ["'self'", ...inlineScripts] : ["'self'"],
  styleSrc: dash ? ["'self'", "'unsafe-inline'"] : ["'self'"],
  imgSrc: ["'self'", 'data:'],
  fontSrc: ["'self'"],
  mediaSrc: ["'self'", 'blob:'],
  connectSrc: ["'self'"],
  frameAncestors: ["'none'"],
  baseUri: ["'none'"],
  formAction: ["'none'"],
});
const pageHeaders = secureHeaders({ contentSecurityPolicy: csp(false), referrerPolicy: 'no-referrer' });
const dashHeaders = secureHeaders({ contentSecurityPolicy: csp(true), referrerPolicy: 'no-referrer' });
app.use('*', (c, next) => (c.req.path.startsWith('/mission-control/') ? dashHeaders(c, next) : pageHeaders(c, next)));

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

// The page.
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
// The dashboard. Its scripts and styles change with each copy, so never cached; journal's sign-in helper
// (/session.js) has nothing to do here, and the page's own link (mc open) signs it in instead.
if (dashHtml) {
  app.get('/mission-control', (c) => c.redirect('/mission-control/', 301));
  app.get('/mission-control/', (c) => c.body(dashHtml, 200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' }));
  const dashFiles: Record<string, string> = { 'missioncontrol.js': 'text/javascript; charset=utf-8', 'missioncontrol.css': 'text/css; charset=utf-8', 'codicon.ttf': 'font/ttf', 'favicon.ico': 'image/x-icon', 'favicon.svg': 'image/svg+xml', 'apple-touch-icon.png': 'image/png' };
  for (const [file, type] of Object.entries(dashFiles)) {
    const bytes = new Uint8Array(readFileSync(join(dashDir, file)));
    app.get(`/mission-control/${file}`, (c) => c.body(bytes, 200, { 'Content-Type': type, 'Cache-Control': 'no-cache' }));
  }
}
app.get('/session.js', (c) => c.body('', 200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-cache' }));
app.get('/robots.txt', (c) => c.text('User-agent: *\nDisallow: /\n'));
// Never let Cloudflare keep a 404: it would go on serving it after the file exists.
app.notFound((c) => c.json({ error: 'not found' }, 404, { 'Cache-Control': 'no-store' }));

serve({ fetch: app.fetch, port }, (info) => {
  console.log(`missioncontrol listening on :${info.port} (${process.env.AWESOMATE_ENV ?? 'local'})`);
});
