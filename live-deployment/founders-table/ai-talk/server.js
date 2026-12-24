#!/usr/bin/env node
'use strict';

/**
 * GMBA 2026 AI Talk — standalone RSVP server (mounted at /ai-talk).
 *
 * Node 22.13+ is required for the built-in node:sqlite module.
 * The public site, guest management page and admin dashboard are all served
 * from /public. All state lives in a single SQLite file (data/registrations.db
 * by default), which can be copied or backed up while the server is stopped.
 */

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
let DatabaseSync;
try {
  ({ DatabaseSync } = require('node:sqlite'));
} catch {
  console.error("Founder's Table needs Node.js 22.13 or newer (with built-in SQLite support).");
  process.exit(1);
}

const ROOT = __dirname;
loadEnv(path.join(ROOT, '.env'));

const PUBLIC_DIR = path.join(ROOT, 'public');
const EVENT_CONFIG = JSON.parse(fs.readFileSync(path.join(ROOT, 'config', 'event.json'), 'utf8'));

const PORT = positiveInt(process.env.PORT, 3001);
const HOST = process.env.HOST || (process.env.NODE_ENV === 'production' ? '0.0.0.0' : '127.0.0.1');
const DB_PATH = path.resolve(process.env.DB_PATH || path.join(ROOT, 'data', 'ai-talk.db'));
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'founders-table';
if (process.env.NODE_ENV === 'production' && !process.env.ADMIN_PASSWORD) {
  throw new Error('ADMIN_PASSWORD must be set when NODE_ENV=production.');
}
const SESSION_SECRET = process.env.SESSION_SECRET || crypto
  .createHash('sha256')
  .update(`founder's-table:${ADMIN_PASSWORD}`)
  .digest('hex');
const SESSION_TTL_MS = 8 * 60 * 60 * 1000;
const COOKIE_NAME = process.env.COOKIE_NAME || 'ft_ai_admin';
const COOKIE_PATH = process.env.COOKIE_PATH || '/ai-talk';
const BASE_PATH = (process.env.BASE_PATH || '/ai-talk').replace(/\/$/, '');
const COOKIE_SECURE = process.env.COOKIE_SECURE === 'true';
const TRUST_PROXY = process.env.TRUST_PROXY === 'true';

const CAPACITY = positiveInt(process.env.CAPACITY, EVENT_CONFIG.event.capacity);
const OPENS_AT = parseDate(
  process.env.EVENT_OPEN_AT || EVENT_CONFIG.registration.opensAt,
  'registration.opensAt',
);
const CLOSES_AT = parseDate(
  process.env.EVENT_CLOSE_AT || EVENT_CONFIG.registration.closesAt,
  'registration.closesAt',
);
const EVENT_START = parseDate(EVENT_CONFIG.event.startsAt, 'event.startsAt');
const EVENT_END = parseDate(EVENT_CONFIG.event.endsAt, 'event.endsAt');
const CANCELLED = process.env.EVENT_CANCELLED === 'true'
  || (process.env.EVENT_CANCELLED !== 'false' && EVENT_CONFIG.status === 'cancelled');
const MAINTENANCE = process.env.MAINTENANCE_MODE === 'true'
  || (process.env.MAINTENANCE_MODE !== 'false' && EVENT_CONFIG.maintenance === true);

if (CLOSES_AT <= OPENS_AT) {
  throw new Error('EVENT_CLOSE_AT must be after EVENT_OPEN_AT');
}

fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA busy_timeout = 5000;');
db.exec(`
  CREATE TABLE IF NOT EXISTS registrations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ticket_code TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE,
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'canceled')),
    manage_token TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    canceled_at TEXT,
    checked_in_at TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_registrations_status ON registrations(status);
`);
const registrationColumns = db.prepare('PRAGMA table_info(registrations)').all();
if (!registrationColumns.some((column) => column.name === 'checked_in_at')) {
  db.exec('ALTER TABLE registrations ADD COLUMN checked_in_at TEXT;');
}

