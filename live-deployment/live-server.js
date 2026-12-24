#!/usr/bin/env node
'use strict';

/**
 * Live launcher for the single Railway service (founders-table, volume /data).
 *
 *   /                    → Assembly (new class event hub)        :4100
 *   /founders-table/*    → Founder's Table v1 RSVP app            :3100
 *   /ai-talk/*           → GMBA AI Talk sub-app (unchanged URL)   :3001
 *   /studio, /e/*, /t/*  → Assembly
 *
 * Legacy root paths of the v1 app (/manage, /admin, /lunch, /recap) redirect
 * to /founders-table/... so old manage links keep working.
 *
 * Each app keeps its own SQLite file on the same mounted volume:
 *   /data/assembly.db  /data/registrations.db  /data/ai-talk.db
 *
 * Zero npm dependencies. Node >= 22.13.
 */

const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');

const ROOT = __dirname;
const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '0.0.0.0';
const DATA_DIR = process.env.DATA_DIR || process.env.RAILWAY_VOLUME_MOUNT_PATH || '/data';
const BASE = '/founders-table';
const AI_TALK = '/ai-talk';

const ASSEMBLY_PORT = Number(process.env.ASSEMBLY_INTERNAL_PORT) || 4100;
const V1_PORT = Number(process.env.V1_INTERNAL_PORT) || 3100;
const AI_TALK_PORT = Number(process.env.AI_TALK_INTERNAL_PORT) || 3001;

const LEGACY_PATHS = ['/manage', '/admin', '/lunch', '/recap'];
let stopping = false;
const children = [];

/* ------------------------------------------------------------- launcher */

function shutdown(code) {
  if (stopping) return;
  stopping = true;
  try { server.close(); } catch { /* not listening */ }
  for (const child of children) {
    if (!child.killed) child.kill('SIGTERM');
  }
  setTimeout(() => {
    for (const child of children) {
      if (!child.killed) child.kill('SIGKILL');
    }
    process.exit(code);
  }, 4000).unref();
}

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => shutdown(0));
}

function startChild(name, file, cwd, env) {
  const child = spawn(process.execPath, [file], {
    cwd,
    env: { ...process.env, ...env },
    stdio: 'inherit',
  });
  children.push(child);
  child.on('exit', (code, signal) => {
    if (stopping) return;
    console.error(`[live] ${name} exited unexpectedly (${signal || code})`);
    shutdown(1);
  });
  child.on('error', (error) => {
    if (stopping) return;
    console.error(`[live] ${name} failed to start: ${error.message}`);
    shutdown(1);
  });
  return child;
}

function startApps() {
  fs.mkdirSync(DATA_DIR, { recursive: true });

  startChild('assembly', 'server.js', path.join(ROOT, 'app'), {
    PORT: String(ASSEMBLY_PORT),
    HOST: '127.0.0.1',
    NODE_ENV: 'production',
    ASSEMBLY_DB: process.env.ASSEMBLY_DB || path.join(DATA_DIR, 'assembly.db'),
    COOKIE_SECURE: process.env.COOKIE_SECURE || 'true',
  });

  startChild('founders-table', 'server.js', path.join(ROOT, 'founders-table'), {
    PORT: String(V1_PORT),
    HOST: '127.0.0.1',
    NODE_ENV: process.env.NODE_ENV || 'production',
    BASE_PATH: BASE,
    DB_PATH: process.env.DB_PATH || path.join(DATA_DIR, 'registrations.db'),
    COOKIE_SECURE: process.env.COOKIE_SECURE || 'true',
    TRUST_PROXY: 'true',
  });

  const aiEnv = {
    PORT: String(AI_TALK_PORT),
    HOST: '127.0.0.1',
    NODE_ENV: process.env.NODE_ENV || 'production',
    BASE_PATH: AI_TALK,
    COOKIE_NAME: 'ft_ai_admin',
    COOKIE_PATH: AI_TALK,
    DB_PATH: process.env.AI_TALK_DB_PATH || path.join(DATA_DIR, 'ai-talk.db'),
    COOKIE_SECURE: process.env.COOKIE_SECURE || 'true',
    TRUST_PROXY: 'true',
    ADMIN_PASSWORD: process.env.AI_TALK_ADMIN_PASSWORD || process.env.ADMIN_PASSWORD,
    SESSION_SECRET: process.env.AI_TALK_SESSION_SECRET || process.env.SESSION_SECRET,
  };
  for (const key of ['EVENT_OPEN_AT', 'EVENT_CLOSE_AT', 'CAPACITY']) {
    if (!Object.prototype.hasOwnProperty.call(process.env, `AI_TALK_${key}`)) delete aiEnv[key];
  }
  if (process.env.AI_TALK_EVENT_OPEN_AT) aiEnv.EVENT_OPEN_AT = process.env.AI_TALK_EVENT_OPEN_AT;
  if (process.env.AI_TALK_EVENT_CLOSE_AT) aiEnv.EVENT_CLOSE_AT = process.env.AI_TALK_EVENT_CLOSE_AT;
  if (process.env.AI_TALK_CAPACITY) aiEnv.CAPACITY = process.env.AI_TALK_CAPACITY;
  startChild('ai-talk', 'server.js', path.join(ROOT, 'founders-table', 'ai-talk'), aiEnv);
}

/* --------------------------------------------------------------- router */

