'use strict';

/**
 * ASSEMBLY prototype server — zero npm dependencies.
 * Node >= 22.13 (node:sqlite). Run: node server.js
 */

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const {
  db, DB_PATH, nowIso, id, token, hashToken, ticketCode, logActivity,
  getEventBySlug, getEventById, listEvents, createEvent, findGuestByToken,
  serializeGuest, normalizeBeats, promoteWaitlist, deleteGuest, deleteEvent, createSession, getSession, deleteSession,
  setSetting, deleteSetting,
} = require('./db');
const { seed } = require('./seed');
const migrate = require('./migrate');
const ada = require('./ai');
const handover = require('./handover');

const PORT = Number(process.env.PORT || 4100);
const HOST = process.env.HOST || (process.env.NODE_ENV === 'production' ? '0.0.0.0' : '127.0.0.1');
const PUBLIC_DIR = path.join(__dirname, 'public');
const ROOT = path.join(__dirname, '..');

seed();

/* ------------------------------------------------------------------ helpers */

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
};

function securityHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(self), microphone=()');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; media-src 'self' blob:; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'",
  );
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(body),
  });
  res.end(body);
}

function sendError(res, status, code, message, extra = {}) {
  sendJson(res, status, { error: code, message, ...extra });
}

function readBody(req, limit = 64 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(Object.assign(new Error('Payload too large'), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(Object.assign(new Error('Invalid JSON'), { status: 400 }));
      }
    });
    req.on('error', reject);
  });
}

const rateBuckets = new Map();
function rateLimit(key, max = 30, windowMs = 60_000) {
  const now = Date.now();
  const bucket = rateBuckets.get(key) || [];
  const live = bucket.filter((t) => now - t < windowMs);
  if (live.length >= max) return false;
  live.push(now);
  rateBuckets.set(key, live);
  return true;
}

function clientIp(req) {
  return req.headers['x-forwarded-for']?.split(',')[0]?.trim() || req.socket.remoteAddress || 'unknown';
}

/* ------------------------------------------------------------ organizer gate */

const STUDIO_PASSCODE = process.env.STUDIO_PASSCODE || 'gmba2026';
const STUDIO_SESSION_HOURS = Number(process.env.STUDIO_SESSION_HOURS || 12);
const COOKIE_NAME = 'asm_studio';
const COOKIE_SECURE = process.env.COOKIE_SECURE === 'true' || process.env.NODE_ENV === 'production';

function parseCookies(header) {
  const out = {};
  for (const part of String(header || '').split(';')) {
    const index = part.indexOf('=');
    if (index < 0) continue;
    const key = part.slice(0, index).trim();
    if (key) out[key] = decodeURIComponent(part.slice(index + 1).trim());
  }
  return out;
}

function studioToken(req) {
  return parseCookies(req.headers.cookie)[COOKIE_NAME] || null;
}

function isOrganizer(req) {
  const raw = studioToken(req);
  if (!raw) return false;
  return Boolean(getSession(raw));
}

function requireOrganizer(req, res) {
  if (isOrganizer(req)) return true;
  sendError(res, 401, 'organizer_required', 'Organizer passcode required. Enter it in Studio to continue.');
  return false;
}

function cookieHeader(tokenValue, maxAgeSeconds) {
  const parts = [
    `${COOKIE_NAME}=${encodeURIComponent(tokenValue)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAgeSeconds}`,
  ];
  if (COOKIE_SECURE) parts.push('Secure');
  return parts.join('; ');
}

// The lock is shown on the public hub for organizers, but the passcode itself
// is never exposed through the API.
function studioLocked() {
  return true;
}

function auditAction(req, action, detail) {
  logActivity(null, action, { ...detail, ip: clientIp(req) });
}

function validEmail(value) {
  return typeof value === 'string' && value.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value);
}

function cleanName(value) {
  return String(value || '').replace(/\s+/g, ' ').trim().slice(0, 80);
}

function publicEventPayload(event) {
  return event;
}

function csvEscape(value) {
  const s = String(value ?? '');
  const safe = /^[=+\-@]/.test(s) ? `'${s}` : s;
  return `"${safe.replace(/"/g, '""')}"`;
}

function findEvent(idOrSlug) {
  return db.prepare('SELECT * FROM events WHERE id = ? OR slug = ?').get(idOrSlug, idOrSlug);
}

// A finished event (end time has passed, not a draft): only its recap may be
// edited. Details, status, dates and the guest list are locked.
function isPastEvent(row) {
  return Boolean(row) && row.status !== 'draft' && Date.now() > new Date(row.ends_at).getTime();
}

function lockedForGuest(guest) {
  return isPastEvent(db.prepare('SELECT * FROM events WHERE id = ?').get(guest.event_id));
}

function pastEventLocked(res) {
  return sendError(res, 409, 'past_event_locked', 'This event has finished. Its details and guest list are locked — only the recap can be edited.');
}

function trackView(eventId) {
  logActivity(eventId, 'page.view', {});
}