const stmt = {
  countActive: db.prepare("SELECT COUNT(*) AS count FROM registrations WHERE status = 'active'"),
  byEmail: db.prepare('SELECT * FROM registrations WHERE email = ?'),
  byToken: db.prepare('SELECT * FROM registrations WHERE manage_token = ?'),
  byId: db.prepare('SELECT * FROM registrations WHERE id = ?'),
  byTicket: db.prepare('SELECT id FROM registrations WHERE ticket_code = ?'),
  insert: db.prepare(`
    INSERT INTO registrations
      (ticket_code, name, email, status, manage_token, created_at, updated_at)
    VALUES (?, ?, ?, 'active', ?, ?, ?)
  `),
  restore: db.prepare(`
    UPDATE registrations
    SET name = ?, status = 'active', updated_at = ?, canceled_at = NULL
    WHERE id = ?
  `),
  rename: db.prepare(`
    UPDATE registrations SET name = ?, updated_at = ?
    WHERE id = ? AND status = 'active'
  `),
  cancel: db.prepare(`
    UPDATE registrations SET status = 'canceled', updated_at = ?, canceled_at = ?
    WHERE id = ? AND status = 'active'
  `),
  cancelById: db.prepare(`
    UPDATE registrations SET status = 'canceled', updated_at = ?, canceled_at = ?
    WHERE id = ? AND status = 'active'
  `),
  checkIn: db.prepare(`
    UPDATE registrations SET checked_in_at = ?, updated_at = ?
    WHERE id = ? AND status = 'active'
  `),
  all: db.prepare(`
    SELECT * FROM registrations
    ORDER BY CASE status WHEN 'active' THEN 0 ELSE 1 END, created_at ASC, id ASC
  `),
};

class ApiError extends Error {
  constructor(status, code, message, field) {
    super(message);
    this.status = status;
    this.code = code;
    this.field = field;
  }
}

const rateBuckets = new Map();

const server = http.createServer(async (req, res) => {
  setSecurityHeaders(res);

  try {
    const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);

    if (BASE_PATH) {
      if (url.pathname === BASE_PATH) {
        url.pathname = '/';
      } else if (url.pathname.startsWith(`${BASE_PATH}/`)) {
        url.pathname = url.pathname.slice(BASE_PATH.length);
      } else {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Not found');
        return;
      }
    }

    if (!MAINTENANCE && (url.pathname === '/home' || url.pathname === '/home/')) {
      res.writeHead(302, { Location: `${BASE_PATH}/` });
      res.end();
      return;
    }

    if (MAINTENANCE && !isMaintenanceAllowedPath(url.pathname)) {
      if (url.pathname.startsWith('/api/')) {
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('X-Robots-Tag', 'noindex, nofollow');
        sendJson(res, 503, {
          ok: false,
          error: {
            code: 'MAINTENANCE',
            message: EVENT_CONFIG.maintenanceMessage || 'GMBA AI Series is closed for maintenance',
          },
        });
        return;
      }
      sendMaintenancePage(res);
      return;
    }

    if (url.pathname.startsWith('/api/')) {
      await handleApi(req, res, url);
      return;
    }

    serveStatic(req, res, url);
  } catch (error) {
    if (res.headersSent) {
      res.destroy();
      return;
    }
    if (error instanceof ApiError) {
      sendJson(res, error.status, {
        ok: false,
        error: { code: error.code, message: error.message, field: error.field },
      });
      return;
    }
    console.error('[server]', error);
    sendJson(res, 500, {
      ok: false,
      error: { code: 'INTERNAL', message: 'Something went wrong. Please try again.' },
    });
  }
});

server.requestTimeout = 20_000;
server.headersTimeout = 15_000;

server.listen(PORT, HOST, () => {
  const displayHost = HOST === '0.0.0.0' ? 'localhost' : HOST;
  console.log('');
  console.log('  GMBA AI Talk RSVP');
  console.log(`  Public page  http://${displayHost}:${PORT}${BASE_PATH}`);
  console.log(`  Admin        http://${displayHost}:${PORT}${BASE_PATH}/admin`);
  console.log(`  Database     ${DB_PATH}`);
  console.log('');
  console.log(`  Registration opens ${formatServerDate(OPENS_AT)}`);
  console.log(`  Registration ends  ${formatServerDate(CLOSES_AT)}`);
  console.log('');
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    server.close(() => {
      try { db.close(); } catch { /* already closed */ }
      process.exit(0);
    });
  });
}

// ---------------------------------------------------------------------------
// API
// ---------------------------------------------------------------------------

