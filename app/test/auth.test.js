'use strict';

/**
 * Organizer gate + class-only events.
 * Starts its own server (fresh DB) on port 4198.
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const PORT = 4198;
const BASE = `http://127.0.0.1:${PORT}`;
const DB = path.join('/tmp', `assembly-auth-test-${process.pid}.db`);
const ROOT = path.join(__dirname, '..');
const PASSCODE = 'gmba2026';

let server;
let cookie = '';

async function api(pathname, options = {}) {
  const res = await fetch(BASE + pathname, {
    redirect: 'manual',
    ...options,
    headers: { 'content-type': 'application/json', ...(options.headers || {}) },
  });
  const body = await res.json().catch(() => null);
  return { res, body };
}

async function login(passcode) {
  const res = await fetch(`${BASE}/api/studio/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ passcode }),
  });
  const setCookie = res.headers.get('set-cookie') || '';
  const body = await res.json().catch(() => null);
  return { res, body, cookie: setCookie.split(';')[0], setCookie };
}

before(async () => {
  server = spawn(process.execPath, ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1', ASSEMBLY_DB: DB },
    stdio: 'ignore',
  });
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    try {
      const { res } = await api('/api/health');
      if (res.ok) return;
    } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error('Auth test server did not start');
});

after(() => {
  if (server) server.kill('SIGTERM');
  for (const suffix of ['', '-wal', '-shm']) {
    try { fs.rmSync(DB + suffix, { force: true }); } catch { /* ignore */ }
  }
});

test('studio API is locked without an organizer session', async () => {
  const events = await api('/api/studio/events');
  assert.equal(events.res.status, 401);
  assert.equal(events.body.error, 'organizer_required');

  const activity = await api('/api/studio/activity');
  assert.equal(activity.res.status, 401);

  // A public hub-style endpoint must not be able to trigger Ada either.
  const brief = await api('/api/ai/brief', { method: 'POST', body: JSON.stringify({ prompt: 'engineering a test brief' }) });
  assert.equal(brief.res.status, 401);
  assert.equal(brief.body.error, 'organizer_required');

  const session = await api('/api/studio/session');
  assert.equal(session.res.status, 200);
  assert.equal(session.body.organizer, false);
});

test('public routes stay open without a session', async () => {
  const events = await api('/api/events');
  assert.equal(events.res.status, 200);
  assert.ok(events.body.events.some((e) => e.slug === 'founder-series-02'));
});

test('wrong passcode is rejected; right passcode unlocks Studio', async () => {
  const wrong = await login('definitely-not-it');
  assert.equal(wrong.res.status, 401);
  assert.equal(wrong.body.error, 'invalid_passcode');
  assert.equal(wrong.cookie, '');

  const right = await login(PASSCODE);
  assert.equal(right.res.status, 200);
  assert.equal(right.body.organizer, true);
  assert.match(right.setCookie, /HttpOnly/);
  assert.match(right.setCookie, /SameSite=Lax/);
  cookie = right.cookie;

  const events = await api('/api/studio/events', { headers: { cookie } });
  assert.equal(events.res.status, 200);
  assert.ok(Array.isArray(events.body.events));
});

test('logout invalidates the session', async () => {
  const before = await api('/api/studio/events', { headers: { cookie } });
  assert.equal(before.res.status, 200);

  const out = await api('/api/studio/logout', { method: 'POST', headers: { cookie } });
  assert.equal(out.res.status, 200, JSON.stringify(out.body));

  const after = await api('/api/studio/events', { headers: { cookie } });
  assert.equal(after.res.status, 401);
});

test('class-only event is hidden and RSVP is blocked for the public', async () => {
  const right = await login(PASSCODE);
  cookie = right.cookie;

  const created = await api('/api/studio/events', {
    headers: { cookie },
    method: 'POST',
    body: JSON.stringify({
      title: 'Private Study Group',
      startsAt: new Date(Date.now() + 7 * 864e5).toISOString(),
      endsAt: new Date(Date.now() + 7 * 864e5 + 7200e3).toISOString(),
      capacity: 12,
      isPrivate: true,
    }),
  });
  assert.equal(created.res.status, 201);
  assert.equal(created.body.event.isPrivate, true);
  const slug = created.body.event.slug;

  const publicList = await api('/api/events');
  assert.ok(!publicList.body.events.some((e) => e.slug === slug));

  const organizerList = await api('/api/studio/events', { headers: { cookie } });
  assert.ok(organizerList.body.events.some((e) => e.slug === slug));

  const publicGet = await api(`/api/events/${slug}`);
  assert.equal(publicGet.res.status, 404);

  const publicRsvp = await api(`/api/events/${slug}/rsvp`, {
    method: 'POST',
    body: JSON.stringify({ name: 'Curious Guest', email: 'curious@example.com' }),
  });
  assert.equal(publicRsvp.res.status, 403);
  assert.equal(publicRsvp.body.error, 'private_event');

  const organizerGet = await api(`/api/events/${slug}`, { headers: { cookie } });
  assert.equal(organizerGet.res.status, 200);

  const page = await fetch(`${BASE}/e/${slug}`, { redirect: 'manual' });
  assert.equal(page.status, 403);
  const pageText = await page.text();
  assert.match(pageText, /for the class/i);

  const recap = await fetch(`${BASE}/e/${slug}/recap`, { redirect: 'manual' });
  assert.equal(recap.status, 403);

  // Organizer can make it public again
  const updated = await api(`/api/studio/events/${slug}`, {
    headers: { cookie },
    method: 'PATCH',
    body: JSON.stringify({ is_private: 0 }),
  });
  assert.equal(updated.res.status, 200);
  assert.equal(updated.body.event.isPrivate, false);
  const nowPublic = await api(`/api/events/${slug}`);
  assert.equal(nowPublic.res.status, 200);
});

test('organizer can issue a fresh manage link for a guest; old link stops working', async () => {
  const guest = await api('/api/events/robotics-demo-night/rsvp', {
    method: 'POST',
    body: JSON.stringify({ name: 'Link Rotation', email: 'rotate@example.com' }),
  });
  assert.equal(guest.res.status, 202);
  const oldToken = guest.body.manageToken;

  const anon = await api('/api/studio/events/robotics-demo-night/guests/x/manage-link', { method: 'POST' });
  assert.equal(anon.res.status, 401);

  const authed = await login(PASSCODE);
  const list = await api('/api/studio/events/robotics-demo-night', { headers: { cookie: authed.cookie } });
  const found = list.body.guests.find((g) => g.email === 'rotate@example.com');
  assert.ok(found);

  const rotated = await api(`/api/studio/events/robotics-demo-night/guests/${found.id}/manage-link`, {
    method: 'POST',
    headers: { cookie: authed.cookie },
  });
  assert.equal(rotated.res.status, 200);
  const newToken = rotated.body.manageUrl.replace('/t/', '');
  assert.notEqual(newToken, oldToken);

  const oldLookup = await api(`/api/guest?token=${encodeURIComponent(oldToken)}`);
  assert.equal(oldLookup.res.status, 404);
  const newLookup = await api(`/api/guest?token=${encodeURIComponent(newToken)}`);
  assert.equal(newLookup.res.status, 200);
  assert.equal(newLookup.body.guest.email, 'rotate@example.com');
});

test('default passcode is flagged so the organizer knows to change it', async () => {
  const session = await api('/api/studio/session');
  assert.equal(session.body.passcodeIsDefault, true);
});
