import {createHash} from 'node:crypto';
import {createReadStream, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync, copyFileSync} from 'node:fs';
import {join, relative, resolve} from 'node:path';
import {spawnSync} from 'node:child_process';
import {zipSync} from 'fflate';

const ROOT = process.cwd();
const R2_BUCKET = 'thu-phong-library';
const MANIFEST_R2_KEY = 'app-releases/v1/manifest.json';
const LIVE_MANIFEST_URL = 'https://thu-phong-private.pages.dev/api/app/update';
const OUT_DIR = join(ROOT, '.dsh-tmp', 'android');
const VERSION_PROPS_PATH = join(ROOT, 'android', 'app', 'version.properties');
const EXCLUDED_OTA_PREFIXES = ['assets/dictionaries/', 'pdfjs/'];

function parseVersionProperties() {
  const props = {};
  for (const line of readFileSync(VERSION_PROPS_PATH, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq > 0) props[trimmed.slice(0, eq).trim()] = trimmed.slice(eq + 1).trim();
  }
  const versionCode = Number(props.versionCode);
  const versionName = props.versionName;
  const bundleId = props.bundleId || `${versionName}-r${versionCode}`;
  if (!Number.isSafeInteger(versionCode) || versionCode < 1 || !versionName) {
    throw new Error('android/app/version.properties không hợp lệ.');
  }
  return {versionCode, versionName, bundleId};
}

function parseArgs(argv) {
  const opts = {
    mode: '',
    upload: false,
    notes: '',
    bundleId: '',
    versionName: '',
    minNative: 0,
    allowDebugApk: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--ota') opts.mode = 'ota';
    else if (arg === '--apk') opts.mode = 'apk';
    else if (arg === '--upload') opts.upload = true;
    else if (arg === '--allow-debug-apk') opts.allowDebugApk = true;
    else if (arg === '--notes' && argv[i + 1] !== undefined) opts.notes = argv[++i];
    else if (arg === '--bundle-id' && argv[i + 1] !== undefined) opts.bundleId = argv[++i];
    else if (arg === '--version-name' && argv[i + 1] !== undefined) opts.versionName = argv[++i];
    else if (arg === '--min-native' && argv[i + 1] !== undefined) opts.minNative = Number(argv[++i]);
    else throw new Error(`Tham số không hỗ trợ: ${arg}`);
  }
  if (!opts.mode) throw new Error('Cần truyền --ota hoặc --apk.');
  return opts;
}

function run(command, args, extraEnv = {}) {
  const isWinCmd = process.platform === 'win32' && /\.(cmd|bat)$/i.test(command);
  const result = isWinCmd
    ? spawnSync('cmd.exe', ['/d', '/s', '/c', command, ...args], {
        cwd: ROOT,
        stdio: 'inherit',
        env: {...process.env, ...extraEnv},
      })
    : spawnSync(command, args, {
        cwd: ROOT,
        stdio: 'inherit',
        env: {...process.env, ...extraEnv},
      });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`Lệnh thất bại (${result.status}): ${command} ${args.join(' ')}`);
}

function wrangler(args) {
  run(process.execPath, [join(ROOT, 'node_modules', 'wrangler', 'bin', 'wrangler.js'), ...args]);
}

async function sha256File(filePath) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(filePath)) hash.update(chunk);
  return hash.digest('hex');
}

function collectOtaFiles(rootDir, currentDir = rootDir, entries = {}) {
  for (const name of readdirSync(currentDir).sort()) {
    const full = join(currentDir, name);
    const rel = relative(rootDir, full).replace(/\\/g, '/');
    if (EXCLUDED_OTA_PREFIXES.some(prefix => rel === prefix.slice(0, -1) || rel.startsWith(prefix))) {
      continue;
    }
    const st = statSync(full);
    if (st.isDirectory()) collectOtaFiles(rootDir, full, entries);
    else if (st.isFile()) entries[rel] = [new Uint8Array(readFileSync(full)), {level: 9, mtime: new Date('2026-01-01T00:00:00Z')}];
  }
  return entries;
}