async function handleApi(req, res, url) {
  const { pathname } = url;
  setApiHeaders(res);

  if (req.method === 'GET' && pathname === '/api/health') {
    sendJson(res, 200, { ok: true, status: 'healthy' });
    return;
  }

  if (req.method === 'GET' && pathname === '/api/event') {
    sendJson(res, 200, { ok: true, ...publicEventPayload() });
    return;
  }

  if (req.method === 'GET' && pathname === '/api/calendar.ics') {
    sendIcs(res);
    return;
  }

  if (req.method === 'POST' && pathname === '/api/registrations') {
    const ip = clientIp(req);
    enforceRateLimit(`register:${ip}`, 12, 10 * 60 * 1000);
    const body = await readJson(req);
    const result = createRegistration(body);
    sendJson(res, result.created ? 201 : 200, {
      ok: true,
      created: result.created,
      registration: serializeRsvp(result.row),
      manageToken: result.row.manage_token,
      ...publicEventPayload(),
    });
    return;
  }

  if (req.method === 'GET' && pathname === '/api/rsvp') {
    const ip = clientIp(req);
    enforceRateLimit(`view:${ip}`, 60, 10 * 60 * 1000);
    const token = cleanToken(url.searchParams.get('token'));
    const row = getByToken(token);
    sendJson(res, 200, {
      ok: true,
      registration: serializeRsvp(row),
      canEdit: isRegistrationWindowOpen(),
      ...publicEventPayload(),
    });
    return;
  }

  if (req.method === 'PATCH' && pathname === '/api/rsvp') {
    const ip = clientIp(req);
    enforceRateLimit(`edit:${ip}`, 30, 10 * 60 * 1000);
    const body = await readJson(req);
    const token = cleanToken(body.token);
    const name = validateName(body.name);
    const updated = updateName(token, name);
    sendJson(res, 200, {
      ok: true,
      registration: serializeRsvp(updated),
      canEdit: isRegistrationWindowOpen(),
      ...publicEventPayload(),
    });
    return;
  }

  if (req.method === 'POST' && pathname === '/api/rsvp/cancel') {
    const ip = clientIp(req);
    enforceRateLimit(`cancel:${ip}`, 30, 10 * 60 * 1000);
    const body = await readJson(req);
    const token = cleanToken(body.token);
    const updated = cancelRegistration(token);
    sendJson(res, 200, {
      ok: true,
      registration: serializeRsvp(updated),
      canEdit: isRegistrationWindowOpen(),
      ...publicEventPayload(),
    });
    return;
  }

  if (req.method === 'POST' && pathname === '/api/rsvp/restore') {
    const ip = clientIp(req);
    enforceRateLimit(`restore:${ip}`, 20, 10 * 60 * 1000);
    const body = await readJson(req);
    const token = cleanToken(body.token);
    const updated = restoreRegistration(token);
    sendJson(res, 200, {
      ok: true,
      registration: serializeRsvp(updated),
      canEdit: isRegistrationWindowOpen(),
      ...publicEventPayload(),
    });
    return;
  }

  if (req.method === 'POST' && pathname === '/api/rsvp/lookup') {
    const ip = clientIp(req);
    enforceRateLimit(`lookup:${ip}`, 15, 10 * 60 * 1000);
    const body = await readJson(req);
    const email = validateEmail(body.email);
    const row = stmt.byEmail.get(email);
    if (!row) {
      throw new ApiError(404, 'NOT_FOUND', 'No RSVP found for that email address.');
    }
    sendJson(res, 200, {
      ok: true,
      manageToken: row.manage_token,
      registration: serializeRsvp(row),
      canEdit: isRegistrationWindowOpen(),
      ...publicEventPayload(),
    });
    return;
  }

  if (pathname === '/api/admin/login' && req.method === 'POST') {
    const ip = clientIp(req);
    enforceRateLimit(`admin-login:${ip}`, 8, 15 * 60 * 1000);
    const body = await readJson(req);
    const password = typeof body.password === 'string' ? body.password : '';
    if (!password || !safeEqual(password, ADMIN_PASSWORD)) {
      throw new ApiError(401, 'INVALID_PASSWORD', 'That password does not match.');
    }
    res.setHeader('Set-Cookie', adminCookie(req));
    sendJson(res, 200, { ok: true, authenticated: true });
    return;
  }

  if (pathname === '/api/admin/logout' && req.method === 'POST') {
    res.setHeader('Set-Cookie', clearAdminCookie(req));
    sendJson(res, 200, { ok: true });
    return;
  }

  if (pathname === '/api/admin/session' && req.method === 'GET') {
    sendJson(res, 200, { ok: true, authenticated: isAdmin(req) });
    return;
  }

  if (pathname === '/api/admin/registrations' && req.method === 'GET') {
    requireAdmin(req);
    sendJson(res, 200, { ok: true, ...adminPayload() });
    return;
  }

  if (pathname === '/api/admin/export.csv' && req.method === 'GET') {
    requireAdmin(req);
    sendCsv(res);
    return;
  }

  const adminCancelMatch = pathname.match(/^\/api\/admin\/registrations\/(\d+)\/cancel$/);
  if (adminCancelMatch && req.method === 'POST') {
    requireAdmin(req);
    const row = stmt.byId.get(Number(adminCancelMatch[1]));
    if (!row) throw new ApiError(404, 'NOT_FOUND', 'That registration no longer exists.');
    if (row.status === 'active') {
      const now = new Date().toISOString();
      stmt.cancelById.run(now, now, row.id);
    }
    sendJson(res, 200, { ok: true, ...adminPayload() });
    return;
  }

  const adminCheckInMatch = pathname.match(/^\/api\/admin\/registrations\/(\d+)\/check-in$/);
  if (adminCheckInMatch && req.method === 'POST') {
    requireAdmin(req);
    const row = stmt.byId.get(Number(adminCheckInMatch[1]));
    if (!row) throw new ApiError(404, 'NOT_FOUND', 'That registration no longer exists.');
    if (row.status !== 'active') {
      throw new ApiError(409, 'NOT_ACTIVE', 'Only confirmed guests can be checked in.');
    }
    const body = await readJson(req);
    if (typeof body.checkedIn !== 'boolean') {
      throw new ApiError(400, 'INVALID_CHECK_IN', 'Choose whether the guest is checked in.');
    }
    const now = new Date().toISOString();
    stmt.checkIn.run(body.checkedIn ? now : null, now, row.id);
    sendJson(res, 200, { ok: true, ...adminPayload() });
    return;
  }

  throw new ApiError(404, 'NOT_FOUND', 'Not found.');
}