function studioStats(event) {
  const views = db.prepare("SELECT COUNT(*) AS n FROM activity WHERE event_id = ? AND type = 'page.view'").get(event.id).n;
  const rsvpEvents = db.prepare("SELECT COUNT(*) AS n FROM activity WHERE event_id = ? AND type IN ('rsvp.created','rsvp.waitlisted')").get(event.id).n;
  const recap = db.prepare('SELECT * FROM recaps WHERE event_id = ?').get(event.id);
  const conversion = views >= event.counts.confirmed && views > 0
    ? Math.round((event.counts.confirmed / views) * 1000) / 10
    : 0;
  const attendance = event.counts.confirmed
    ? Math.round((event.counts.checked_in / event.counts.confirmed) * 1000) / 10
    : 0;
  return {
    views,
    rsvpEvents: Math.max(rsvpEvents, event.counts.confirmed + event.counts.waitlisted),
    conversion,
    attendance,
    recap: recap ? {
      id: recap.id, status: recap.status, headline: recap.headline,
      model: recap.model, costUsd: recap.cost_usd, tokensIn: recap.tokens_in,
      tokensOut: recap.tokens_out, publishedAt: recap.published_at,
    } : null,
  };
}

/* --------------------------------------------------------------------- API */

const server = http.createServer(async (req, res) => {
  securityHeaders(res);
  let url;
  let pathname;
  // A malformed request-target (bad %-encoding) throws here; outside the
  // try below that would be an unhandled rejection and kill the process.
  try {
    url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    pathname = decodeURIComponent(url.pathname);
  } catch {
    return sendError(res, 400, 'bad_request', 'Malformed request URL');
  }

  try {
    if (url.pathname.startsWith('/api/')) {
      return await handleApi(req, res, url, pathname);
    }
    return servePage(req, res, pathname, url);
  } catch (error) {
    const status = error.status || 500;
    if (status >= 500) console.error('[assembly]', error);
    if (!res.headersSent) sendError(res, status, status >= 500 ? 'server_error' : 'bad_request', error.message);
    else res.end();
  }
});

