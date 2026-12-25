'use strict';

/**
 * ASSEMBLY — prototype data layer.
 * Zero-dependency Node (>=22.13) + built-in SQLite, mirroring the existing
 * Founder's Table stack so the migration path is honest and runnable.
 */

const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

const DB_PATH = process.env.ASSEMBLY_DB || path.join(__dirname, '.data', 'assembly.db');

fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });

const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');

const SCHEMA = `
CREATE TABLE IF NOT EXISTS orgs (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  plan TEXT NOT NULL DEFAULT 'studio',
  brand_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS events (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES orgs(id),
  slug TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  subtitle TEXT,
  description TEXT,
  kind TEXT NOT NULL DEFAULT 'gathering',
  series TEXT,
  edition TEXT,
  starts_at TEXT NOT NULL,
  ends_at TEXT NOT NULL,
  timezone TEXT NOT NULL DEFAULT 'Asia/Shanghai',
  venue TEXT,
  city TEXT,
  capacity INTEGER NOT NULL DEFAULT 50,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published','archived')),
  rsvp_open_at TEXT,
  rsvp_close_at TEXT,
  rsvp_mode TEXT NOT NULL DEFAULT 'open' CHECK (rsvp_mode IN ('open','approval','waitlist')),
  theme TEXT NOT NULL DEFAULT 'ink',
  hero_line TEXT,
  story_title TEXT,
  story_beats_json TEXT NOT NULL DEFAULT '[]',
  cover_url TEXT,
  external_url TEXT,
  speaker_name TEXT,
  speaker_role TEXT,
  speaker_bio TEXT,
  speaker_photo TEXT,
  questions_json TEXT NOT NULL DEFAULT '[]',
  legacy_id TEXT,
  is_private INTEGER NOT NULL DEFAULT 0,
  is_sample INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS guests (
  id TEXT PRIMARY KEY,
  event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  ticket_code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'confirmed' CHECK (status IN ('confirmed','waitlisted','canceled')),
  plus_ones INTEGER NOT NULL DEFAULT 0,
  manage_token_hash TEXT NOT NULL,
  answers_json TEXT NOT NULL DEFAULT '{}',
  source TEXT NOT NULL DEFAULT 'direct',
  checked_in_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  canceled_at TEXT,
  UNIQUE(event_id, email)
);

CREATE INDEX IF NOT EXISTS idx_guests_event_status ON guests(event_id, status);

CREATE TABLE IF NOT EXISTS recaps (
  id TEXT PRIMARY KEY,
  event_id TEXT NOT NULL UNIQUE REFERENCES events(id) ON DELETE CASCADE,
  headline TEXT,
  dek TEXT,
  summary TEXT,
  keywords_json TEXT NOT NULL DEFAULT '[]',
  quotes_json TEXT NOT NULL DEFAULT '[]',
  takeaways_json TEXT NOT NULL DEFAULT '[]',
  photos_json TEXT NOT NULL DEFAULT '[]',
  model TEXT,
  tokens_in INTEGER NOT NULL DEFAULT 0,
  tokens_out INTEGER NOT NULL DEFAULT 0,
  cost_usd REAL NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published')),
  published_at TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS activity (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id TEXT,
  type TEXT NOT NULL,
  payload_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS migrations (
  id TEXT PRIMARY KEY,
  source TEXT NOT NULL,
  report_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS briefs (
  id TEXT PRIMARY KEY,
  prompt TEXT NOT NULL,
  kind TEXT,
  result_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
`;

db.exec(SCHEMA);

// Forward-compatible column for databases created before private classes existed.
const eventColumns = db.prepare('PRAGMA table_info(events)').all().map((c) => c.name);
if (!eventColumns.includes('is_private')) {
  db.exec('ALTER TABLE events ADD COLUMN is_private INTEGER NOT NULL DEFAULT 0');
}
if (!eventColumns.includes('external_url')) {
  db.exec('ALTER TABLE events ADD COLUMN external_url TEXT');
}
if (!eventColumns.includes('is_sample')) {
  db.exec('ALTER TABLE events ADD COLUMN is_sample INTEGER NOT NULL DEFAULT 0');
}
if (!eventColumns.includes('story_title')) {
  db.exec('ALTER TABLE events ADD COLUMN story_title TEXT');
}
if (!eventColumns.includes('story_beats_json')) {
  db.exec("ALTER TABLE events ADD COLUMN story_beats_json TEXT NOT NULL DEFAULT '[]'");
}

