// Makes the Mac app: release/<arch>/Money.app and a zip of it. Everything it needs is inside, so the
// user installs nothing. `npm run app` is for this Mac's processor, `npm run app -- x64` for Intel.
// It ends by running the finished app from another folder on made-up data; a build that fails there is no build.
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { build } from 'vite';

// The official build, because Homebrew's needs Homebrew's libraries. Sums are from https://nodejs.org/dist/v26.15.1/SHASUMS256.txt
const NODE = '26.15.1';
const SUMS = {
  arm64: '61736b6519adcc3142aba5a7cffe0763cd750f96b58a27ea4c95f109d9fe6515',
  x64: 'e03baed9ebdf74d98987bff133984d3546458ace517fe6669c6e995ff0c61a32',
};
const root = path.resolve(import.meta.dirname, '..');
const arch = (process.argv[2] ?? process.arch) as keyof typeof SUMS;
if (process.platform !== 'darwin') throw new Error('A Mac app can only be made on a Mac.');
if (!SUMS[arch]) throw new Error('The processor must be arm64 or x64.');
const { version } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')) as { version: string };
const sh = (cmd: string, args: string[], cwd = root) => execFileSync(cmd, args, { cwd, stdio: ['ignore', 'ignore', 'inherit'] });

const out = path.join(root, 'release', arch);
const bundle = path.join(out, 'Money.app');
const resources = path.join(bundle, 'Contents/Resources');
const app = path.join(resources, 'app');
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(path.join(bundle, 'Contents/MacOS'), { recursive: true });
fs.mkdirSync(app, { recursive: true });

// ---- Node ----
const name = `node-v${NODE}-darwin-${arch}`;
const cache = path.join(root, 'node_modules/.cache/money');
const archive = path.join(cache, `${name}.tar.gz`);
if (!fs.existsSync(archive)) {
  console.log(`Downloading Node.js ${NODE} for ${arch}`);
  const r = await fetch(`https://nodejs.org/dist/v${NODE}/${name}.tar.gz`);
  if (!r.ok) throw new Error(`nodejs.org answered ${r.status}.`);
  fs.mkdirSync(cache, { recursive: true });
  fs.writeFileSync(archive, Buffer.from(await r.arrayBuffer()));
}
if (createHash('sha256').update(fs.readFileSync(archive)).digest('hex') !== SUMS[arch]) {
  fs.rmSync(archive);
  throw new Error('The Node.js download is not the published file, so it was deleted. Try again.');
}
sh('tar', ['-xzf', archive, '-C', cache, `${name}/bin/node`, `${name}/LICENSE`]);
fs.copyFileSync(path.join(cache, name, 'bin/node'), path.join(resources, 'node'));