// ---------------------------------------------------------------------------
// Registration domain
// ---------------------------------------------------------------------------

function createRegistration(body) {
  const now = new Date();
  if (CANCELLED) {
    throw new ApiError(403, 'EVENT_CANCELLED', 'This event has been cancelled till further notice.');
  }
  const windowStatus = registrationStatus(now);
  if (windowStatus === 'upcoming') {
    throw new ApiError(403, 'NOT_OPEN', `Registration opens ${formatForHumans(OPENS_AT)}.`);
  }
  if (windowStatus === 'closed') {
    throw new ApiError(403, 'CLOSED', 'Registration has closed.');
  }

  const name = validateName(body.name);
  const email = validateEmail(body.email);
  const timestamp = now.toISOString();

  return withImmediateTransaction(() => {
    const activeCount = stmt.countActive.get().count;
    const existing = stmt.byEmail.get(email);

    if (existing) {
      if (existing.status === 'active') {
        throw new ApiError(
          409,
          'ALREADY_REGISTERED',
          'This email already has a seat. Use “Find my RSVP” to edit or cancel it.',
        );
      }
      if (activeCount >= CAPACITY) {
        throw new ApiError(409, 'FULL', `All ${CAPACITY} seats are taken right now.`);
      }
      stmt.restore.run(name, timestamp, existing.id);
      return { created: false, row: stmt.byId.get(existing.id) };
    }

    if (activeCount >= CAPACITY) {
      throw new ApiError(409, 'FULL', `All ${CAPACITY} seats are taken right now.`);
    }

    const ticketCode = uniqueTicketCode();
    const token = crypto.randomBytes(24).toString('base64url');
    const result = stmt.insert.run(ticketCode, name, email, token, timestamp, timestamp);
    return { created: true, row: stmt.byId.get(Number(result.lastInsertRowid)) };
  });
}

function updateName(token, name) {
  assertWindowOpenForChanges();
  const row = getByToken(token);
  if (row.status !== 'active') {
    throw new ApiError(409, 'CANCELED', 'This RSVP has been canceled. Restore it before editing.');
  }
  if (row.name === name) {
    return row;
  }
  stmt.rename.run(name, new Date().toISOString(), row.id);
  return stmt.byId.get(row.id);
}

function cancelRegistration(token) {
  assertWindowOpenForChanges();
  const row = getByToken(token);
  if (row.status === 'canceled') {
    return row;
  }
  const now = new Date().toISOString();
  stmt.cancel.run(now, now, row.id);
  return stmt.byId.get(row.id);
}

