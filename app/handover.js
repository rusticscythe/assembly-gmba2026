'use strict';

/**
 * Handover package — a zip of this deployment: the app, its guides and the
 * deployment steps, exactly as this site is running them. An organizer
 * downloads it from Studio to pass the class tool on, or to redeploy it
 * somewhere else.
 *
 * Zero npm dependencies, so the zip writer lives here (deflate + store).
 * Runtime data is never included: no database, backups, logs, sessions,
 * .env files, git history or node_modules.
 */

const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const FOLDER = 'assembly-gmba2026';
const HERE = __dirname;
const PACKAGE_ROOT = path.join(HERE, '..');

// The standalone package manifest. A deployment may wrap the package in its
// own root package.json (a different launcher), so the zip always carries this
// one instead of whatever package.json sits at the wrapper's root.
const HANDOVER_PACKAGE_JSON = `${JSON.stringify({
  name: 'assembly-gmba2026',
  version: '1.0.0',
  private: true,
  description: 'Assembly — GMBA 2026 class event hub. Handover package: deploy this folder, the app lives in app/.',
  main: 'app/server.js',
  scripts: { start: 'node app/server.js', test: 'npm --prefix app test' },
  engines: { node: '>=22.13.0' },
  license: 'UNLICENSED',
}, null, 2)}\n`;

// Handover layout: README, docs and screenshots beside app/. When only app/
// was deployed on its own, the package is simply what sits in this folder.
const packaged = path.resolve(PACKAGE_ROOT, 'app') === path.resolve(HERE)
  && fs.existsSync(path.join(PACKAGE_ROOT, 'docs', 'DEPLOYMENT.md'));

const SKIP_DIRS = new Set(['.git', '.data', 'node_modules']);
const SKIP_FILE = (name) => name === '.DS_Store'
  || name.startsWith('.env')
  || /\.(log|zip)$/i.test(name)
  || /\.(db|sqlite)(-wal|-shm|-journal|\.backup-.*)?$/i.test(name);
const MAX_FILES = 5000;
const MAX_BYTES = 256 * 1024 * 1024;
// Already compressed: storing them as-is builds the zip faster, no larger.
const STORE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.woff2']);

function collect(dir, prefix, out) {
  const entries = fs.readdirSync(dir, { withFileTypes: true })
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isSymbolicLink()) continue; // never follow a link out of the tree
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) collect(full, `${prefix}${entry.name}/`, out);
    } else if (entry.isFile() && !SKIP_FILE(entry.name)) {
      out.push({ name: `${prefix}${entry.name}`, file: full });
    }
  }
  return out;
}

function listFiles() {
  const files = [];
  if (packaged) {
    for (const name of ['README.md', 'railway.json', '.nvmrc', 'docs', 'screenshots', 'app']) {
      const full = path.join(PACKAGE_ROOT, name);
      if (!fs.existsSync(full)) continue;
      if (fs.statSync(full).isDirectory()) collect(full, `${FOLDER}/${name}/`, files);
      else files.push({ name: `${FOLDER}/${name}`, file: full });
    }
    files.push({ name: `${FOLDER}/package.json`, data: Buffer.from(HANDOVER_PACKAGE_JSON, 'utf8') });
  } else if (path.dirname(HERE) !== HERE && fs.existsSync(path.join(HERE, 'server.js'))) {
    collect(HERE, `${FOLDER}/`, files);
  }
  return files;
}

function dosDateTime(mtime) {
  const d = new Date(mtime);
  return {
    time: (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1),
    date: ((Math.max(1980, d.getFullYear()) - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
  };
}

function zipEntry(item, offset) {
  const { name } = item;
  const stat = item.file ? fs.statSync(item.file) : { mtime: new Date(), mode: 0o100644 };
  const raw = item.data || fs.readFileSync(item.file);
  const packed = STORE_EXTENSIONS.has(path.extname(name).toLowerCase())
    ? null : zlib.deflateRawSync(raw, { level: 6 });
  const deflate = Boolean(packed) && packed.length < raw.length;
  const data = deflate ? packed : raw;
  const { time, date } = dosDateTime(stat.mtime);
  const nameBytes = Buffer.from(name, 'utf8');
  const crc = zlib.crc32(raw);

  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0); // local file header signature
  local.writeUInt16LE(20, 4); // version needed to extract
  local.writeUInt16LE(0x0800, 6); // general purpose flag: names are UTF-8
  local.writeUInt16LE(deflate ? 8 : 0, 8); // compression method
  local.writeUInt16LE(time, 10);
  local.writeUInt16LE(date, 12);
  local.writeUInt32LE(crc, 14);
  local.writeUInt32LE(data.length, 18);
  local.writeUInt32LE(raw.length, 22);
  local.writeUInt16LE(nameBytes.length, 26);

  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0); // central directory header signature
  central.writeUInt16LE(0x0314, 4); // made by Unix, zip 2.0 → unzip keeps the file modes
  central.writeUInt16LE(20, 6);
  central.writeUInt16LE(0x0800, 8);
  central.writeUInt16LE(deflate ? 8 : 0, 10);
  central.writeUInt16LE(time, 12);
  central.writeUInt16LE(date, 14);
  central.writeUInt32LE(crc, 16);
  central.writeUInt32LE(data.length, 20);
  central.writeUInt32LE(raw.length, 24);
  central.writeUInt16LE(nameBytes.length, 28);
  // External attrs: a plain 644 (755 if executable), as git would record it —
  // not the packaging machine's own umask, so the files stay readable elsewhere.
  const mode = stat.mode & 0o100 ? 0o100755 : 0o100644;
  central.writeUInt32LE((mode << 16) >>> 0, 38);
  central.writeUInt32LE(offset, 42);

  return {
    local: Buffer.concat([local, nameBytes]),
    data,
    central: Buffer.concat([central, nameBytes]),
    size: raw.length,
  };
}

function build() {
  const files = listFiles();
  if (!files.length || files.length > MAX_FILES) {
    throw Object.assign(new Error('The package has nothing to hand over, or is too large'), { status: 500 });
  }

  const chunks = [];
  const directory = [];
  let offset = 0;
  let total = 0;
  for (const item of files) {
    const entry = zipEntry(item, offset);
    total += entry.size;
    offset += entry.local.length + entry.data.length;
    // Past this point a zip would need zip64; the handover never should.
    if (total > MAX_BYTES || offset > 0xffffffff) {
      throw Object.assign(new Error('The package is too large to zip'), { status: 500 });
    }
    chunks.push(entry.local, entry.data);
    directory.push(entry.central);
  }

  const central = Buffer.concat(directory);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); // end of central directory signature
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(central.length, 12);
  end.writeUInt32LE(offset, 16);

  return {
    name: `${FOLDER}-handover-${new Date().toISOString().slice(0, 10)}.zip`,
    data: Buffer.concat([...chunks, central, end]),
    files: files.length,
    uncompressedBytes: total,
  };
}

module.exports = { build, collect, listFiles, FOLDER };
