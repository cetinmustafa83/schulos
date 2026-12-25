// Finds a reachable SQLite DB, else creates one via `prisma db push`.
// Usage: node scripts/find-db.mjs [--write]   (--write persists DATABASE_URL to .env)
import { existsSync, readFileSync, writeFileSync, openSync, readSync, closeSync, accessSync, constants } from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const root = path.resolve(import.meta.dirname, '..');
const schemaDir = path.join(root, 'prisma'); // Prisma resolves file: URLs relative to schema.prisma

const envFile = path.join(root, '.env');
const fromDotenv = existsSync(envFile)
  ? readFileSync(envFile, 'utf8').match(/^DATABASE_URL=["']?([^"'\n]+)/m)?.[1]
  : undefined;

const urlToPath = (u) => path.resolve(schemaDir, u.replace(/^file:/, ''));

const candidates = [
  process.env.DATABASE_URL,
  fromDotenv,
  'file:./db/schulos.db',
  'file:./db/custom.db',
  'file:./dev.db',
  'file:../db/schulos.db',
  'file:../data/db/schulos.db',
  'file:/data/db/schulos.db',
]
  .filter((u) => u?.startsWith('file:'))
  .map(urlToPath);

const isSqlite = (p) => {
  try {
    accessSync(p, constants.R_OK | constants.W_OK);
    const fd = openSync(p, 'r');
    const b = Buffer.alloc(15);
    readSync(fd, b, 0, 15, 0);
    closeSync(fd);
    return b.toString() === 'SQLite format 3';
  } catch {
    return false;
  }
};

let dbPath = [...new Set(candidates)].find((p) => existsSync(p) && isSqlite(p));

if (dbPath) {
  console.log(`DB found: ${dbPath}`);
} else {
  dbPath = path.join(schemaDir, 'db', 'schulos.db');
  console.warn(`No reachable DB. Creating: ${dbPath}`);
  const r = spawnSync('npx', ['prisma', 'db', 'push', '--skip-generate'], {
    cwd: root,
    stdio: 'inherit',
    env: { ...process.env, DATABASE_URL: `file:${dbPath}` },
  });
  if (r.status !== 0 || !isSqlite(dbPath)) {
    console.error('DB creation failed');
    process.exit(1);
  }
}

const url = `file:${dbPath}`;
console.log(`DATABASE_URL=${url}`);

// Stale schema => Prisma P2022 => "Database error" on /api/auth. Sync is non-destructive (no --accept-data-loss; fails instead).
if (!process.argv.includes('--no-sync')) {
  const s = spawnSync('npx', ['prisma', 'db', 'push', '--skip-generate'], { cwd: root, stdio: 'inherit', env: { ...process.env, DATABASE_URL: url } });
  if (s.status !== 0) { console.error('Schema sync failed'); process.exit(1); }
}

if (process.argv.includes('--write')) {
  const cur = existsSync(envFile) ? readFileSync(envFile, 'utf8') : '';
  const next = /^DATABASE_URL=/m.test(cur)
    ? cur.replace(/^DATABASE_URL=.*$/m, `DATABASE_URL=${url}`)
    : `${cur}${cur && !cur.endsWith('\n') ? '\n' : ''}DATABASE_URL=${url}\n`;
  writeFileSync(envFile, next);
  console.log('.env updated');
}