function restoreRegistration(token) {
  assertWindowOpenForChanges();
  const row = getByToken(token);
  if (row.status === 'active') {
    return row;
  }
  return withImmediateTransaction(() => {
    const activeCount = stmt.countActive.get().count;
    if (activeCount >= CAPACITY) {
      throw new ApiError(409, 'FULL', `All ${CAPACITY} seats are taken right now.`);
    }
    stmt.restore.run(row.name, new Date().toISOString(), row.id);
    return stmt.byId.get(row.id);
  });
}

function assertWindowOpenForChanges() {
  if (CANCELLED) {
    throw new ApiError(409, 'EVENT_CANCELLED', 'This event has been cancelled till further notice.');
  }
  const status = registrationStatus(new Date());
  if (status === 'upcoming') {
    throw new ApiError(403, 'NOT_OPEN', `Registration opens ${formatForHumans(OPENS_AT)}.`);
  }
  if (status === 'closed') {
    throw new ApiError(403, 'CLOSED', 'The registration period has ended.');
  }
}

function getByToken(token) {
  if (!token) {
    throw new ApiError(400, 'MISSING_TOKEN', 'This RSVP link is missing its access token.');
  }
  const row = stmt.byToken.get(token);
  if (!row) {
    throw new ApiError(404, 'NOT_FOUND', 'This RSVP link is invalid or has expired.');
  }
  return row;
}

function uniqueTicketCode() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  for (let attempt = 0; attempt < 20; attempt += 1) {
    let code = 'FT-';
    const bytes = crypto.randomBytes(6);
    for (let i = 0; i < 6; i += 1) code += alphabet[bytes[i] % alphabet.length];
    if (!stmt.byTicket.get(code)) return code;
  }
  throw new Error('Could not generate a unique ticket code');
}

function withImmediateTransaction(fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch { /* no active transaction */ }
    throw error;
  }
}

function serializeRsvp(row) {
  return {
    id: row.id,
    ticketCode: row.ticket_code,
    name: row.name,
    email: row.email,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    canceledAt: row.canceled_at,
  };
}

function publicEventPayload() {
  const now = new Date();
  const seatCount = stmt.countActive.get().count;
  const status = registrationStatus(now);
  const seatsRemaining = Math.max(0, CAPACITY - seatCount);
  return {
    now: now.toISOString(),
    status,
    cancelled: CANCELLED,
    cancellationNote: CANCELLED ? EVENT_CONFIG.cancellationNote : null,
    registered: seatCount,
    seatsRemaining,
    capacity: CAPACITY,
    registrationOpen: status === 'open' && seatsRemaining > 0,
    canEdit: isRegistrationWindowOpen(now),
    event: {
      ...EVENT_CONFIG.event,
      capacity: CAPACITY,
      startsAt: new Date(EVENT_START).toISOString(),
      endsAt: new Date(EVENT_END).toISOString(),
      guests: (EVENT_CONFIG.event.guests || []).map((guest) => {
        const revealAt = guest.revealAt ? Date.parse(guest.revealAt) : NaN;
        const revealed = guest.revealed === true || (Number.isFinite(revealAt) && now.getTime() >= revealAt);
        return revealed ? { ...guest, revealed: true } : { id: guest.id, revealed: false };
      }),
    },
    registrationWindow: {
      opensAt: new Date(OPENS_AT).toISOString(),
      closesAt: new Date(CLOSES_AT).toISOString(),
      note: EVENT_CONFIG.registration.note,
    },
    series: EVENT_CONFIG.series,
    perks: EVENT_CONFIG.perks,
  };
}

function adminPayload() {
  const rows = stmt.all.all();
  const active = rows.filter((row) => row.status === 'active');
  const canceled = rows.filter((row) => row.status === 'canceled');
  const checkedIn = active.filter((row) => row.checked_in_at).length;
  return {
    now: new Date().toISOString(),
    capacity: CAPACITY,
    registered: active.length,
    seatsRemaining: Math.max(0, CAPACITY - active.length),
    canceled: canceled.length,
    checkedIn,
    total: rows.length,
    status: registrationStatus(new Date()),
    registration: {
      opensAt: new Date(OPENS_AT).toISOString(),
      closesAt: new Date(CLOSES_AT).toISOString(),
    },
    registrations: rows.map((row) => ({
      ...serializeRsvp(row),
      checkedInAt: row.checked_in_at,
      manageToken: row.manage_token,
    })),
  };
}

