'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const PORT = 4199;
const BASE = `http://127.0.0.1:${PORT}`;
const DB = path.join('/tmp', `assembly-test-${process.pid}.db`);
const ROOT = path.join(__dirname, '..');

let server;

let organizerCookie = '';

async function api(pathname, options = {}) {
  const res = await fetch(BASE + pathname, {
    headers: {
      'content-type': 'application/json',
      ...(organizerCookie ? { cookie: organizerCookie } : {}),
      ...(options.headers || {}),
    },
    ...options,
  });
  const body = await res.json().catch(() => null);
  return { res, body };
}

async function signInAsOrganizer() {
  const res = await fetch(`${BASE}/api/studio/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ passcode: 'gmba2026' }),
  });
  if (!res.ok) throw new Error('Could not sign in as organizer');
  organizerCookie = (res.headers.get('set-cookie') || '').split(';')[0];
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
      if (res.ok) { await signInAsOrganizer(); return; }
    } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error('Prototype server did not start');
});

after(() => {
  if (server) server.kill('SIGTERM');
  for (const suffix of ['', '-wal', '-shm']) {
    try { fs.rmSync(DB + suffix, { force: true }); } catch { /* ignore */ }
  }
});

test('health and seed data', async () => {
  const { res, body } = await api('/api/health');
  assert.equal(res.status, 200);
  assert.equal(body.ok, true);
  const events = await api('/api/events');
  assert.equal(events.res.status, 200);
  const slugs = events.body.events.map((e) => e.slug);
  assert.ok(slugs.includes('founder-series-02'));
  assert.ok(!slugs.includes('founder-series-03'), 'drafts stay private');
  const open = events.body.events.find((e) => e.slug === 'founder-series-02');
  assert.equal(open.state, 'open');
  assert.equal(open.counts.confirmed, 9);
});

test('RSVP lifecycle: create, duplicate, cancel, restore', async () => {
  const email = `lifecycle.${Date.now()}@example.com`;
  const created = await api('/api/events/founder-series-02/rsvp', {
    method: 'POST',
    body: JSON.stringify({ name: 'Lifecycle Guest', email, answers: { building: 'A test rig' } }),
  });
  assert.equal(created.res.status, 201);
  assert.equal(created.body.waitlisted, false);
  assert.match(created.body.guest.ticketCode, /^ASM-/);
  const token = created.body.manageToken;

  const duplicate = await api('/api/events/founder-series-02/rsvp', {
    method: 'POST',
    body: JSON.stringify({ name: 'Lifecycle Guest', email }),
  });
  assert.equal(duplicate.res.status, 409);
  assert.equal(duplicate.body.error, 'already_registered');

  const byToken = await api(`/api/guest?token=${encodeURIComponent(token)}`);
  assert.equal(byToken.res.status, 200);
  assert.equal(byToken.body.guest.name, 'Lifecycle Guest');

  const canceled = await api('/api/guest/cancel', {
    method: 'POST',
    body: JSON.stringify({ token }),
  });
  assert.equal(canceled.res.status, 200);
  assert.equal(canceled.body.guest.status, 'canceled');

  const restored = await api('/api/guest/restore', {
    method: 'POST',
    body: JSON.stringify({ token }),
  });
  assert.equal(restored.res.status, 200);
  assert.equal(restored.body.guest.status, 'confirmed');
});

test('capacity and waitlist on a full room', async () => {
  const full = await api('/api/events/robotics-demo-night');
  assert.equal(full.body.event.state, 'full');
  const email = `waitlist.${Date.now()}@example.com`;
  const joined = await api('/api/events/robotics-demo-night/rsvp', {
    method: 'POST',
    body: JSON.stringify({ name: 'Waitlist Guest', email }),
  });
  assert.equal(joined.res.status, 202);
  assert.equal(joined.body.waitlisted, true);
  assert.equal(joined.body.guest.status, 'waitlisted');
});

test('published recap is complete', async () => {
  const { res, body } = await api('/api/events/founder-series-01/recap');
  assert.equal(res.status, 200);
  assert.equal(body.recap.keywords.length, 3);
  assert.equal(body.recap.quotes.length, 7);
  assert.equal(body.recap.photos.length, 6);
  assert.equal(body.recap.status, undefined);
  assert.ok(body.recap.summary.length > 100);
});

test('v1 migration is idempotent and verifies links', async () => {
  const { res, body } = await api('/api/studio/migrate', {
    method: 'POST',
    body: JSON.stringify({ source: 'fixture', eventId: 'founder-series-01', dryRun: true }),
  });
  assert.equal(res.status, 200);
  assert.equal(body.report.rowsRead, 12);
  assert.equal(body.report.imported, 0);
  assert.equal(body.report.skippedDuplicates, 12);
  assert.equal(body.report.verified.ticketCodes, 12);
  assert.equal(body.report.verified.manageLinks, 12);
});

test('event creation publishes a page', async () => {
  const title = `Test Room ${Date.now()}`;
  const { res, body } = await api('/api/studio/events', {
    method: 'POST',
    body: JSON.stringify({
      title,
      startsAt: '2027-02-01T18:30:00+08:00',
      endsAt: '2027-02-01T21:00:00+08:00',
      capacity: 12,
      venue: 'Test Hall',
      city: 'Beijing',
    }),
  });
  assert.equal(res.status, 201);
  assert.equal(body.event.title, title);
  assert.equal(body.event.status, 'published');
  const page = await api(`/api/events/${body.event.slug}`);
  assert.equal(page.res.status, 200);
  assert.equal(page.body.event.capacity, 12);
});

test('check-in toggles and is reflected in counts', async () => {
  const event = await api('/api/studio/events/founder-series-02');
  const guest = event.body.guests.find((g) => g.status === 'confirmed');
  assert.ok(guest);
  const checked = await api(`/api/studio/guests/${guest.id}/checkin`, {
    method: 'POST',
    body: JSON.stringify({ checkedIn: true }),
  });
  assert.equal(checked.res.status, 200);
  assert.ok(checked.body.guest.checkedInAt);
  const refreshed = await api('/api/studio/events/founder-series-02');
  assert.ok(refreshed.body.event.counts.checked_in >= 1);
});

test('an external-link past event redirects its page, closes Assembly RSVP and can have its dates edited', async () => {
  const title = `External Event ${Date.now()}`;
  const created = await api('/api/studio/events', {
    method: 'POST',
    body: JSON.stringify({
      title,
      startsAt: '2027-06-01T18:30:00+08:00',
      endsAt: '2027-06-01T21:00:00+08:00',
      capacity: 30,
    }),
  });
  assert.equal(created.res.status, 201);
  const slug = created.body.event.slug;

  const patched = await api(`/api/studio/events/${slug}`, {
    method: 'PATCH',
    body: JSON.stringify({
      starts_at: '2020-01-01T10:00:00.000Z',
      ends_at: '2020-01-01T12:00:00.000Z',
      external_url: '/ai-talk/',
    }),
  });
  assert.equal(patched.res.status, 200);
  assert.equal(patched.body.event.externalUrl, '/ai-talk/');
  assert.equal(patched.body.event.state, 'past');

  const page = await fetch(`${BASE}/e/${slug}`, { redirect: 'manual' });
  assert.equal(page.status, 302);
  assert.equal(page.headers.get('location'), '/ai-talk/');

  const rsvp = await api(`/api/events/${slug}/rsvp`, {
    method: 'POST',
    body: JSON.stringify({ name: 'External Guest', email: 'external@example.com' }),
  });
  assert.equal(rsvp.res.status, 409);
  assert.equal(rsvp.body.error, 'external_event');

  const listed = await api('/api/events');
  assert.equal(listed.body.events.find((e) => e.slug === slug).externalUrl, '/ai-talk/');
});

test('organizer can permanently delete an event with its guests and recap', async () => {
  const title = `Delete Me ${Date.now()}`;
  const created = await api('/api/studio/events', {
    method: 'POST',
    body: JSON.stringify({
      title,
      startsAt: '2027-07-01T18:30:00+08:00',
      endsAt: '2027-07-01T21:00:00+08:00',
      capacity: 5,
    }),
  });
  assert.equal(created.res.status, 201);
  const slug = created.body.event.slug;

  const rsvp = await api(`/api/events/${slug}/rsvp`, {
    method: 'POST',
    body: JSON.stringify({ name: 'Soon Deleted', email: 'delete-me@example.com' }),
  });
  assert.equal(rsvp.res.status, 201);
  const manageToken = rsvp.body.manageToken;

  const anon = await fetch(`${BASE}/api/studio/events/${slug}`, { method: 'DELETE' });
  assert.equal(anon.status, 401);

  const deleted = await api(`/api/studio/events/${slug}`, { method: 'DELETE' });
  assert.equal(deleted.res.status, 200);
  assert.equal(deleted.body.ok, true);

  const gone = await api(`/api/studio/events/${slug}`);
  assert.equal(gone.res.status, 404);
  const publicGone = await api(`/api/events/${slug}`);
  assert.equal(publicGone.res.status, 404);
  const guestGone = await api(`/api/guest?token=${encodeURIComponent(manageToken)}`);
  assert.equal(guestGone.res.status, 404);
  const again = await api(`/api/studio/events/${slug}`, { method: 'DELETE' });
  assert.equal(again.res.status, 404);
});

test('organizer can remove a guest and mark an event as a sample', async () => {
  const before = await api('/api/public/stats');
  const flagged = await api('/api/studio/events/robotics-demo-night', {
    method: 'PATCH',
    body: JSON.stringify({ is_sample: 1 }),
  });
  assert.equal(flagged.res.status, 200);
  assert.equal(flagged.body.event.isSample, true);
  const after = await api('/api/public/stats');
  assert.equal(after.body.guests, before.body.guests - 8, 'sample guests are excluded from the public guest count');

  const list = await api('/api/studio/events/founder-series-02');
  const guest = list.body.guests[0];
  const anon = await fetch(`${BASE}/api/studio/guests/${guest.id}`, { method: 'DELETE' });
  assert.equal(anon.status, 401);
  const removed = await api(`/api/studio/guests/${guest.id}`, { method: 'DELETE' });
  assert.equal(removed.res.status, 200);
  const remaining = await api('/api/studio/events/founder-series-02');
  assert.ok(!remaining.body.guests.some((g) => g.id === guest.id));
});

test('the evening section is editable per event and Ada can draft it', async () => {
  const created = await api('/api/studio/events', {
    method: 'POST',
    body: JSON.stringify({
      title: `Evening Section ${Date.now()}`,
      startsAt: '2027-09-01T18:30:00+08:00',
      endsAt: '2027-09-01T21:00:00+08:00',
      capacity: 20,
    }),
  });
  assert.equal(created.res.status, 201);
  const slug = created.body.event.slug;
  assert.equal(created.body.event.storyTitle, null);
  assert.deepEqual(created.body.event.storyBeats, []);

  const beats = [
    { title: 'One', body: 'First beat' },
    { title: 'Two', body: 'Second beat' },
    { title: 'Three', body: 'Third beat' },
  ];
  const patched = await api(`/api/studio/events/${slug}`, {
    method: 'PATCH',
    body: JSON.stringify({ story_title: 'A table, not a panel.', storyBeats: beats }),
  });
  assert.equal(patched.res.status, 200);
  assert.equal(patched.body.event.storyTitle, 'A table, not a panel.');
  assert.deepEqual(patched.body.event.storyBeats, beats);
  const pub = await api(`/api/events/${slug}`);
  assert.equal(pub.body.event.storyTitle, 'A table, not a panel.');
  assert.equal(pub.body.event.storyBeats[1].body, 'Second beat');

  const anon = await fetch(`${BASE}/api/ai/evening`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ eventId: slug }),
  });
  assert.equal(anon.status, 401);

  const draft = await api('/api/ai/evening', {
    method: 'POST',
    body: JSON.stringify({ eventId: slug, notes: 'A relaxed dinner for the class' }),
  });
  assert.equal(draft.res.status, 200);
  assert.equal(typeof draft.body.story.heading, 'string');
  assert.equal(draft.body.story.beats.length, 3);
  assert.ok(draft.body.story.beats.every((beat) => beat.title && beat.body));
  assert.equal(draft.body.meta.mode, 'simulated');
});

test('past events lock details and guest edits while the recap stays available', async () => {
  const created = await api('/api/studio/events', {
    method: 'POST',
    body: JSON.stringify({
      title: `Past Lock ${Date.now()}`,
      startsAt: '2027-08-01T18:30:00+08:00',
      endsAt: '2027-08-01T21:00:00+08:00',
      capacity: 10,
    }),
  });
  assert.equal(created.res.status, 201);
  const slug = created.body.event.slug;
  const rsvp = await api(`/api/events/${slug}/rsvp`, {
    method: 'POST',
    body: JSON.stringify({ name: 'Past Guest', email: 'past-guest@example.com' }),
  });
  assert.equal(rsvp.res.status, 201);
  const guestId = rsvp.body.guest.id;

  // Moving the event into the past is allowed while it is still upcoming.
  const past = await api(`/api/studio/events/${slug}`, {
    method: 'PATCH',
    body: JSON.stringify({ starts_at: '2020-01-01T10:00:00.000Z', ends_at: '2020-01-01T12:00:00.000Z' }),
  });
  assert.equal(past.res.status, 200);
  assert.equal(past.body.event.state, 'past');

  const edit = await api(`/api/studio/events/${slug}`, { method: 'PATCH', body: JSON.stringify({ title: 'Changed' }) });
  assert.equal(edit.res.status, 409);
  assert.equal(edit.body.error, 'past_event_locked');

  const removeGuest = await api(`/api/studio/guests/${guestId}`, { method: 'DELETE' });
  assert.equal(removeGuest.res.status, 409);
  assert.equal(removeGuest.body.error, 'past_event_locked');

  const renameGuest = await api(`/api/studio/guests/${guestId}`, { method: 'PATCH', body: JSON.stringify({ name: 'Renamed' }) });
  assert.equal(renameGuest.res.status, 409);

  const checkin = await api(`/api/studio/guests/${guestId}/checkin`, { method: 'POST', body: JSON.stringify({ checkedIn: true }) });
  assert.equal(checkin.res.status, 409);

  const manage = await api(`/api/studio/events/${slug}/guests/${guestId}/manage-link`, { method: 'POST' });
  assert.equal(manage.res.status, 409);

  const eveningDraft = await api('/api/ai/evening', { method: 'POST', body: JSON.stringify({ eventId: slug }) });
  assert.equal(eveningDraft.res.status, 409);

  // Recap routes are not locked (404 here only because no recap exists yet).
  const recap = await api(`/api/studio/events/${slug}/recap/unpublish`, { method: 'POST' });
  assert.equal(recap.res.status, 404);
});

test('CSV export is well formed', async () => {
  const res = await fetch(BASE + '/api/studio/events/founder-series-01/export.csv', { headers: { cookie: organizerCookie } });
  assert.equal(res.status, 200);
  const text = await res.text();
  const lines = text.trim().split(/\r?\n/);
  assert.equal(lines[0].replace(/^\uFEFF/, ''), 'ticket_code,name,email,status,plus_ones,checked_in_at,created_at,canceled_at');
  assert.ok(lines.length >= 13);
});

test('AI settings are organizer-only, the key is never returned, and live drafts use the saved endpoint', async () => {
  const anonGet = await fetch(`${BASE}/api/studio/ai`);
  assert.equal(anonGet.status, 401);
  const anonPost = await fetch(`${BASE}/api/studio/ai`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{}',
  });
  assert.equal(anonPost.status, 401);

  const bad = await api('/api/studio/ai', { method: 'POST', body: JSON.stringify({ endpoint: 'ftp://example.com' }) });
  assert.equal(bad.res.status, 400);
  assert.equal(bad.body.error, 'invalid_endpoint');

  let seenAuth = '';
  let seenModel = '';
  const mock = http.createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      seenAuth = req.headers.authorization || '';
      try { seenModel = JSON.parse(body).model; } catch { /* ignore */ }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({
        choices: [{
          message: {
            content: JSON.stringify({
              heading: 'From the test model.',
              beats: [
                { title: 'Live one', body: 'First live beat' },
                { title: 'Live two', body: 'Second live beat' },
                { title: 'Live three', body: 'Third live beat' },
              ],
            }),
          },
        }],
        usage: { prompt_tokens: 12, completion_tokens: 34 },
      }));
    });
  });
  await new Promise((resolve) => mock.listen(4195, '127.0.0.1', resolve));
  try {
    const saved = await api('/api/studio/ai', {
      method: 'POST',
      body: JSON.stringify({
        endpoint: 'http://127.0.0.1:4195/v1',
        model: 'test-model',
        apiKey: 'sk-test-secret-123',
      }),
    });
    assert.equal(saved.res.status, 200);
    assert.equal(saved.body.ai.configured, true);
    assert.equal(saved.body.ai.source, 'settings');
    assert.equal(saved.body.ai.endpoint, 'http://127.0.0.1:4195/v1/chat/completions');
    assert.equal(saved.body.ai.model, 'test-model');
    assert.ok(!JSON.stringify(saved.body).includes('sk-test-secret-123'), 'API key never returned');

    const health = await api('/api/health');
    assert.equal(health.body.ai, 'live');

    const draft = await api('/api/ai/evening', {
      method: 'POST',
      body: JSON.stringify({ eventId: 'robotics-demo-night' }),
    });
    assert.equal(draft.res.status, 200);
    assert.equal(draft.body.meta.mode, 'live');
    assert.equal(draft.body.story.heading, 'From the test model.');
    assert.equal(seenAuth, 'Bearer sk-test-secret-123');
    assert.equal(seenModel, 'test-model');
  } finally {
    await new Promise((resolve) => mock.close(resolve));
    const cleared = await api('/api/studio/ai', {
      method: 'POST',
      body: JSON.stringify({ clearApiKey: true, endpoint: '', model: '' }),
    });
    assert.equal(cleared.res.status, 200);
    assert.equal(cleared.body.ai.configured, false);
    assert.equal(cleared.body.ai.source, 'none');
  }
});
