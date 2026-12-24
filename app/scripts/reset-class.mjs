#!/usr/bin/env node
/**
 * Reset the class database for a new term.
 *
 * Safety:
 *  - refuses to run unless the path looks like a local/class database
 *  - refuses to delete a database that still has real events unless --force
 *  - always writes a timestamped backup next to the database before reset
 *
 * Usage:
 *   npm run reset-class           # backup + fresh GMBA 2026 demo workspace
 *   npm run reset-class -- --force # same, even if the database has real events
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DB_PATH = process.env.ASSEMBLY_DB || path.join(HERE, '..', '.data', 'assembly.db');
const force = process.argv.includes('--force');

const resolved = path.resolve(DB_PATH);
const protectedDirs = ['/data'];
const hardBlock = protectedDirs.some((dir) => resolved === dir || resolved.startsWith(`${dir}/`));
if (hardBlock || !resolved.endsWith('.db')) {
  console.error(`Refusing to reset ${resolved}. This script only resets a local/class .db file, never the Railway volume directly.`);
  process.exit(1);
}

if (fs.existsSync(resolved)) {
  let eventCount = 0;
  let guestCount = 0;
  try {
    const db = new DatabaseSync(resolved, { readOnly: true });
    eventCount = db.prepare('SELECT COUNT(*) AS n FROM events').get().n;
    guestCount = db.prepare('SELECT COUNT(*) AS n FROM guests').get().n;
    db.close();
  } catch { /* unreadable — just back it up and reset */ }

  const realEvents = eventCount > 5 || guestCount > 40;
  if (realEvents && !force) {
    console.error(`This database has ${eventCount} events and ${guestCount} guests — it looks like it contains real data.`);
    console.error('Export a backup first (Studio → Guests → Export CSV), then rerun with:  npm run reset-class -- --force');
    process.exit(1);
  }

  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const backup = `${resolved}.backup-${stamp}`;
  fs.copyFileSync(resolved, backup);
  console.log(`Backed up ${path.basename(resolved)} → ${path.basename(backup)}`);
}

for (const suffix of ['', '-wal', '-shm']) {
  fs.rmSync(resolved + suffix, { force: true });
}
console.log(`Database cleared: ${resolved}`);
console.log('Start the server (npm start) to seed a fresh GMBA 2026 demo workspace.');