function registrationStatus(now = new Date()) {
  if (CANCELLED) return 'cancelled';
  const timestamp = now.getTime();
  if (timestamp < OPENS_AT) return 'upcoming';
  if (timestamp > CLOSES_AT) return 'closed';
  const count = stmt.countActive.get().count;
  return count >= CAPACITY ? 'full' : 'open';
}

function isRegistrationWindowOpen(now = new Date()) {
  if (CANCELLED) return false;
  const timestamp = now.getTime();
  return timestamp >= OPENS_AT && timestamp <= CLOSES_AT;
}

// ---------------------------------------------------------------------------
// Admin auth
// ---------------------------------------------------------------------------

function requireAdmin(req) {
  if (!isAdmin(req)) {
    throw new ApiError(401, 'UNAUTHORIZED', 'Please sign in to the organizer dashboard.');
  }
}

function isAdmin(req) {
  const cookies = parseCookies(req.headers.cookie || '');
  return verifySession(cookies[COOKIE_NAME]);
}

function adminCookie(req) {
  const expires = Date.now() + SESSION_TTL_MS;
  const payload = String(expires);
  const signature = sign(payload);
  const parts = [
    `${COOKIE_NAME}=${payload}.${signature}`,
    `Path=${COOKIE_PATH}`,
    'HttpOnly',
    'SameSite=Strict',
    `Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}`,
  ];
  if (COOKIE_SECURE || req.headers['x-forwarded-proto'] === 'https') parts.push('Secure');
  return parts.join('; ');
}

function clearAdminCookie(req) {
  const parts = [`${COOKIE_NAME}=`, `Path=${COOKIE_PATH}`, 'HttpOnly', 'SameSite=Strict', 'Max-Age=0'];
  if (COOKIE_SECURE || req.headers['x-forwarded-proto'] === 'https') parts.push('Secure');
  return parts.join('; ');
}

function sign(payload) {
  return crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
}

function verifySession(value) {
  if (typeof value !== 'string' || !value.includes('.')) return false;
  const [expiresRaw, signature] = value.split('.');
  if (!/^\d+$/.test(expiresRaw) || typeof signature !== 'string') return false;
  const expires = Number(expiresRaw);
  if (!Number.isSafeInteger(expires) || expires <= Date.now()) return false;
  if (!safeEqual(signature, sign(expiresRaw))) return false;
  return true;
}

function parseCookies(header) {
  const cookies = {};
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index < 0) continue;
    const key = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    if (key) cookies[key] = value;
  }
  return cookies;
}

// ---------------------------------------------------------------------------
// Validation and helpers
// ---------------------------------------------------------------------------

function validateName(value) {
  if (typeof value !== 'string') {
    throw new ApiError(400, 'INVALID_NAME', 'Please enter your name.', 'name');
  }
  const name = value.normalize('NFKC').replace(/[\u0000-\u001f\u007f]/g, '').trim().replace(/\s+/g, ' ');
  if (!name) {
    throw new ApiError(400, 'INVALID_NAME', 'Please enter your name.', 'name');
  }
  if ([...name].length > 80) {
    throw new ApiError(400, 'INVALID_NAME', 'Please keep your name under 80 characters.', 'name');
  }
  return name;
}

function validateEmail(value) {
  if (typeof value !== 'string') {
    throw new ApiError(400, 'INVALID_EMAIL', 'Please enter your email address.', 'email');
  }
  const email = value.normalize('NFKC').trim().toLowerCase();
  if (
    email.length > 254 ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) ||
    email.includes('..')
  ) {
    throw new ApiError(400, 'INVALID_EMAIL', 'That email address does not look right.', 'email');
  }
  return email;
}

function cleanToken(value) {
  if (typeof value !== 'string' || value.length < 10 || value.length > 100) {
    throw new ApiError(400, 'INVALID_TOKEN', 'This RSVP link is invalid.');
  }
  return value;
}

function safeEqual(a, b) {
  const digestA = crypto.createHash('sha256').update(String(a)).digest();
  const digestB = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(digestA, digestB);
}

function enforceRateLimit(key, max, windowMs) {
  const now = Date.now();
  let bucket = rateBuckets.get(key);
  if (!bucket || now >= bucket.resetAt) {
    bucket = { count: 0, resetAt: now + windowMs };
    rateBuckets.set(key, bucket);
  }
  bucket.count += 1;
  if (bucket.count > max) {
    throw new ApiError(429, 'RATE_LIMITED', 'Too many attempts. Please wait a few minutes and try again.');
  }
  if (rateBuckets.size > 5000) {
    for (const [bucketKey, value] of rateBuckets) {
      if (now >= value.resetAt) rateBuckets.delete(bucketKey);
    }
  }
}