async function handleApi(req, res, url, pathname) {
  const method = req.method;

  if (method === 'GET' && pathname === '/api/health') {
    return sendJson(res, 200, { ok: true, db: DB_PATH, ai: ada.getAiConfig().apiKey ? 'live' : 'simulated', time: nowIso() });
  }

  if (method === 'GET' && pathname === '/api/public/stats') {
    const events = db.prepare("SELECT COUNT(*) AS n FROM events WHERE status = 'published' AND is_private = 0").get().n;
    const guests = db.prepare(`SELECT COALESCE(SUM(1 + plus_ones), 0) AS n FROM guests g
      JOIN events e ON e.id = g.event_id WHERE g.status = 'confirmed' AND e.is_private = 0 AND e.status = 'published' AND e.is_sample = 0`).get().n;
    const cities = db.prepare("SELECT COUNT(DISTINCT city) AS n FROM events WHERE is_private = 0 AND status = 'published' AND is_sample = 0").get().n;
    const recaps = db.prepare(`SELECT COUNT(*) AS n FROM recaps r JOIN events e ON e.id = r.event_id
      WHERE r.status = 'published' AND e.is_private = 0 AND e.status = 'published' AND e.is_sample = 0`).get().n;
    return sendJson(res, 200, { events, guests, cities, recaps });
  }

  if (method === 'GET' && pathname === '/api/events') {
    const organizer = isOrganizer(req);
    const events = listEvents()
      .filter((e) => e.status !== 'archived')
      .filter((e) => !e.isPrivate || organizer)
      .map((e) => (e.isPrivate ? { ...e, private: true } : e));
    return sendJson(res, 200, { events });
  }

  const eventMatch = pathname.match(/^\/api\/events\/([a-z0-9-]+)$/);
  if (method === 'GET' && eventMatch) {
    const event = getEventBySlug(eventMatch[1]);
    if (!event || event.status === 'draft') return sendError(res, 404, 'not_found', 'Event not found');
    if (event.isPrivate && !isOrganizer(req)) {
      return sendError(res, 404, 'not_found', 'This event is private to the class. Ask an organizer for access.');
    }
    const recent = db.prepare("SELECT name, created_at FROM guests WHERE event_id = ? AND status = 'confirmed' ORDER BY created_at DESC LIMIT 8").all(event.id);
    const recentGuests = recent.map((g) => {
      const parts = g.name.trim().split(/\s+/);
      return parts.length > 1 ? `${parts[0]} ${parts[parts.length - 1][0]}.` : parts[0];
    });
    return sendJson(res, 200, { event: { ...publicEventPayload(event), recentGuests } });
  }

  const publicRecapMatch = pathname.match(/^\/api\/events\/([a-z0-9-]+)\/recap$/);
  if (method === 'GET' && publicRecapMatch) {
    const event = getEventBySlug(publicRecapMatch[1]);
    if (!event || event.status === 'draft') return sendError(res, 404, 'not_found', 'Event not found');
    if (event.isPrivate && !isOrganizer(req)) {
      return sendError(res, 404, 'not_found', 'This recap is private to the class.');
    }
    const recap = db.prepare('SELECT * FROM recaps WHERE event_id = ?').get(event.id);
    if (!recap || recap.status !== 'published') return sendError(res, 404, 'no_recap', 'No published recap for this event yet.');
    const full = {
      id: recap.id,
      headline: recap.headline,
      dek: recap.dek,
      summary: recap.summary,
      keywords: JSON.parse(recap.keywords_json || '[]'),
      quotes: JSON.parse(recap.quotes_json || '[]'),
      takeaways: JSON.parse(recap.takeaways_json || '[]'),
      photos: JSON.parse(recap.photos_json || '[]'),
      model: recap.model,
      tokensIn: recap.tokens_in,
      tokensOut: recap.tokens_out,
      costUsd: recap.cost_usd,
      publishedAt: recap.published_at,
    };
    return sendJson(res, 200, { event, recap: full });
  }

  const rsvpMatch = pathname.match(/^\/api\/events\/([a-z0-9-]+)\/rsvp$/);
  if (method === 'POST' && rsvpMatch) {
    return createRsvp(req, res, rsvpMatch[1]);
  }

  if (method === 'GET' && pathname === '/api/guest') {
    const raw = url.searchParams.get('token') || '';
    const row = findGuestByToken(raw);
    if (!row) return sendError(res, 404, 'not_found', 'That manage link is not valid.');
    const event = getEventById(row.event_id);
    return sendJson(res, 200, { guest: serializeGuest(row, event), event });
  }

  if (method === 'POST' && pathname === '/api/guest/cancel') {
    const body = await readBody(req);
    const row = findGuestByToken(body.token);
    if (!row) return sendError(res, 404, 'not_found', 'That manage link is not valid.');
    const event = getEventById(row.event_id);
    if (row.status === 'canceled') return sendJson(res, 200, { guest: serializeGuest(row, event), event });
    if (event.state === 'past' || event.state === 'closed') {
      return sendError(res, 409, 'closed', 'Registration is closed, so this seat can no longer be released online.');
    }
    db.prepare("UPDATE guests SET status='canceled', canceled_at=?, updated_at=? WHERE id=?")
      .run(nowIso(), nowIso(), row.id);
    const promoted = promoteWaitlist(row.event_id);
    logActivity(row.event_id, 'rsvp.canceled', { guestId: row.id });
    const refreshed = db.prepare('SELECT * FROM guests WHERE id = ?').get(row.id);
    return sendJson(res, 200, {
      guest: serializeGuest(refreshed, getEventById(row.event_id)),
      event: getEventById(row.event_id),
      promoted: promoted ? { name: promoted.name } : null,
    });
  }

  if (method === 'POST' && pathname === '/api/guest/restore') {
    const body = await readBody(req);
    const row = findGuestByToken(body.token);
    if (!row) return sendError(res, 404, 'not_found', 'That manage link is not valid.');
    const event = getEventById(row.event_id);
    if (row.status !== 'canceled') return sendJson(res, 200, { guest: serializeGuest(row, event), event });
    if (!['open', 'full'].includes(event.state)) {
      return sendError(res, 409, 'closed', 'This event is no longer accepting changes.');
    }
    if (event.seatsLeft <= 0) {
      return sendError(res, 409, 'full', 'Every seat is taken right now. Join the waitlist instead?');
    }
    db.prepare("UPDATE guests SET status='confirmed', canceled_at=NULL, updated_at=? WHERE id=?")
      .run(nowIso(), row.id);
    logActivity(row.event_id, 'rsvp.restored', { guestId: row.id });
    return sendJson(res, 200, { guest: serializeGuest(db.prepare('SELECT * FROM guests WHERE id=?').get(row.id), getEventById(row.event_id)), event: getEventById(row.event_id) });
  }

  if (method === 'GET' && pathname === '/api/studio/session') {
    const organizer = isOrganizer(req);
    const row = organizer ? getSession(studioToken(req)) : null;
    return sendJson(res, 200, {
      organizer,
      expiresAt: row ? row.expires_at : null,
      passcodeIsDefault: STUDIO_PASSCODE === 'gmba2026',
    });
  }

  if (method === 'POST' && pathname === '/api/studio/login') {
    const body = await readBody(req);
    if (!rateLimit(`studio-login:${clientIp(req)}`, 6, 600_000)) {
      return sendError(res, 429, 'rate_limited', 'Too many attempts. Try again in a few minutes.');
    }
    const passcode = String(body.passcode || '').trim();
    const a = Buffer.from(hashToken(passcode));
    const b = Buffer.from(hashToken(STUDIO_PASSCODE));
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return sendError(res, 401, 'invalid_passcode', 'That passcode is not right. Ask the organizer who set it up.');
    }
    const session = createSession(STUDIO_SESSION_HOURS * 3600 * 1000);
    res.setHeader('set-cookie', cookieHeader(session.token, STUDIO_SESSION_HOURS * 3600));
    auditAction(req, 'studio.login', {});
    return sendJson(res, 200, { organizer: true, expiresAt: session.expiresAt });
  }

  if (method === 'POST' && pathname === '/api/studio/logout') {
    const raw = studioToken(req);
    if (raw) deleteSession(raw);
    res.setHeader('set-cookie', cookieHeader('', 0));
    return sendJson(res, 200, { organizer: false });
  }

  // Everything below is organizer-only. Public routes above remain open.
  if (url.pathname.startsWith('/api/studio/') || url.pathname === '/api/ai/brief' || url.pathname === '/api/ai/evening') {
    if (!requireOrganizer(req, res)) return undefined;
  }

  // Ada AI provider settings (organizer only; the key is write-only).
  if (method === 'GET' && pathname === '/api/studio/ai') {
    return sendJson(res, 200, { ai: ada.publicAiConfig() });
  }

  if ((method === 'POST' || method === 'PATCH') && pathname === '/api/studio/ai') {
    const body = await readBody(req);
    if (body.endpoint !== undefined) {
      const raw = String(body.endpoint || '').trim();
      if (!raw) {
        deleteSetting('ai_endpoint');
      } else {
        const normalized = ada.normalizeEndpoint(raw);
        if (!normalized) {
          return sendError(res, 400, 'invalid_endpoint', 'Enter a valid HTTPS endpoint URL (http is allowed only for localhost).');
        }
        setSetting('ai_endpoint', normalized);
      }
    }
    if (body.model !== undefined) {
      const model = String(body.model || '').trim().slice(0, 80);
      if (model) setSetting('ai_model', model);
      else deleteSetting('ai_model');
    }
    if (body.clearApiKey === true) {
      deleteSetting('ai_api_key');
    } else if (typeof body.apiKey === 'string' && body.apiKey.trim()) {
      setSetting('ai_api_key', body.apiKey.trim().slice(0, 500));
    }
    auditAction(req, 'ai.settings_updated', {});
    return sendJson(res, 200, { ai: ada.publicAiConfig() });
  }

  if (method === 'GET' && pathname === '/api/studio/events') {
    const events = db.prepare('SELECT * FROM events ORDER BY starts_at DESC').all()
      .map((row) => getEventById(row.id, { includePrivate: true }))
      .map((event) => ({ ...event, stats: studioStats(event) }));
    return sendJson(res, 200, { events, org: db.prepare('SELECT * FROM orgs LIMIT 1').get() });
  }

  if (method === 'POST' && pathname === '/api/studio/events') {
    const body = await readBody(req);
    const org = db.prepare('SELECT * FROM orgs LIMIT 1').get();
    const event = createEvent(body, org.id);
    return sendJson(res, 201, { event });
  }

  const studioEventMatch = pathname.match(/^\/api\/studio\/events\/([a-z0-9-]+)$/);
  if (method === 'GET' && studioEventMatch) {
    const row = findEvent(studioEventMatch[1]);
    if (!row) return sendError(res, 404, 'not_found', 'Event not found');
    const event = getEventById(row.id, { includePrivate: true });
    const guests = db.prepare('SELECT * FROM guests WHERE event_id = ? ORDER BY created_at DESC').all(row.id)
      .map((g) => serializeGuest(g, event));
    const recap = db.prepare('SELECT * FROM recaps WHERE event_id = ?').get(row.id);
    const activity = db.prepare('SELECT * FROM activity WHERE event_id = ? ORDER BY id DESC LIMIT 12').all(row.id);
    return sendJson(res, 200, {
      event, guests, activity,
      stats: studioStats(event),
      recap: recap ? { ...recap, keywords: JSON.parse(recap.keywords_json || '[]'), quotes: JSON.parse(recap.quotes_json || '[]'), takeaways: JSON.parse(recap.takeaways_json || '[]'), photos: JSON.parse(recap.photos_json || '[]') } : null,
    });
  }

  if (method === 'PATCH' && studioEventMatch) {
    const body = await readBody(req);
    const row = findEvent(studioEventMatch[1]);
    if (!row) return sendError(res, 404, 'not_found', 'Event not found');
    if (isPastEvent(row)) return pastEventLocked(res);
    const allowed = ['title', 'subtitle', 'description', 'venue', 'city', 'capacity', 'status', 'starts_at', 'ends_at', 'rsvp_open_at', 'rsvp_close_at', 'hero_line', 'story_title', 'cover_url', 'theme', 'is_private', 'is_sample', 'external_url'];
    const sets = [];
    const values = [];
    for (const key of allowed) {
      if (body[key] !== undefined) { sets.push(`${key} = ?`); values.push(body[key]); }
    }
    if (body.storyBeats !== undefined) {
      sets.push('story_beats_json = ?');
      values.push(JSON.stringify(normalizeBeats(body.storyBeats)));
    }
    if (!sets.length) return sendError(res, 400, 'no_fields', 'Nothing to update');
    sets.push('updated_at = ?'); values.push(nowIso(), row.id);
    db.prepare(`UPDATE events SET ${sets.join(', ')} WHERE id = ?`).run(...values);
    return sendJson(res, 200, { event: getEventById(row.id, { includePrivate: true }) });
  }

  // Permanent removal: the event, its guests, tickets, recap and activity go.
  if (method === 'DELETE' && studioEventMatch) {
    const row = findEvent(studioEventMatch[1]);
    if (!row) return sendError(res, 404, 'not_found', 'Event not found');
    deleteEvent(row.id);
    auditAction(req, 'event.deleted', { title: row.title, slug: row.slug });
    return sendJson(res, 200, { ok: true, deleted: row.slug });
  }

  const recoverLinkMatch = pathname.match(/^\/api\/studio\/events\/([a-z0-9-]+)\/guests\/([a-z0-9_]+)\/manage-link$/);
  if (method === 'POST' && recoverLinkMatch) {
    const guest = db.prepare('SELECT * FROM guests WHERE id = ? AND event_id = (SELECT id FROM events WHERE slug = ? OR id = ?)')
      .get(recoverLinkMatch[2], recoverLinkMatch[1], recoverLinkMatch[1]);
    if (!guest) return sendError(res, 404, 'not_found', 'Guest not found');
    if (lockedForGuest(guest)) return pastEventLocked(res);
    // Rotate the token so the previous link stops working. The organizer can
    // then resend the new private link (WeChat, email, or read it aloud).
    const raw = token();
    db.prepare('UPDATE guests SET manage_token_hash = ?, updated_at = ? WHERE id = ?').run(hashToken(raw), nowIso(), guest.id);
    logActivity(guest.event_id, 'guest.link_rotated', { guestId: guest.id });
    return sendJson(res, 200, { manageUrl: `/t/${raw}`, absoluteUrl: `${req.headers.origin || ''}/t/${raw}`, guestName: guest.name });
  }

  const studioGuestMatch = pathname.match(/^\/api\/studio\/guests\/([a-z0-9_]+)$/);
  if (method === 'PATCH' && studioGuestMatch) {
    const body = await readBody(req);
    const guest = db.prepare('SELECT * FROM guests WHERE id = ?').get(studioGuestMatch[1]);
    if (!guest) return sendError(res, 404, 'not_found', 'Guest not found');
    if (lockedForGuest(guest)) return pastEventLocked(res);
    const name = cleanName(body.name);
    if (name.length < 2) return sendError(res, 400, 'invalid_name', 'Please enter a full name.');
    db.prepare('UPDATE guests SET name = ?, updated_at = ? WHERE id = ?').run(name, nowIso(), guest.id);
    return sendJson(res, 200, { guest: serializeGuest(db.prepare('SELECT * FROM guests WHERE id = ?').get(guest.id), getEventById(guest.event_id)) });
  }

  if (method === 'DELETE' && studioGuestMatch) {
    const guest = db.prepare('SELECT * FROM guests WHERE id = ?').get(studioGuestMatch[1]);
    if (!guest) return sendError(res, 404, 'not_found', 'Guest not found');
    if (lockedForGuest(guest)) return pastEventLocked(res);
    deleteGuest(guest.id);
    logActivity(guest.event_id, 'guest.deleted', { guestId: guest.id });
    return sendJson(res, 200, { ok: true, deleted: guest.id });
  }

  const checkinMatch = pathname.match(/^\/api\/studio\/guests\/([a-z0-9_]+)\/checkin$/);
  if (method === 'POST' && checkinMatch) {
    const body = await readBody(req);
    const guest = db.prepare('SELECT * FROM guests WHERE id = ?').get(checkinMatch[1]);
    if (!guest) return sendError(res, 404, 'not_found', 'Guest not found');
    if (lockedForGuest(guest)) return pastEventLocked(res);
    const checkedIn = body.checkedIn !== false;
    db.prepare('UPDATE guests SET checked_in_at = ?, updated_at = ? WHERE id = ?')
      .run(checkedIn ? nowIso() : null, nowIso(), guest.id);
    logActivity(guest.event_id, checkedIn ? 'guest.checked_in' : 'guest.checkin_undone', { guestId: guest.id });
    return sendJson(res, 200, { guest: serializeGuest(db.prepare('SELECT * FROM guests WHERE id=?').get(guest.id), getEventById(guest.event_id)) });
  }

  const exportMatch = pathname.match(/^\/api\/studio\/events\/([a-z0-9-]+)\/export\.csv$/);
  if (method === 'GET' && exportMatch) {
    const row = findEvent(exportMatch[1]);
    if (!row) return sendError(res, 404, 'not_found', 'Event not found');
    const guests = db.prepare('SELECT * FROM guests WHERE event_id = ? ORDER BY created_at ASC').all(row.id);
    const lines = ['ticket_code,name,email,status,plus_ones,checked_in_at,created_at,canceled_at'];
    for (const g of guests) {
      lines.push([g.ticket_code, g.name, g.email, g.status, g.plus_ones, g.checked_in_at || '', g.created_at, g.canceled_at || ''].map(csvEscape).join(','));
    }
    const body = `\uFEFF${lines.join('\r\n')}\r\n`;
    res.writeHead(200, {
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': `attachment; filename="${row.slug}-guests.csv"`,
      'cache-control': 'no-store',
    });
    return res.end(body);
  }

  // The running deployment as a zip: app + guides, never the database.
  if (method === 'GET' && pathname === '/api/studio/handover.zip') {
    const pkg = handover.build();
    res.writeHead(200, {
      'content-type': 'application/zip',
      'content-disposition': `attachment; filename="${pkg.name}"`,
      'cache-control': 'no-store',
      'content-length': pkg.data.length,
    });
    auditAction(req, 'handover.downloaded', { files: pkg.files });
    return res.end(pkg.data);
  }

  if (method === 'POST' && pathname === '/api/ai/recap') {
    const body = await readBody(req);
    if (!body.eventId) return sendError(res, 400, 'missing_event', 'eventId is required');
    if (!rateLimit(`recap:${clientIp(req)}`, 12)) return sendError(res, 429, 'rate_limited', 'Give Ada a minute.');
    const out = await ada.generateRecap({ eventId: body.eventId, notes: String(body.notes || '').slice(0, 20000) });
    return sendJson(res, 200, out);
  }

  if (method === 'POST' && pathname === '/api/ai/evening') {
    const body = await readBody(req);
    if (!body.eventId) return sendError(res, 400, 'missing_event', 'eventId is required');
    if (!rateLimit(`evening:${clientIp(req)}`, 20)) return sendError(res, 429, 'rate_limited', 'Give Ada a minute.');
    const row = findEvent(body.eventId);
    if (!row) return sendError(res, 404, 'not_found', 'Event not found');
    if (isPastEvent(row)) return pastEventLocked(res);
    const event = getEventById(row.id, { includePrivate: true });
    const out = await ada.generateEvening({ event, notes: String(body.notes || '').slice(0, 4000) });
    return sendJson(res, 200, out);
  }

  if (method === 'POST' && pathname === '/api/ai/brief') {
    const body = await readBody(req);
    const prompt = String(body.prompt || '').trim();
    if (prompt.length < 8) return sendError(res, 400, 'too_short', 'Give Ada a little more to work with.');
    if (!rateLimit(`brief:${clientIp(req)}`, 20)) return sendError(res, 429, 'rate_limited', 'Give Ada a minute.');
    const out = await ada.generateBrief({ prompt: prompt.slice(0, 1200), kind: String(body.kind || 'gathering') });
    return sendJson(res, 200, out);
  }

  const publishMatch = pathname.match(/^\/api\/studio\/events\/([a-z0-9-]+)\/recap\/(publish|unpublish)$/);
  if (method === 'POST' && publishMatch) {
    const row = findEvent(publishMatch[1]);
    if (!row) return sendError(res, 404, 'not_found', 'Event not found');
    const recap = db.prepare('SELECT * FROM recaps WHERE event_id = ?').get(row.id);
    if (!recap) return sendError(res, 404, 'no_recap', 'Generate a recap first.');
    const publish = publishMatch[2] === 'publish';
    db.prepare('UPDATE recaps SET status=?, published_at=?, updated_at=? WHERE id=?')
      .run(publish ? 'published' : 'draft', publish ? nowIso() : null, nowIso(), recap.id);
    logActivity(row.id, publish ? 'recap.published' : 'recap.unpublished', {});
    return sendJson(res, 200, { ok: true, status: publish ? 'published' : 'draft' });
  }

  if (method === 'GET' && pathname === '/api/studio/migration') {
    const live = migrate.readLegacyDb();
    return sendJson(res, 200, {
      latest: migrate.latestReport(),
      columns: migrate.COLUMN_MAP,
      legacy: {
        path: path.relative(ROOT, migrate.LEGACY_DB),
        rows: live.rows.length,
        available: !live.missing,
        config: migrate.readLegacyConfig(),
      },
      fixtureRows: migrate.readFixture().rows.length,
      targets: db.prepare("SELECT id, slug, title FROM events WHERE legacy_id IS NULL ORDER BY starts_at DESC").all(),
    });
  }

  if (method === 'POST' && pathname === '/api/studio/migrate') {
    const body = await readBody(req);
    const source = body.source === 'live' ? migrate.readLegacyDb() : migrate.readFixture();
    const target = findEvent(body.eventId || 'founder-series-01');
    if (!target) return sendError(res, 404, 'no_target', 'Pick a target event first.');
    const report = migrate.importRows(target.id, source.rows, {
      source: source.source,
      sourcePath: source.sourcePath,
      dryRun: body.dryRun === true,
    });
    return sendJson(res, 200, { report, event: getEventById(target.id) });
  }

  if (method === 'GET' && pathname === '/api/studio/activity') {
    const rows = db.prepare('SELECT * FROM activity ORDER BY id DESC LIMIT 40').all();
    return sendJson(res, 200, { activity: rows });
  }

  return sendError(res, 404, 'not_found', 'Unknown endpoint');
}