async function loadExistingManifest(preferLive) {
  const localPath = join(OUT_DIR, 'release-manifest.json');
  if (preferLive) {
    try {
      const response = await fetch(LIVE_MANIFEST_URL, {cache: 'no-store', signal: AbortSignal.timeout(15_000)});
      if (response.ok) {
        const live = await response.json();
        if (live && live.version === 1) {
          return {
            version: 1,
            updatedAt: live.updatedAt ?? null,
            apk: live.apk
              ? {
                  versionCode: live.apk.versionCode,
                  versionName: live.apk.versionName,
                  bytes: live.apk.bytes,
                  sha256: live.apk.sha256,
                  objectKey: `app-releases/v1/apk/${live.apk.sha256}.apk`,
                  ...(live.apk.notes ? {notes: live.apk.notes} : {}),
                }
              : null,
            ota: live.ota
              ? {
                  bundleId: live.ota.bundleId,
                  versionName: live.ota.versionName,
                  minNativeVersionCode: live.ota.minNativeVersionCode,
                  ...(live.ota.maxNativeVersionCode !== undefined ? {maxNativeVersionCode: live.ota.maxNativeVersionCode} : {}),
                  bytes: live.ota.bytes,
                  sha256: live.ota.sha256,
                  objectKey: `app-releases/v1/ota/${live.ota.sha256}.zip`,
                  ...(live.ota.notes ? {notes: live.ota.notes} : {}),
                }
              : null,
          };
        }
      }
    } catch {
      // Fall back to local cached manifest when offline or before first Pages deploy.
    }
  }
  if (existsSync(localPath)) {
    return JSON.parse(readFileSync(localPath, 'utf8'));
  }
  return {version: 1, updatedAt: null, apk: null, ota: null};
}

function defaultTimestamp() {
  return new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
}

function resolveAndroidToolEnv() {
  const env = {};
  const localAppData = process.env.LOCALAPPDATA;
  if (localAppData) {
    const toolsRoot = join(localAppData, 'ThuPhongAndroidTools');
    if (!process.env.ANDROID_HOME && existsSync(join(toolsRoot, 'sdk'))) {
      env.ANDROID_HOME = join(toolsRoot, 'sdk');
      env.ANDROID_SDK_ROOT = join(toolsRoot, 'sdk');
    }
    if (!process.env.JAVA_HOME && existsSync(toolsRoot)) {
      const jdk = readdirSync(toolsRoot).find(name => name.startsWith('jdk-'));
      if (jdk) env.JAVA_HOME = join(toolsRoot, jdk);
    }
  }
  const tmpDir = join(ROOT, '.dsh-tmp', 't');
  mkdirSync(tmpDir, {recursive: true});
  env.TEMP = tmpDir;
  env.TMP = tmpDir;
  return env;
}

function verifyApkSignature(apkPath, toolEnv) {
  const sdk = toolEnv.ANDROID_HOME || process.env.ANDROID_HOME;
  if (!sdk) return;
  const buildTools = join(sdk, 'build-tools');
  if (!existsSync(buildTools)) return;
  const versions = readdirSync(buildTools).sort().reverse();
  for (const v of versions) {
    const bin = join(buildTools, v, process.platform === 'win32' ? 'apksigner.bat' : 'apksigner');
    if (existsSync(bin)) {
      run(bin, ['verify', '--verbose', apkPath], toolEnv);
      return;
    }
  }
}

const opts = parseArgs(process.argv.slice(2));
const baseVersion = parseVersionProperties();
mkdirSync(OUT_DIR, {recursive: true});
const toolEnv = resolveAndroidToolEnv();
const manifest = await loadExistingManifest(opts.upload);
manifest.updatedAt = new Date().toISOString();

const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';

