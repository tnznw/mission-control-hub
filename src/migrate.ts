/**
 * SQL migration runner for missioncontrol (Postgres).
 *
 * Reads `migrations/*.sql` in lexicographic order (001_*, 002_*, …), skips
 * any filenames already recorded in the `_migrations` tracking table, and
 * applies the rest. Each file runs inside a transaction — Postgres DDL is
 * transactional, so a failed migration rolls back completely and the next
 * run retries it cleanly. Idempotent — rerun is a no-op.
 *
 * Runs BEFORE pm2 restart in `.github/workflows/deploy.yml` so the schema
 * is ready by the time the server starts serving requests.
 */

import 'dotenv/config';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import pg from 'pg';

function buildClient(): pg.Client | null {
  if (process.env.DATABASE_URL) {
    return new pg.Client({ connectionString: process.env.DATABASE_URL });
  }
  if (process.env.DB_USER && process.env.DB_NAME) {
    return new pg.Client({
      host: process.env.DB_HOST ?? '127.0.0.1',
      port: Number(process.env.DB_PORT ?? 5432),
      user: process.env.DB_USER,
      password: process.env.DB_PASS,
      database: process.env.DB_NAME,
    });
  }
  return null;
}

async function main(): Promise<void> {
  const client = buildClient();
  if (!client) {
    console.error('[migrate] DATABASE_URL (or DB_USER + DB_NAME) must be set in env.');
    process.exit(1);
  }
  await client.connect();

  await client.query(`
    CREATE TABLE IF NOT EXISTS _migrations (
      filename TEXT PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `);

  const { rows: appliedRows } = await client.query<{ filename: string }>(
    'SELECT filename FROM _migrations',
  );
  const applied = new Set(appliedRows.map((r) => r.filename));

  const migrationsDir = path.resolve(process.cwd(), 'migrations');
  const allFiles = await readdir(migrationsDir).catch(() => [] as string[]);
  const sqlFiles = allFiles.filter((f) => f.endsWith('.sql')).sort();
  const pending = sqlFiles.filter((f) => !applied.has(f));

  if (pending.length === 0) {
    console.log(`[migrate] up-to-date (${sqlFiles.length} migration${sqlFiles.length === 1 ? '' : 's'} applied)`);
    await client.end();
    return;
  }

  for (const file of pending) {
    const sql = await readFile(path.join(migrationsDir, file), 'utf8');
    console.log(`[migrate] applying ${file}…`);
    try {
      await client.query('BEGIN');
      await client.query(sql);
      await client.query('INSERT INTO _migrations (filename) VALUES ($1)', [file]);
      await client.query('COMMIT');
      console.log(`[migrate] ✓ ${file}`);
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      console.error(`[migrate] ✗ ${file} — ${(err as Error).message} (rolled back)`);
      await client.end();
      process.exit(1);
    }
  }

  console.log(`[migrate] done (${pending.length} applied, ${sqlFiles.length} total)`);
  await client.end();
}

main().catch((err) => {
  console.error('[migrate] fatal:', err);
  process.exit(1);
});