async function createRsvp(req, res, slug) {
  if (!rateLimit(`rsvp:${clientIp(req)}`, 20)) {
    return sendError(res, 429, 'rate_limited', 'Too many attempts. Try again in a minute.');
  }
  const body = await readBody(req);
  const event = getEventBySlug(slug, { includePrivate: true });
  if (!event || event.status === 'draft') return sendError(res, 404, 'not_found', 'Event not found');
  if (event.isPrivate && !isOrganizer(req)) {
    return sendError(res, 403, 'private_event', 'This event is private to the class. RSVP is only open to organizers with access.');
  }

  if (event.externalUrl) {
    return sendError(res, 409, 'external_event', 'Registration for this event is handled on its own page.', {
      externalUrl: event.externalUrl,
    });
  }

  if (['upcoming', 'closed', 'past', 'archived'].includes(event.state)) {
    const message = event.state === 'upcoming'
      ? 'Registration has not opened yet.'
      : 'Registration is closed for this event.';
    return sendError(res, 409, 'not_open', message);
  }

  const name = cleanName(body.name);
  const email = String(body.email || '').trim().toLowerCase();
  if (name.length < 2) return sendError(res, 400, 'invalid_name', 'Please enter your full name.');
  if (!validEmail(email)) return sendError(res, 400, 'invalid_email', 'That email does not look right.');

  const existing = db.prepare('SELECT * FROM guests WHERE event_id = ? AND email = ?').get(event.id, email);
  if (existing && existing.status !== 'canceled') {
    return sendError(res, 409, 'already_registered', 'This email already has a seat. Use your manage link to make changes.', {
      status: existing.status,
    });
  }

  const plusOnes = Math.max(0, Math.min(3, Number(body.plusOnes) || 0));
  const answers = {};
  for (const q of event.questions) {
    if (q && q.id) answers[q.id] = String(body.answers?.[q.id] ?? '').slice(0, 500);
    if (q?.required && !answers[q.id]) {
      return sendError(res, 400, 'missing_answer', q.label || 'Please answer the question.');
    }
  }

  const seatsNeeded = 1 + plusOnes;
  const full = event.seatsLeft < seatsNeeded;
  const status = full || event.rsvpMode === 'approval' ? 'waitlisted' : 'confirmed';
  const rawToken = token();

  db.exec('BEGIN IMMEDIATE');
  try {
    let guestId;
    if (existing) {
      guestId = existing.id;
      db.prepare(`UPDATE guests SET name=?, status=?, plus_ones=?, answers_json=?, canceled_at=NULL,
        manage_token_hash=?, updated_at=? WHERE id=?`)
        .run(name, status, plusOnes, JSON.stringify(answers), hashToken(rawToken), nowIso(), guestId);
    } else {
      guestId = id('gst');
      const code = ticketCode(event.kind === 'lunch' ? 'FT' : 'ASM');
      db.prepare(`INSERT INTO guests (id, event_id, ticket_code, name, email, status, plus_ones,
        manage_token_hash, answers_json, source, created_at, updated_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`)
        .run(guestId, event.id, code, name, email, status, plusOnes, hashToken(rawToken),
          JSON.stringify(answers), body.source === 'legacy' ? 'legacy' : 'direct', nowIso(), nowIso());
    }
    db.exec('COMMIT');
    logActivity(event.id, status === 'confirmed' ? 'rsvp.created' : 'rsvp.waitlisted', { guestId });
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }

  const guest = serializeGuest(db.prepare('SELECT * FROM guests WHERE event_id = ? AND email = ?').get(event.id, email), getEventById(event.id));
  const waitlistPosition = status === 'waitlisted'
    ? db.prepare("SELECT COUNT(*) AS n FROM guests WHERE event_id = ? AND status = 'waitlisted'").get(event.id).n
    : 0;
  return sendJson(res, status === 'confirmed' ? 201 : 202, {
    guest,
    manageToken: rawToken,
    manageUrl: `/t/${rawToken}`,
    waitlisted: status !== 'confirmed',
    waitlistPosition,
    event: getEventById(event.id),
  });
}

