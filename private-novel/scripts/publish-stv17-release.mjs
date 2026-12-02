import {createHash} from 'node:crypto';
import {existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync} from 'node:fs';
import {join, relative, resolve} from 'node:path';
import {spawnSync} from 'node:child_process';
import {zipSync} from 'fflate';

const ROOT = process.cwd();
const R2_BUCKET = 'thu-phong-library';
const MANIFEST_R2_KEY = 'app-releases/v1/stv17-manifest.json';
const OUT_DIR = join(ROOT, '.dsh-tmp', 'stv17');
const INCLUDED_DIRS = ['icons', 'src'];
const INCLUDED_FILES = ['manifest.json'];

function parseArgs(argv) {
  const opts = {
    source: resolve(ROOT, '..', '..', 'stv17'),
    upload: false,
    notes: '',
    buildId: '',
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--upload') opts.upload = true;
    else if (arg === '--source' && argv[i + 1] !== undefined) opts.source = resolve(ROOT, argv[++i]);
    else if (arg === '--notes' && argv[i + 1] !== undefined) opts.notes = argv[++i];
    else if (arg === '--build-id' && argv[i + 1] !== undefined) opts.buildId = argv[++i];
    else throw new Error(`Tham số không hỗ trợ: ${arg}`);
  }
  return opts;
}

function collectFiles(sourceRoot, currentDir, entries) {
  for (const name of readdirSync(currentDir).sort()) {
    const full = join(currentDir, name);
    const rel = relative(sourceRoot, full).replace(/\\/g, '/');
    const st = statSync(full);
    if (st.isDirectory()) collectFiles(sourceRoot, full, entries);
    else if (st.isFile()) {
      entries[rel] = [new Uint8Array(readFileSync(full)), {level: 9, mtime: new Date('2026-01-01T00:00:00Z')}];
    }
  }
}

function defaultTimestamp() {
  return new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
}

function wrangler(args) {
  const result = spawnSync(
    process.execPath,
    [join(ROOT, 'node_modules', 'wrangler', 'bin', 'wrangler.js'), ...args],
    {cwd: ROOT, stdio: 'inherit'},
  );
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`wrangler thất bại (${result.status}): ${args.join(' ')}`);
}

const opts = parseArgs(process.argv.slice(2));
const manifestFile = join(opts.source, 'manifest.json');
if (!existsSync(manifestFile)) {
  throw new Error(`Không tìm thấy manifest.json tại ${opts.source}`);
}
const extManifest = JSON.parse(readFileSync(manifestFile, 'utf8'));
const version = String(extManifest.version || '').trim();
if (!/^[0-9]+\.[0-9]+\.[0-9]+(?:-[A-Za-z0-9._-]+)?$/.test(version)) {
  throw new Error(`Phiên bản manifest.json không hợp lệ: ${version}`);
}

const entries = {};
for (const file of INCLUDED_FILES) {
  const full = join(opts.source, file);
  if (!existsSync(full)) throw new Error(`Thiếu tệp bắt buộc ${full}`);
  entries[file] = [new Uint8Array(readFileSync(full)), {level: 9, mtime: new Date('2026-01-01T00:00:00Z')}];
}
for (const dir of INCLUDED_DIRS) {
  const full = join(opts.source, dir);
  if (!existsSync(full)) throw new Error(`Thiếu thư mục bắt buộc ${full}`);
  collectFiles(opts.source, full, entries);
}

mkdirSync(OUT_DIR, {recursive: true});
const zipped = zipSync(entries);
const zipPath = join(OUT_DIR, `stv17-${version}.zip`);
writeFileSync(zipPath, zipped);

const sha256 = createHash('sha256').update(zipped).digest('hex');
const buildId = opts.buildId || `${version}-${defaultTimestamp()}`;
const objectKey = `app-releases/v1/stv17/${sha256}.zip`;
const releaseManifest = {
  version: 1,
  updatedAt: new Date().toISOString(),
  release: {
    version,
    buildId,
    bytes: zipped.byteLength,
    sha256,
    objectKey,
    ...(opts.notes.trim() ? {notes: opts.notes.trim()} : {}),
  },
};

const manifestOutPath = join(OUT_DIR, 'stv17-manifest.json');
writeFileSync(manifestOutPath, JSON.stringify(releaseManifest, null, 2) + '\n', 'utf8');

if (opts.upload) {
  wrangler(['r2', 'object', 'put', `${R2_BUCKET}/${objectKey}`, '--remote', '--file', zipPath, '--content-type', 'application/zip']);
  wrangler(['r2', 'object', 'put', `${R2_BUCKET}/${MANIFEST_R2_KEY}`, '--remote', '--file', manifestOutPath, '--content-type', 'application/json']);
}

console.log(JSON.stringify({
  version,
  buildId,
  bytes: zipped.byteLength,
  sha256,
  fileCount: Object.keys(entries).length,
  zipPath,
  manifestOutPath,
  uploaded: opts.upload,
}, null, 2));
