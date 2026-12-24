'use strict';

/**
 * Handover package download + malformed-URL resilience.
 * Starts its own server (fresh DB) on port 4197.
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const PORT = 4197;
const BASE = `http://127.0.0.1:${PORT}`;
const DB = path.join('/tmp', `assembly-handover-test-${process.pid}.db`);
const ROOT = path.join(__dirname, '..');
const PASSCODE = 'gmba2026';

let server;
let cookie = '';

function rawGet(pathname) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: PORT, path: pathname, method: 'GET' }, (res) => {
      let body = '';
      res.on('data', (chunk) => { body += chunk; });
      res.on('end', () => resolve({ status: res.statusCode, body }));
    });
    req.on('error', reject);
    req.end();
  });
}

// Minimal zip reader: central directory → local headers → (inflate) content.
function readZip(buffer) {
  const eocd = buffer.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  assert.ok(eocd >= 0, 'zip end-of-central-directory record found');
  const count = buffer.readUInt16LE(eocd + 10);
  const cdOffset = buffer.readUInt32LE(eocd + 16);
  const entries = new Map();
  let p = cdOffset;
  for (let i = 0; i < count; i += 1) {
    assert.equal(buffer.readUInt32LE(p), 0x02014b50);
    const method = buffer.readUInt16LE(p + 10);
    const compSize = buffer.readUInt32LE(p + 20);
    const uncompSize = buffer.readUInt32LE(p + 24);
    const nameLen = buffer.readUInt16LE(p + 28);
    const extraLen = buffer.readUInt16LE(p + 30);
    const commentLen = buffer.readUInt16LE(p + 32);
    const externalAttrs = buffer.readUInt32LE(p + 38);
    const localOffset = buffer.readUInt32LE(p + 42);
    const name = buffer.subarray(p + 46, p + 46 + nameLen).toString('utf8');
    const localNameLen = buffer.readUInt16LE(localOffset + 26);
    const localExtraLen = buffer.readUInt16LE(localOffset + 28);
    const start = localOffset + 30 + localNameLen + localExtraLen;
    const data = buffer.subarray(start, start + compSize);
    const content = method === 8 ? zlib.inflateRawSync(data) : Buffer.from(data);
    assert.equal(content.length, uncompSize, `${name}: uncompressed size matches`);
    entries.set(name, { content, mode: (externalAttrs >>> 16) & 0o777 });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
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
      const res = await fetch(`${BASE}/api/health`);
      if (res.ok) return;
    } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error('Handover test server did not start');
});

after(() => {
  if (server) server.kill('SIGTERM');
  for (const suffix of ['', '-wal', '-shm']) {
    try { fs.rmSync(DB + suffix, { force: true }); } catch { /* ignore */ }
  }
});

test('malformed URL is rejected without crashing the server', async () => {
  const bad = await rawGet('/%E0%A4%A');
  assert.equal(bad.status, 400);
  const health = await fetch(`${BASE}/api/health`);
  assert.equal(health.status, 200);
  assert.equal((await health.json()).ok, true);
});

test('handover zip is organizer-only', async () => {
  const res = await fetch(`${BASE}/api/studio/handover.zip`, { redirect: 'manual' });
  assert.equal(res.status, 401);
  assert.equal((await res.json()).error, 'organizer_required');
});

test('organizer downloads a valid zip of the app and guides, without runtime data', async () => {
  const login = await fetch(`${BASE}/api/studio/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ passcode: PASSCODE }),
  });
  assert.equal(login.status, 200);
  cookie = (login.headers.get('set-cookie') || '').split(';')[0];

  const res = await fetch(`${BASE}/api/studio/handover.zip`, { headers: { cookie } });
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type') || '', /application\/zip/);
  assert.match(res.headers.get('content-disposition') || '', /attachment; filename="assembly-gmba2026-handover-\d{4}-\d{2}-\d{2}\.zip"/);
  const zip = Buffer.from(await res.arrayBuffer());
  assert.ok(zip.length > 10_000_000, 'package carries the screenshots and photos');

  const entries = readZip(zip);
  const names = [...entries.keys()];
  assert.ok(names.every((n) => n.startsWith('assembly-gmba2026/')), 'single top-level folder');
  for (const expected of [
    'assembly-gmba2026/README.md',
    'assembly-gmba2026/package.json',
    'assembly-gmba2026/railway.json',
    'assembly-gmba2026/.nvmrc',
    'assembly-gmba2026/docs/DEPLOYMENT.md',
    'assembly-gmba2026/docs/USER-MANUAL.md',
    'assembly-gmba2026/app/package.json',
    'assembly-gmba2026/app/server.js',
    'assembly-gmba2026/app/handover.js',
    'assembly-gmba2026/app/test/handover.test.js',
    'assembly-gmba2026/app/public/index.html',
    'assembly-gmba2026/app/public/assets/js/studio.js',
    'assembly-gmba2026/app/public/assets/fonts/fraunces-normal.woff2',
  ]) {
    assert.ok(entries.has(expected), `${expected} is in the zip`);
  }

  // Runtime data and machine junk never travel.
  for (const name of names) {
    assert.ok(!/(^|\/)(\.data|\.git|node_modules)\//.test(name), `${name}: no runtime data`);
    assert.ok(!/\.(db|sqlite|log|zip)$/i.test(name), `${name}: no database or log files`);
    assert.ok(!/(^|\/)\.env/.test(name), `${name}: no env files`);
    assert.ok(!name.endsWith('.DS_Store'), `${name}: no .DS_Store`);
  }

  // The manifest is always the standalone package one, even when a deployment
  // wraps the package in a launcher with its own root package.json.
  const manifest = JSON.parse(entries.get('assembly-gmba2026/package.json').content.toString('utf8'));
  assert.equal(manifest.name, 'assembly-gmba2026');
  assert.equal(manifest.scripts.start, 'node app/server.js');
  assert.equal(manifest.scripts.test, 'npm --prefix app test');

  // Content matches the source tree byte for byte, with portable file modes.
  const pkgOnDisk = fs.readFileSync(path.join(ROOT, 'public', 'index.html'));
  assert.deepEqual(entries.get('assembly-gmba2026/app/public/index.html').content, pkgOnDisk);
  const serverSource = fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8');
  assert.equal(entries.get('assembly-gmba2026/app/server.js').content.toString('utf8'), serverSource);
  assert.equal(entries.get('assembly-gmba2026/app/server.js').mode, 0o644);
});