/* ------------------------------------------------------------------- pages */

function servePage(req, res, pathname, url) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { allow: 'GET, HEAD' });
    return res.end();
  }
  const segments = pathname.split('/').filter(Boolean);

  if (pathname === '/' || pathname === '/pricing' || pathname === '/product') {
    return sendFile(res, path.join(PUBLIC_DIR, 'index.html'));
  }
  if (pathname === '/studio' || pathname === '/studio/import') {
    return sendFile(res, path.join(PUBLIC_DIR, 'studio.html'));
  }
  if (segments[0] === 'e' && segments[1] && !segments[2]) {
    const event = getEventBySlug(segments[1]);
    if (!event || event.status === 'draft') return notFound(res);
    if (event.isPrivate && !isOrganizer(req)) return privateGate(res);
    if (event.externalUrl) {
      res.writeHead(302, { Location: event.externalUrl });
      return res.end();
    }
    trackView(event.id);
    return sendFile(res, path.join(PUBLIC_DIR, 'event.html'));
  }
  if (segments[0] === 'e' && segments[1] && segments[2] === 'recap') {
    const event = getEventBySlug(segments[1]);
    if (!event || event.status === 'draft') return notFound(res);
    if (event.isPrivate && !isOrganizer(req)) return privateGate(res);
    return sendFile(res, path.join(PUBLIC_DIR, 'recap.html'));
  }
  if (segments[0] === 't' && segments[1]) {
    return sendFile(res, path.join(PUBLIC_DIR, 'ticket.html'));
  }

  const safe = path.normalize(pathname).replace(/^(\.\.[/\\])+/, '');
  const file = path.join(PUBLIC_DIR, safe);
  if (!file.startsWith(PUBLIC_DIR)) return notFound(res);
  if (fs.existsSync(file) && fs.statSync(file).isFile()) return sendFile(res, file);
  return notFound(res);
}