function proxy(req, res, port, label) {
  const headers = { ...req.headers };
  headers['x-forwarded-host'] = req.headers.host || '';
  headers['x-forwarded-proto'] = req.headers['x-forwarded-proto'] || 'https';
  headers['x-forwarded-for'] = req.headers['x-forwarded-for'] || req.socket.remoteAddress || '';

  const upstream = http.request({
    host: '127.0.0.1',
    port,
    method: req.method,
    path: req.url,
    headers,
    timeout: 60_000,
  }, (up) => {
    res.writeHead(up.statusCode || 502, up.headers);
    up.pipe(res);
  });

  upstream.on('timeout', () => upstream.destroy(new Error('upstream timeout')));
  upstream.on('error', (error) => {
    console.error(`[live] ${label} proxy:`, error.message);
    if (!res.headersSent) {
      res.writeHead(502, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' });
      res.end('That page is waking up. Please try again in a moment.');
    } else {
      res.destroy();
    }
  });
  req.on('aborted', () => upstream.destroy());
  req.pipe(upstream);
}

const server = http.createServer((req, res) => {
  let url;
  try {
    url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  } catch {
    res.writeHead(400, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('Bad request');
    return;
  }
  const pathname = url.pathname;

  if (pathname === '/__ops/backup') return serveOpsBackup(req, res, url);

  if (pathname === AI_TALK || pathname.startsWith(`${AI_TALK}/`)) {
    return proxy(req, res, AI_TALK_PORT, 'ai-talk');
  }
  if (pathname === BASE || pathname.startsWith(`${BASE}/`)) {
    return proxy(req, res, V1_PORT, 'founders-table');
  }
  if (LEGACY_PATHS.some((p) => pathname === p || pathname.startsWith(`${p}/`))) {
    res.writeHead(req.method === 'GET' || req.method === 'HEAD' ? 302 : 307, {
      Location: `${BASE}${pathname}${url.search}`,
    });
    return res.end();
  }
  return proxy(req, res, ASSEMBLY_PORT, 'assembly');
});

/* ------------------------------------------------------ ops: volume backup */

function walk(dir, prefix, out) {
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) walk(full, `${prefix}${entry.name}/`, out);
    else if (entry.isFile()) out.push({ name: `${prefix}${entry.name}`, file: full });
  }
  return out;
}

// Consistent snapshot of a live SQLite database (WAL included) via VACUUM INTO;
// falls back to a raw copy (with -wal/-shm sidecars) if that fails.
function snapshotDb(file, dest) {
  try {
    const { DatabaseSync } = require('node:sqlite');
    const db = new DatabaseSync(file);
    try {
      db.exec(`VACUUM INTO '${dest.replace(/'/g, "''")}'`);
    } finally {
      try { db.close(); } catch { /* ignore */ }
    }
    return null; // snapshot written
  } catch {
    return ['', '-wal', '-shm'].filter((suffix) => fs.existsSync(file + suffix));
  }
}

function zipFiles(entries) {
  const chunks = [];
  const directory = [];
  let offset = 0;
  for (const { name, data } of entries) {
    const nameBytes = Buffer.from(name, 'utf8');
    const packed = zlib.deflateRawSync(data, { level: 6 });
    const deflate = packed.length < data.length;
    const body = deflate ? packed : data;
    const crc = zlib.crc32(data);
    const now = new Date();
    const time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
    const date = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(deflate ? 8 : 0, 8);
    local.writeUInt16LE(time, 10);
    local.writeUInt16LE(date, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(0x0314, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(deflate ? 8 : 0, 10);
    central.writeUInt16LE(time, 12);
    central.writeUInt16LE(date, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(body.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt32LE((0o100644 << 16) >>> 0, 38);
    central.writeUInt32LE(offset, 42);

    chunks.push(local, nameBytes, body);
    directory.push(central, nameBytes);
    offset += local.length + nameBytes.length + body.length;
  }
  const central = Buffer.concat(directory);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(central.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...chunks, central, end]);
}

function serveOpsBackup(req, res, url) {
  const expected = process.env.OPS_BACKUP_TOKEN || '';
  const given = url.searchParams.get('token') || req.headers['x-ops-token'] || '';
  const ok = expected.length >= 16 && given.length === expected.length
    && crypto.timingSafeEqual(Buffer.from(given), Buffer.from(expected));
  if (!ok) {
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('Not found');
    return;
  }
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'assembly-backup-'));
  try {
    const entries = [];
    for (const { name, file } of walk(DATA_DIR, '', [])) {
      const lower = name.toLowerCase();
      if (lower.endsWith('-wal') || lower.endsWith('-shm')) continue;
      if (lower.endsWith('.db')) {
        const dest = path.join(tmp, `${entries.length}.db`);
        const raw = snapshotDb(file, dest);
        if (raw) {
          for (const suffix of raw) entries.push({ name: name + suffix, data: fs.readFileSync(file + suffix) });
        } else {
          entries.push({ name, data: fs.readFileSync(dest) });
        }
      } else {
        entries.push({ name, data: fs.readFileSync(file) });
      }
    }
    const zip = zipFiles(entries);
    const stamp = new Date().toISOString().slice(0, 10);
    res.writeHead(200, {
      'content-type': 'application/zip',
      'content-disposition': `attachment; filename="railway-volume-${stamp}.zip"`,
      'cache-control': 'no-store',
      'content-length': zip.length,
    });
    res.end(zip);
  } catch (error) {
    console.error('[live] backup failed:', error);
    if (!res.headersSent) {
      res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' });
      res.end(`Backup failed: ${error.message}`);
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

/* --------------------------------------------------------------- startup */

startApps();

server.listen(PORT, HOST, () => {
  console.log('');
  console.log('  Assembly live bundle');
  console.log(`  Listening        http://${HOST}:${PORT}`);
  console.log(`  /                → Assembly (internal :${ASSEMBLY_PORT})`);
  console.log(`  ${BASE}/    → Founder's Table v1 (internal :${V1_PORT})`);
  console.log(`  ${AI_TALK}/       → AI Talk (internal :${AI_TALK_PORT})`);
  console.log(`  Volume           ${DATA_DIR}`);
  console.log('');
});