// ---- the program: named one by one, so nothing else in this folder can come along ----
const pages = await build({ root: path.join(root, 'web'), configFile: path.join(root, 'vite.config.ts'), logLevel: 'warn' });
for (const f of ['dist', 'server', 'shared', 'package.json', 'package-lock.json']) fs.cpSync(path.join(root, f), path.join(app, f), { recursive: true });
sh('npm', ['ci', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund', '--os=darwin', `--cpu=${arch}`], app);
// pdf.js ships every variant of itself; the app loads one.
const pdfjs = path.join(app, 'node_modules/pdfjs-dist');
for (const f of ['build', 'web', 'types', 'image_decoders', 'legacy/web', 'legacy/image_decoders']) fs.rmSync(path.join(pdfjs, f), { recursive: true });
for (const f of fs.readdirSync(path.join(pdfjs, 'legacy/build'))) if (!['pdf.mjs', 'pdf.worker.mjs'].includes(f)) fs.rmSync(path.join(pdfjs, 'legacy/build', f));

// ---- licences of everything inside, also of what Vite put into the pages ----
const inPages = new Set([pages].flat().flatMap((o) => ('output' in o ? o.output : [])).flatMap((c) => (c.type === 'chunk' ? c.moduleIds : []))
  .flatMap((id) => /.*\/node_modules\/((?:@[^/]+\/)?[^/]+)/.exec(id)?.[1] ?? []));
const licences = (dir: string): string[] => fs.readdirSync(dir, { recursive: true, encoding: 'utf8' }).filter((f) => /^(licen[cs]e|notice|copying)/i.test(path.basename(f))).map((f) => path.join(dir, f));
const notices = [
  ['Node.js', path.join(cache, name, 'LICENSE')],
  ...[...inPages].sort().flatMap((p) => {
    const found = licences(path.join(root, 'node_modules', p));
    if (!found.length) throw new Error(`${p} has no licence file, so it cannot be passed on.`);
    return found.map((f) => [p, f]);
  }),
  ...licences(path.join(app, 'node_modules')).map((f) => [path.relative(path.join(app, 'node_modules'), f), f]),
];
fs.writeFileSync(path.join(resources, 'Third-party licences.txt'), notices.map(([what, file]) => `${'='.repeat(80)}\n${what}\n${'='.repeat(80)}\n\n${fs.readFileSync(file!, 'utf8').trim()}\n`).join('\n'));

// ---- icon, launcher, signature ----
const icons = path.join(cache, 'Money.iconset');
fs.mkdirSync(icons, { recursive: true });
const picture = await loadImage(path.join(root, 'web/public/icon.svg'));
for (const size of [16, 32, 128, 256, 512]) for (const scale of [1, 2]) {
  const px = size * scale, edge = Math.round(px * 0.09); // the margin other Mac icons have
  const canvas = createCanvas(px, px);
  canvas.getContext('2d').drawImage(picture, edge, edge, px - 2 * edge, px - 2 * edge);
  fs.writeFileSync(path.join(icons, `icon_${size}x${size}${scale === 2 ? '@2x' : ''}.png`), canvas.toBuffer('image/png'));
}
sh('iconutil', ['-c', 'icns', icons, '-o', path.join(resources, 'Money.icns')]);
fs.writeFileSync(path.join(bundle, 'Contents/Info.plist'), `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleName</key><string>Money</string>
  <key>CFBundleIdentifier</key><string>local.money-dashboard</string>
  <key>CFBundleExecutable</key><string>Money</string>
  <key>CFBundleIconFile</key><string>Money</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>${version}</string>
  <key>CFBundleVersion</key><string>${version}</string>
  <key>LSMinimumSystemVersion</key><string>13.5</string>
  <key>NSHighResolutionCapable</key><true/>
</dict></plist>
`);
sh('swiftc', ['-O', '-target', `${arch === 'x64' ? 'x86_64' : 'arm64'}-apple-macos13.5`, path.join(root, 'desktop/launcher.swift'), '-o', path.join(bundle, 'Contents/MacOS/Money')]);
// Signed for this Mac only. Other Macs warn about it until it is signed with an Apple Developer ID and notarised.
sh('codesign', ['--force', '--sign', '-', bundle]);
sh('codesign', ['--verify', '--strict', bundle]);

await check();
const zip = path.join(out, `Money-${version}-mac-${arch}.zip`);
sh('ditto', ['-c', '-k', '--keepParent', bundle, zip]);
console.log(`${path.relative(root, bundle)} works. To pass on: ${path.relative(root, zip)}, ${Math.round(fs.statSync(zip).size / 1e6)} MB`);

/** Runs a copy of the app the way a new user would: another folder with a space in it, no tools on the PATH, no data yet. */
async function check() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'money app '));
  const copy = path.join(dir, 'Money.app');
  sh('ditto', [bundle, copy]);
  const port = 20_000 + Math.floor(Math.random() * 20_000);
  const base = `http://127.0.0.1:${port}`;
  const child = spawn(path.join(copy, 'Contents/MacOS/Money'), [], { env: { HOME: dir, PORT: String(port), MONEY_DATA_DIR: path.join(dir, 'data'), MONEY_NO_BROWSER: '1' }, stdio: 'ignore' });
  let cookie = '';
  const call = async (route: string, body?: unknown) => {
    const r = await fetch(`${base}${route}`, { method: body ? 'POST' : 'GET', headers: { origin: base, 'content-type': 'application/json', cookie }, body: body ? JSON.stringify(body) : undefined });
    cookie = r.headers.get('set-cookie')?.split(';')[0] ?? cookie;
    if (!r.ok) throw new Error(`The finished app answered ${r.status} to ${route}.`);
    return r;
  };
  const answers = () => fetch(`${base}/api/session`).then(() => true, () => false);
  const until = async (want: boolean, what: string) => {
    for (let i = 0; i < 150; i++) {
      if ((await answers()) === want) return;
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error(`The finished app ${what}.`);
  };
  try {
    await until(true, 'did not start');
    if (!(await (await call('/')).text()).includes('id="root"')) throw new Error('The finished app does not show its pages.');
    await call('/api/setup', { password: 'only-for-this-check' });
    await call('/api/demo/state');
    // The PDF reader is a program of its own, with parts that differ per processor.
    for (const sample of [{ sample: 'csv' }, { sample: 'pdf' }, { sample: 'locked', password: 'contoh' }]) await call('/api/demo/import/open', sample);
    // Those samples hold text only; pages of a scan are drawn with a native library.
    sh(path.join(copy, 'Contents/Resources/node'), ['-e', "require('@napi-rs/canvas').createCanvas(8, 8).toBuffer('image/png')"], path.join(copy, 'Contents/Resources/app'));
    // Even when the launcher is killed, nothing may stay behind on the port.
    child.kill('SIGKILL');
    await until(false, 'left its server running');
  } finally {
    child.kill('SIGKILL');
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