function privateGate(res) {
  res.writeHead(403, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
  res.end(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Class only — Assembly</title>
<style>body{background:#050814;color:#f6efe2;font-family:"Helvetica Neue",Arial,sans-serif;display:grid;place-items:center;min-height:100vh;margin:0;padding:24px;text-align:center}
main{max-width:520px}p.eyebrow{font-family:"Courier New",monospace;font-size:10px;letter-spacing:.22em;color:#e6c57e;text-transform:uppercase}
h1{font-family:Georgia,serif;font-weight:400;font-size:44px;line-height:1.02;margin:14px 0 16px}
p.lede{color:#a7adc2;font-size:15px;line-height:1.6;margin:0 0 26px}
a.btn{display:inline-block;background:#e6c57e;color:#17120a;border-radius:999px;padding:13px 24px;text-decoration:none;font-weight:600;font-size:14px}
a.link{display:block;margin-top:18px;color:#8b93ad;font-size:12px;text-decoration:underline}</style>
<main><p class="eyebrow">GMBA 2026 · class only</p><h1>This room is for the class.</h1>
<p class="lede">Private class event. Organizers can open it after entering the Studio passcode.</p>
<a class="btn" href="/studio">Enter Studio passcode →</a><a class="link" href="/">Back to the class hub</a></main></html>`);
}

function sendFile(res, file) {
  const ext = path.extname(file).toLowerCase();
  const stat = fs.statSync(file);
  // Images and fonts can be cached; HTML, JS and CSS are revalidated so UI
  // updates show up on the next normal reload instead of an hour later.
  const longLived = ['.woff2', '.jpg', '.jpeg', '.png', '.webp', '.svg', '.ico'].includes(ext)
    || file.includes(`${path.sep}vendor${path.sep}`);
  res.writeHead(200, {
    'content-type': MIME[ext] || 'application/octet-stream',
    'content-length': stat.size,
    'cache-control': longLived ? 'public, max-age=604800' : 'no-cache',
  });
  fs.createReadStream(file).pipe(res);
}

function notFound(res) {
  res.writeHead(404, { 'content-type': 'text/html; charset=utf-8' });
  res.end(`<!doctype html><meta charset="utf-8"><title>Not found — Assembly</title>
  <style>body{background:#0b0b0c;color:#f4f0e8;font-family:ui-sans-serif,system-ui;display:grid;place-items:center;height:100vh;margin:0}a{color:#dfff4f}</style>
  <main><p style="font-family:monospace;font-size:12px;letter-spacing:.2em;color:#8b8b86">ASSEMBLY / 404</p>
  <h1 style="font-size:clamp(2rem,6vw,4rem);margin:.2em 0">This room is empty.</h1>
  <p>The page you asked for is not here. <a href="/">Back to the landing page</a> or <a href="/studio">open Studio</a>.</p></main>`);
}

server.listen(PORT, HOST, () => {
  console.log(`\n  ASSEMBLY prototype  →  http://${HOST}:${PORT}`);
  console.log(`  Studio              →  http://${HOST}:${PORT}/studio`);
  console.log(`  Demo event          →  http://${HOST}:${PORT}/e/founder-series-02`);
  const aiConfig = ada.getAiConfig();
  console.log(`  Ada mode            →  ${aiConfig.apiKey ? `live (${aiConfig.model})` : 'simulated (add an API key in Studio → Settings, or set OPENAI_API_KEY)'}`);
  console.log(`  DB                  →  ${DB_PATH}\n`);
});