function clientIp(req) {
  if (TRUST_PROXY) {
    const forwarded = req.headers['x-forwarded-for'];
    if (typeof forwarded === 'string' && forwarded) {
      return forwarded.split(',')[0].trim();
    }
  }
  return req.socket.remoteAddress || 'unknown';
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    let size = 0;
    let settled = false;

    req.setEncoding('utf8');
    req.on('data', (chunk) => {
      if (settled) return;
      size += Buffer.byteLength(chunk);
      if (size > 16_384) {
        settled = true;
        reject(new ApiError(413, 'TOO_LARGE', 'Request is too large.'));
        return;
      }
      raw += chunk;
    });
    req.on('end', () => {
      if (settled) return;
      settled = true;
      if (!raw.trim()) {
        resolve({});
        return;
      }
      try {
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          reject(new ApiError(400, 'INVALID_BODY', 'Expected a JSON object.'));
          return;
        }
        resolve(parsed);
      } catch {
        reject(new ApiError(400, 'INVALID_JSON', 'Invalid JSON body.'));
      }
    });
    req.on('error', (error) => {
      if (settled) return;
      settled = true;
      reject(error);
    });
  });
}

function positiveInt(value, fallback) {
  const number = Number(value);
  return Number.isInteger(number) && number > 0 ? number : fallback;
}

function parseDate(value, label) {
  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp)) throw new Error(`Invalid date for ${label}: ${value}`);
  return timestamp;
}

function formatServerDate(timestamp) {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: EVENT_CONFIG.event.timezone,
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(timestamp));
}

function formatForHumans(timestamp) {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: EVENT_CONFIG.event.timezone,
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(new Date(timestamp));
}

// ---------------------------------------------------------------------------
// HTTP helpers / static files
// ---------------------------------------------------------------------------

function isMaintenanceAllowedPath(pathname) {
  // Keep the organizer dashboard and its assets available. No guest-facing
  // page, guest API, event asset, or public script is served in maintenance.
  if (pathname === '/admin' || pathname === '/admin/') return true;
  if (pathname === '/home' || pathname === '/home/') return true;
  if (pathname === '/styles.css') return true;
  if (pathname === '/home.css') return true;
  if (pathname === '/common.js') return true;
  if (pathname === '/admin.js') return true;
  if (pathname === '/maintenance.css') return true;
  if (pathname === '/assets/favicon.svg') return true;
  if (pathname === '/assets/robot.jpg') return true;
  if (pathname.startsWith('/assets/fonts/')) return true;
  if (pathname.startsWith('/api/admin/')) return true;
  return false;
}

function sendMaintenancePage(res) {
  const filePath = path.join(PUBLIC_DIR, 'maintenance.html');
  let html;
  try {
    html = fs.readFileSync(filePath);
  } catch {
    res.writeHead(503, {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'no-store',
      'Retry-After': '3600',
    });
    res.end(EVENT_CONFIG.maintenanceMessage || 'GMBA AI Series is closed for maintenance');
    return;
  }
  res.writeHead(503, {
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Length': html.length,
    'Cache-Control': 'no-store',
    'Retry-After': '3600',
    'X-Robots-Tag': 'noindex, nofollow',
  });
  res.end(html);
}