if (opts.mode === 'ota') {
  const versionName = opts.versionName || baseVersion.versionName;
  const bundleId = opts.bundleId || `${versionName}-${defaultTimestamp()}`;
  const minNativeVersionCode = opts.minNative || baseVersion.versionCode;
  const otaWebDir = join(OUT_DIR, 'ota-web');
  run(
    npmCmd,
    ['run', 'build', '--', '--mode', 'android', '--outDir', '.dsh-tmp/android/ota-web'],
    {
      ...toolEnv,
      THU_PHONG_OTA_BUILD: '1',
      THU_PHONG_BUNDLE_ID: bundleId,
      THU_PHONG_VERSION_NAME: versionName,
    },
  );
  const files = collectOtaFiles(otaWebDir);
  if (!files['index.html']) throw new Error('Gói OTA thiếu index.html.');
  const zipped = zipSync(files);
  const zipPath = join(OUT_DIR, `Thu-Phong-ota-${bundleId}.zip`);
  writeFileSync(zipPath, zipped);
  const sha256 = createHash('sha256').update(zipped).digest('hex');
  const objectKey = `app-releases/v1/ota/${sha256}.zip`;
  manifest.ota = {
    bundleId,
    versionName,
    minNativeVersionCode,
    bytes: zipped.byteLength,
    sha256,
    objectKey,
    ...(opts.notes.trim() ? {notes: opts.notes.trim()} : {}),
  };
  const manifestPath = join(OUT_DIR, 'release-manifest.json');
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  if (opts.upload) {
    wrangler(['r2', 'object', 'put', `${R2_BUCKET}/${objectKey}`, '--remote', '--file', zipPath, '--content-type', 'application/zip']);
    wrangler(['r2', 'object', 'put', `${R2_BUCKET}/${MANIFEST_R2_KEY}`, '--remote', '--file', manifestPath, '--content-type', 'application/json']);
  }
  console.log(JSON.stringify({mode: 'ota', bundleId, versionName, minNativeVersionCode, bytes: zipped.byteLength, sha256, zipPath, uploaded: opts.upload}, null, 2));
} else if (opts.mode === 'apk') {
  const {versionCode, versionName, bundleId} = baseVersion;
  run(
    npmCmd,
    ['run', 'android:sync'],
    {
      ...toolEnv,
      THU_PHONG_BUNDLE_ID: bundleId,
      THU_PHONG_VERSION_NAME: versionName,
    },
  );
  const gradleTask = opts.allowDebugApk ? ':app:assembleDebug' : ':app:assembleRelease';
  const gradlew = resolve(ROOT, 'android', process.platform === 'win32' ? 'gradlew.bat' : 'gradlew');
  run(gradlew, ['-p', 'android', gradleTask], toolEnv);
  const builtApk = opts.allowDebugApk
    ? join(ROOT, 'android', 'app', 'build', 'outputs', 'apk', 'debug', 'app-debug.apk')
    : join(ROOT, 'android', 'app', 'build', 'outputs', 'apk', 'release', 'app-release.apk');
  if (!existsSync(builtApk)) {
    throw new Error(`Không tìm thấy APK đầu ra tại ${builtApk}. Kiểm tra cấu hình ký release.`);
  }
  verifyApkSignature(builtApk, toolEnv);
  const finalApk = join(OUT_DIR, `Thu-Phong-${versionName}-${opts.allowDebugApk ? 'debug' : 'release'}.apk`);
  copyFileSync(builtApk, finalApk);
  const bytes = statSync(finalApk).size;
  const sha256 = await sha256File(finalApk);
  const objectKey = `app-releases/v1/apk/${sha256}.apk`;
  manifest.apk = {
    versionCode,
    versionName,
    bytes,
    sha256,
    objectKey,
    ...(opts.notes.trim() ? {notes: opts.notes.trim()} : {}),
  };
  // Clear stale OTA entries built for older native binaries so fresh APK stays canonical.
  if (manifest.ota && manifest.ota.minNativeVersionCode < versionCode) {
    manifest.ota = null;
  }
  const manifestPath = join(OUT_DIR, 'release-manifest.json');
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  if (opts.upload) {
    wrangler(['r2', 'object', 'put', `${R2_BUCKET}/${objectKey}`, '--remote', '--file', finalApk, '--content-type', 'application/vnd.android.package-archive']);
    wrangler(['r2', 'object', 'put', `${R2_BUCKET}/${MANIFEST_R2_KEY}`, '--remote', '--file', manifestPath, '--content-type', 'application/json']);
  }
  console.log(JSON.stringify({mode: 'apk', versionCode, versionName, bundleId, bytes, sha256, apkPath: finalApk, uploaded: opts.upload}, null, 2));
}