const nowIso = () => new Date().toISOString();

try {
  db.prepare("DELETE FROM sessions WHERE expires_at < ?").run(nowIso());
} catch { /* table created in SCHEMA */ }

function id(prefix = 'evt') {
  return `${prefix}_${crypto.randomBytes(6).toString('hex')}`;
}

function hashToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

function token(bytes = 24) {
  return crypto.randomBytes(bytes).toString('base64url');
}

function ticketCode(prefix = 'ASM') {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  for (let i = 0; i < 6; i += 1) out += alphabet[crypto.randomInt(alphabet.length)];
  return `${prefix}-${out}`;
}

function slugify(value) {
  return String(value || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^\w\s-]/g, '')
    .trim()
    .replace(/[\s_]+/g, '-')
    .replace(/-+/g, '-')
    .slice(0, 70) || `event-${Date.now()}`;
}

function uniqueSlug(base) {
  let slug = slugify(base);
  let n = 2;
  while (db.prepare('SELECT 1 FROM events WHERE slug = ?').get(slug)) {
    slug = `${slugify(base)}-${n}`;
    n += 1;
  }
  return slug;
}

function logActivity(eventId, type, payload = {}) {
  db.prepare(
    'INSERT INTO activity (event_id, type, payload_json, created_at) VALUES (?, ?, ?, ?)',
  ).run(eventId, type, JSON.stringify(payload), nowIso());
}

const EVENT_STATE = (row, counts, now = new Date()) => {
  if (row.status === 'draft') return 'draft';
  if (row.status === 'archived') return 'archived';
  const start = new Date(row.starts_at);
  const openAt = row.rsvp_open_at ? new Date(row.rsvp_open_at) : null;
  const closeAt = row.rsvp_close_at ? new Date(row.rsvp_close_at) : null;
  if (openAt && now < openAt) return 'upcoming';
  if (now > new Date(row.ends_at)) return 'past';
  if (closeAt && now > closeAt) return 'closed';
  if (counts.confirmed >= row.capacity) return 'full';
  return 'open';
};

function countsFor(eventId) {
  const row = db.prepare(`
    SELECT
      SUM(CASE WHEN status = 'confirmed' THEN 1 ELSE 0 END) AS confirmed,
      SUM(CASE WHEN status = 'confirmed' THEN 1 + plus_ones ELSE 0 END) AS seats,
      SUM(CASE WHEN status = 'confirmed' THEN plus_ones ELSE 0 END) AS plus_ones,
      SUM(CASE WHEN status = 'waitlisted' THEN 1 ELSE 0 END) AS waitlisted,
      SUM(CASE WHEN status = 'canceled' THEN 1 ELSE 0 END) AS canceled,
      SUM(CASE WHEN checked_in_at IS NOT NULL THEN 1 ELSE 0 END) AS checked_in
    FROM guests WHERE event_id = ?
  `).get(eventId);
  return {
    confirmed: row.confirmed || 0,
    seats: row.seats || 0,
    plusOnes: row.plus_ones || 0,
    waitlisted: row.waitlisted || 0,
    canceled: row.canceled || 0,
    checked_in: row.checked_in || 0,
  };
}

function serializeEvent(row, opts = {}) {
  if (!row) return null;
  const counts = countsFor(row.id);
  const recap = db.prepare('SELECT id, status, headline, published_at FROM recaps WHERE event_id = ?').get(row.id);
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    subtitle: row.subtitle,
    description: row.description,
    kind: row.kind,
    series: row.series,
    edition: row.edition,
    startsAt: row.starts_at,
    endsAt: row.ends_at,
    timezone: row.timezone,
    venue: row.venue,
    city: row.city,
    capacity: row.capacity,
    status: row.status,
    state: EVENT_STATE(row, counts),
    rsvpOpenAt: row.rsvp_open_at,
    rsvpCloseAt: row.rsvp_close_at,
    rsvpMode: row.rsvp_mode,
    theme: row.theme,
    heroLine: row.hero_line,
    storyTitle: row.story_title || null,
    storyBeats: JSON.parse(row.story_beats_json || '[]'),
    coverUrl: row.cover_url,
    externalUrl: row.external_url || null,
    speaker: row.speaker_name ? {
      name: row.speaker_name,
      role: row.speaker_role,
      bio: row.speaker_bio,
      photo: row.speaker_photo,
    } : null,
    questions: JSON.parse(row.questions_json || '[]'),
    counts,
    seatsUsed: counts.seats,
    seatsLeft: Math.max(0, row.capacity - counts.seats),
    recap: recap || null,
    isPrivate: Boolean(row.is_private),
    isSample: Boolean(row.is_sample),
    ...(opts.includePrivate ? { legacyId: row.legacy_id, orgId: row.org_id } : {}),
  };
}