function setSecurityHeaders(res) {
  res.setHeader('Content-Security-Policy', [
    "default-src 'self'",
    "base-uri 'none'",
    "connect-src 'self'",
    "font-src 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    "img-src 'self' data:",
    "object-src 'none'",
    "script-src 'self'",
    "style-src 'self'",
  ].join('; '));
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  if (process.env.NODE_ENV === 'production') {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
}

function setApiHeaders(res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
}

function sendJson(res, status, data) {
  if (res.headersSent) return;
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}

function sendCsv(res) {
  const rows = stmt.all.all();
  const header = ['ticket_code', 'name', 'email', 'status', 'registered_at', 'updated_at', 'canceled_at', 'checked_in_at'];
  const lines = [header.join(',')];
  for (const row of rows) {
    lines.push([
      row.ticket_code,
      row.name,
      row.email,
      row.status,
      row.created_at,
      row.updated_at,
      row.canceled_at || '',
      row.checked_in_at || '',
    ].map(csvCell).join(','));
  }
  const body = `\ufeff${lines.join('\r\n')}\r\n`;
  const filename = `founders-table-guests-${new Date().toISOString().slice(0, 10)}.csv`;
  res.writeHead(200, {
    'Content-Type': 'text/csv; charset=utf-8',
    'Content-Disposition': `attachment; filename="${filename}"`,
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function csvCell(value) {
  let string = String(value);
  // Prevent spreadsheet formula injection from guest-supplied fields.
  if (/^[=+\-@\t\r]/.test(string)) string = `'${string}`;
  return /[",\r\n]/.test(string) ? `"${string.replace(/"/g, '""')}"` : string;
}

function sendIcs(res) {
  if (CANCELLED) {
    throw new ApiError(410, 'EVENT_CANCELLED', 'This event has been cancelled till further notice.');
  }
  const title = `${EVENT_CONFIG.series.name} — ${EVENT_CONFIG.event.shortTitle}`;
  const description = `${EVENT_CONFIG.event.description} Four GMBA student founders, 15–20 minutes each, followed by an open Q&A.`;
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Founders Table//RSVP//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    'UID:gmba-ai-talk-2026-12-14@tsinghua-sem.local',
    `DTSTAMP:${icsDate(Date.now())}`,
    `DTSTART:${icsDate(EVENT_START)}`,
    `DTEND:${icsDate(EVENT_END)}`,
    `SUMMARY:${icsEscape(title)}`,
    `DESCRIPTION:${icsEscape(description)}`,
    `LOCATION:${icsEscape(`${EVENT_CONFIG.event.venue}, ${EVENT_CONFIG.event.city}`)}`,
    'STATUS:CONFIRMED',
    'END:VEVENT',
    'END:VCALENDAR',
  ];
  const body = `${lines.join('\r\n')}\r\n`;
  res.writeHead(200, {
    'Content-Type': 'text/calendar; charset=utf-8',
    'Content-Disposition': 'attachment; filename="gmba-ai-talk-dec-14.ics"',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function icsDate(value) {
  const date = new Date(value);
  return `${date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z')}`;
}

function icsEscape(value) {
  return String(value)
    .replace(/\\/g, '\\\\')
    .replace(/\n/g, '\\n')
    .replace(/,/g, '\\,')
    .replace(/;/g, '\\;');
}

const MIME_TYPES = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.ico': 'image/x-icon',
  '.js': 'text/javascript; charset=utf-8',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
};

function serveStatic(req, res, url) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { Allow: 'GET, HEAD', 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Method not allowed');
    return;
  }

  let pathname;
  try {
    pathname = decodeURIComponent(url.pathname);
  } catch {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Bad request');
    return;
  }

  if (pathname === '/') pathname = '/index.html';
  else if (pathname === '/manage' || pathname === '/manage/') pathname = '/manage.html';
  else if (pathname === '/admin' || pathname === '/admin/') pathname = '/admin.html';
  else if (pathname === '/home' || pathname === '/home/') pathname = '/home.html';
  else if (pathname === '/recap' || pathname === '/recap/') pathname = '/recap.html';

  const filePath = path.resolve(PUBLIC_DIR, `.${pathname}`);
  if (!filePath.startsWith(`${PUBLIC_DIR}${path.sep}`)) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Forbidden');
    return;
  }

  let stats;
  try {
    stats = fs.statSync(filePath);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
    return;
  }
  if (!stats.isFile()) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
    return;
  }

  const extension = path.extname(filePath).toLowerCase();
  const contentType = MIME_TYPES[extension] || 'application/octet-stream';
  const isHtml = extension === '.html';
  const isAsset = extension === '.woff2' || extension === '.webp' || extension === '.svg';
  res.setHeader('Content-Type', contentType);
  res.setHeader('Content-Length', stats.size);
  res.setHeader('Cache-Control', isHtml ? 'no-cache' : (isAsset ? 'public, max-age=604800' : 'no-cache'));
  if (pathname === '/admin.html' || pathname === '/manage.html') {
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  }

  if (req.method === 'HEAD') {
    res.writeHead(200);
    res.end();
    return;
  }

  const stream = fs.createReadStream(filePath);
  stream.on('error', () => {
    if (!res.headersSent) {
      res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Could not read file');
    } else {
      res.destroy();
    }
  });
  res.writeHead(200);
  stream.pipe(res);
}

function loadEnv(file) {
  if (!fs.existsSync(file)) return;
  const contents = fs.readFileSync(file, 'utf8');
  for (const line of contents.split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (!match) continue;
    let value = match[2];
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (process.env[match[1]] === undefined) process.env[match[1]] = value;
  }
}
