'use strict';

/**
 * Legacy migration engine — Founder's Table v1 (single event, SQLite) → ASSEMBLY.
 *
 * The important guarantees:
 *  1. ticket codes are preserved verbatim;
 *  2. manage tokens are stored as SHA-256 hashes, so every existing private
 *     manage link keeps working after the move (the raw token never touches v2);
 *  3. status, created_at, updated_at and canceled_at survive;
 *  4. the run is idempotent, and every run produces a verifiable report.
 */

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { db, nowIso, hashToken, logActivity } = require('./db');

const LEGACY_DIR = path.join(__dirname, '..');
const LEGACY_DB = path.join(LEGACY_DIR, 'data', 'registrations.db');
const LEGACY_CONFIG = path.join(LEGACY_DIR, 'config', 'event.json');
const FIXTURE_CSV = path.join(__dirname, 'fixtures', 'legacy-founder-series-01.csv');

const COLUMN_MAP = [
  { from: 'ticket_code', to: 'guests.ticket_code', note: 'preserved verbatim' },
  { from: 'name', to: 'guests.name', note: 'trimmed, 80-char cap' },
  { from: 'email', to: 'guests.email', note: 'lowercased, unique per event' },
  { from: 'status', to: 'guests.status', note: 'active → confirmed, canceled → canceled' },
  { from: 'manage_token', to: 'guests.manage_token_hash', note: 'SHA-256 hashed; old links still verify' },
  { from: 'created_at', to: 'guests.created_at', note: 'ISO timestamp preserved' },
  { from: 'updated_at', to: 'guests.updated_at', note: 'ISO timestamp preserved' },
  { from: 'canceled_at', to: 'guests.canceled_at', note: 'ISO timestamp preserved' },
  { from: 'config/event.json', to: 'events + recaps', note: 'event copy, window, capacity, speaker' },
];

/** Minimal RFC-4180 CSV parser (handles quoted commas and newlines). */
function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  const src = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') { field += '"'; i += 1; }
      else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { row.push(field); field = ''; }
    else if (ch === '\n') { row.push(field); rows.push(row); row = []; field = ''; }
    else if (ch === '\r') { /* skip */ }
    else field += ch;
  }
  if (field.length || row.length) { row.push(field); rows.push(row); }
  const header = rows.shift().map((h) => h.trim());
  return rows
    .filter((r) => r.some((v) => v.trim() !== ''))
    .map((r) => Object.fromEntries(header.map((h, i) => [h, (r[i] ?? '').trim()])));
}

function checksum(rows) {
  const normalized = [...rows]
    .map((r) => JSON.stringify([r.ticket_code, r.name, r.email, r.status, r.created_at]))
    .sort()
    .join('\n');
  return crypto.createHash('sha256').update(normalized).digest('hex');
}

function readFixture() {
  if (!fs.existsSync(FIXTURE_CSV)) throw new Error('Fixture CSV not found');
  return { rows: parseCsv(fs.readFileSync(FIXTURE_CSV, 'utf8')), sourcePath: FIXTURE_CSV, source: 'fixture:v1-csv' };
}

function readLegacyDb() {
  if (!fs.existsSync(LEGACY_DB)) {
    return { rows: [], sourcePath: LEGACY_DB, source: 'live:v1-sqlite', missing: true };
  }
  const { DatabaseSync } = require('node:sqlite');
  const legacy = new DatabaseSync(LEGACY_DB, { readOnly: true });
  try {
    const exists = legacy.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='registrations'").get();
    if (!exists) return { rows: [], sourcePath: LEGACY_DB, source: 'live:v1-sqlite' };
    const rows = legacy.prepare(
      'SELECT ticket_code, name, email, status, manage_token, created_at, updated_at, canceled_at FROM registrations ORDER BY id ASC',
    ).all();
    return { rows, sourcePath: LEGACY_DB, source: 'live:v1-sqlite' };
  } finally {
    legacy.close();
  }
}

function readLegacyConfig() {
  try {
    return JSON.parse(fs.readFileSync(LEGACY_CONFIG, 'utf8'));
  } catch {
    return null;
  }
}