function listEvents({ orgId, includeDrafts = false } = {}) {
  const rows = orgId
    ? db.prepare('SELECT * FROM events WHERE org_id = ? ORDER BY starts_at DESC').all(orgId)
    : db.prepare('SELECT * FROM events ORDER BY starts_at DESC').all();
  return rows
    .filter((r) => includeDrafts || r.status === 'published')
    .map((r) => serializeEvent(r, { includePrivate: true }));
}

function getEventBySlug(slug, opts = {}) {
  return serializeEvent(db.prepare('SELECT * FROM events WHERE slug = ?').get(slug), opts);
}

function getEventById(eventId, opts = {}) {
  return serializeEvent(db.prepare('SELECT * FROM events WHERE id = ?').get(eventId), opts);
}

function normalizeBeats(value) {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 4).map((beat) => ({
    title: String((beat && beat.title) || '').slice(0, 120),
    body: String((beat && beat.body) || '').slice(0, 400),
  })).filter((beat) => beat.title || beat.body);
}

function createEvent(input, orgId) {
  const org = db.prepare('SELECT * FROM orgs WHERE id = ?').get(orgId);
  if (!org) throw new Error('Unknown organisation');
  const title = String(input.title || '').trim().slice(0, 160);
  if (title.length < 3) throw new Error('Event title is too short');
  const startsAt = input.startsAt || new Date(Date.now() + 14 * 864e5).toISOString();
  const endsAt = input.endsAt || new Date(new Date(startsAt).getTime() + 2 * 36e5).toISOString();
  const capacity = Math.max(1, Math.min(5000, Number(input.capacity) || 50));
  const eventId = id('evt');
  const slug = input.slug ? uniqueSlug(input.slug) : uniqueSlug(title);
  const theme = ['ink', 'paper', 'cobalt', 'acid'].includes(input.theme) ? input.theme : 'ink';
  const questions = Array.isArray(input.questions) ? input.questions.slice(0, 5) : [];
  db.prepare(`
    INSERT INTO events (id, org_id, slug, title, subtitle, description, kind, series, edition,
      starts_at, ends_at, timezone, venue, city, capacity, status, rsvp_open_at, rsvp_close_at,
      rsvp_mode, theme, hero_line, story_title, story_beats_json, cover_url, external_url,
      speaker_name, speaker_role, speaker_bio,
      speaker_photo, questions_json, is_private, is_sample, created_at, updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
  `).run(
    eventId, orgId, slug, title,
    String(input.subtitle || '').slice(0, 200) || null,
    String(input.description || '').slice(0, 4000) || null,
    String(input.kind || 'gathering').slice(0, 40),
    String(input.series || org.name).slice(0, 80),
    String(input.edition || '').slice(0, 40) || null,
    startsAt, endsAt, input.timezone || 'Asia/Shanghai',
    String(input.venue || '').slice(0, 200) || null,
    String(input.city || '').slice(0, 80) || null,
    capacity, ['draft','published','archived'].includes(input.status) ? input.status : 'published',
    input.rsvpOpenAt || null, input.rsvpCloseAt || null,
    ['open', 'approval', 'waitlist'].includes(input.rsvpMode) ? input.rsvpMode : 'open',
    theme,
    String(input.heroLine || '').slice(0, 120) || null,
    String(input.storyTitle || '').slice(0, 140) || null,
    JSON.stringify(normalizeBeats(input.storyBeats)),
    String(input.coverUrl || '').slice(0, 300) || null,
    String(input.externalUrl || '').slice(0, 300) || null,
    String(input.speakerName || '').slice(0, 80) || null,
    String(input.speakerRole || '').slice(0, 120) || null,
    String(input.speakerBio || '').slice(0, 800) || null,
    String(input.speakerPhoto || '').slice(0, 300) || null,
    JSON.stringify(questions), input.isPrivate ? 1 : 0, input.isSample ? 1 : 0, nowIso(), nowIso(),
  );
  logActivity(eventId, 'event.created', { title, slug });
  return getEventById(eventId, { includePrivate: true });
}