function importRows(eventId, rows, meta) {
  const started = Date.now();
  const report = {
    source: meta.source,
    sourcePath: meta.sourcePath,
    startedAt: nowIso(),
    durationMs: 0,
    rowsRead: rows.length,
    imported: 0,
    skippedDuplicates: 0,
    conflicts: [],
    preserved: { ticketCodes: 0, manageLinks: 0, timestamps: 0, statuses: 0 },
    verified: { ticketCodes: 0, manageLinks: 0 },
    columns: COLUMN_MAP,
    checksum: checksum(rows),
    dryRun: Boolean(meta.dryRun),
  };

  if (!meta.dryRun) db.exec('BEGIN IMMEDIATE');
  try {
    for (const row of rows) {
      const email = String(row.email || '').trim().toLowerCase();
      const name = String(row.name || '').trim().replace(/\s+/g, ' ').slice(0, 80);
      const ticket = String(row.ticket_code || '').trim().slice(0, 24);
      if (!email || !name || !ticket) {
        report.conflicts.push({ ticket, reason: 'missing required field' });
        continue;
      }
      const rawToken = String(row.manage_token || '').trim();
      const existing = db.prepare('SELECT id, ticket_code, manage_token_hash FROM guests WHERE event_id = ? AND email = ?').get(eventId, email);
      if (existing) {
        report.skippedDuplicates += 1;
        if (existing.ticket_code === ticket) report.verified.ticketCodes += 1;
        if (rawToken && existing.manage_token_hash === hashToken(rawToken)) report.verified.manageLinks += 1;
        continue;
      }
      const ticketTaken = db.prepare('SELECT 1 FROM guests WHERE ticket_code = ?').get(ticket);
      if (ticketTaken) {
        report.conflicts.push({ ticket, reason: 'ticket code already used by another event' });
        continue;
      }
      const status = String(row.status).toLowerCase() === 'canceled' ? 'canceled' : 'confirmed';
      const created = row.created_at || nowIso();
      const updated = row.updated_at || created;
      if (!rawToken) report.conflicts.push({ ticket, reason: 'no manage token; link would break' });
      const guestId = `gst_${crypto.randomBytes(6).toString('hex')}`;
      db.prepare(`
        INSERT INTO guests (id, event_id, ticket_code, name, email, status, manage_token_hash,
          answers_json, source, created_at, updated_at, canceled_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?)
      `).run(
        guestId, eventId, ticket, name, email, status,
        hashToken(rawToken || crypto.randomBytes(24).toString('base64url')),
        JSON.stringify({ importedFrom: 'founder-series-01' }),
        'legacy-ft-v1', created, updated,
        status === 'canceled' ? (row.canceled_at || updated) : null,
      );
      report.imported += 1;
      report.preserved.ticketCodes += 1;
      if (rawToken) report.preserved.manageLinks += 1;
      report.preserved.timestamps += 1;
      report.preserved.statuses += 1;
    }
    if (!meta.dryRun) {
      db.prepare('INSERT INTO migrations (id, source, report_json, created_at) VALUES (?,?,?,?)').run(
        `mig_${crypto.randomBytes(6).toString('hex')}`, meta.source, JSON.stringify(report), nowIso(),
      );
      logActivity(eventId, 'migration.imported', {
        source: meta.source, imported: report.imported, skipped: report.skippedDuplicates,
      });
    }
    if (!meta.dryRun) db.exec('COMMIT');
  } catch (error) {
    if (!meta.dryRun) db.exec('ROLLBACK');
    throw error;
  }
  report.durationMs = Date.now() - started;
  return report;
}

function latestReport() {
  const row = db.prepare('SELECT * FROM migrations ORDER BY created_at DESC LIMIT 1').get();
  if (!row) return null;
  return { id: row.id, source: row.source, createdAt: row.created_at, ...JSON.parse(row.report_json) };
}

module.exports = {
  parseCsv,
  readFixture,
  readLegacyDb,
  readLegacyConfig,
  importRows,
  latestReport,
  COLUMN_MAP,
  LEGACY_DB,
};