function findGuestByToken(rawToken) {
  if (!rawToken) return null;
  const hash = hashToken(rawToken);
  return db.prepare('SELECT * FROM guests WHERE manage_token_hash = ?').get(hash) || null;
}

function serializeGuest(row, event) {
  if (!row) return null;
  return {
    id: row.id,
    ticketCode: row.ticket_code,
    name: row.name,
    email: row.email,
    status: row.status,
    plusOnes: row.plus_ones,
    answers: JSON.parse(row.answers_json || '{}'),
    source: row.source,
    checkedInAt: row.checked_in_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    canceledAt: row.canceled_at,
    event: event ? { slug: event.slug, title: event.title, startsAt: event.startsAt, endsAt: event.endsAt, venue: event.venue, city: event.city, timezone: event.timezone } : undefined,
  };
}

function promoteWaitlist(eventId) {
  const event = db.prepare('SELECT capacity FROM events WHERE id = ?').get(eventId);
  const counts = countsFor(eventId);
  let seatsLeft = event.capacity - counts.seats;
  const waiting = db.prepare(
    "SELECT * FROM guests WHERE event_id = ? AND status = 'waitlisted' ORDER BY created_at ASC",
  ).all(eventId);
  const next = waiting.find((guest) => 1 + guest.plus_ones <= seatsLeft);
  if (!next) return null;
  db.prepare("UPDATE guests SET status = 'confirmed', updated_at = ? WHERE id = ?").run(nowIso(), next.id);
  logActivity(eventId, 'waitlist.promoted', { guestId: next.id, email: next.email });
  return next;
}

// Permanently removes one guest record (seat, ticket code, manage link).
function deleteGuest(guestId) {
  db.prepare('DELETE FROM guests WHERE id = ?').run(guestId);
}

// Permanently removes an event with its guests, recap (FK cascade) and
// activity trail. Callers are responsible for confirming with the organizer.
function deleteEvent(eventId) {
  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare('DELETE FROM activity WHERE event_id = ?').run(eventId);
    db.prepare('DELETE FROM events WHERE id = ?').run(eventId);
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

function createSession(ttlMs) {
  const sessionToken = token(32);
  const expires = new Date(Date.now() + ttlMs).toISOString();
  db.prepare('INSERT INTO sessions (id, created_at, expires_at) VALUES (?,?,?)').run(hashToken(sessionToken), nowIso(), expires);
  return { token: sessionToken, expiresAt: expires };
}

function getSession(rawToken) {
  if (!rawToken) return null;
  const row = db.prepare('SELECT * FROM sessions WHERE id = ?').get(hashToken(rawToken));
  if (!row) return null;
  if (row.expires_at < nowIso()) {
    db.prepare('DELETE FROM sessions WHERE id = ?').run(row.id);
    return null;
  }
  return row;
}

function deleteSession(rawToken) {
  if (!rawToken) return;
  db.prepare('DELETE FROM sessions WHERE id = ?').run(hashToken(rawToken));
}

function getSetting(key) {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  return row ? row.value : null;
}

function setSetting(key, value) {
  db.prepare(`INSERT INTO settings (key, value, updated_at) VALUES (?,?,?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`)
    .run(key, String(value), nowIso());
}

function deleteSetting(key) {
  db.prepare('DELETE FROM settings WHERE key = ?').run(key);
}

module.exports = {
  db,
  DB_PATH,
  nowIso,
  createSession,
  getSession,
  deleteSession,
  getSetting,
  setSetting,
  deleteSetting,
  id,
  token,
  hashToken,
  ticketCode,
  slugify,
  uniqueSlug,
  logActivity,
  countsFor,
  serializeEvent,
  listEvents,
  getEventBySlug,
  getEventById,
  createEvent,
  findGuestByToken,
  serializeGuest,
  normalizeBeats,
  promoteWaitlist,
  deleteGuest,
  deleteEvent,
  EVENT_STATE,
};
