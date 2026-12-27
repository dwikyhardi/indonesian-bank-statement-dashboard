import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { after, beforeEach, mock, test } from 'node:test';
import { call, cookieOf, data, dir, freePort, PASSWORD, port, proxied, PUBLIC, stop } from './server.ts';
import { resetTries } from '../server/auth.ts';

after(stop);
beforeEach(resetTries);

/** Every route the API defines, read from its source so that a new one is covered at once. */
const routes = [...fs.readFileSync(path.resolve(import.meta.dirname, '../server/api.ts'), 'utf8').matchAll(/^ {2}'(GET|POST) ([\w./]+)'/gm)].map((m) => [m[1]!, m[2]!] as const);
routes.push(['POST', 'erase']);

test('the first password can only be set once, and only directly on this computer', async () => {
  assert.deepEqual((await call('/api/session')).json, { signedIn: false, needsSetup: true, canSetUp: true });
  assert.equal((await call('/api/session', { headers: { 'x-forwarded-for': '100.64.0.9' } })).json.canSetUp, false);
  const set = (headers = {}, password: unknown = PASSWORD) => call('/api/setup', { body: { password }, headers });
  assert.equal((await set({ 'x-forwarded-for': '100.64.0.9' })).status, 403);
  assert.equal((await set({ forwarded: 'for=100.64.0.9' })).status, 403);
  assert.equal((await set(proxied('100.64.0.9'))).status, 403);
  assert.equal((await set({}, 'pendek')).status, 400);
  assert.equal((await set({}, 12345678901)).status, 400);
  assert.equal(fs.existsSync(path.join(data, 'auth.json')), false);
  const both = await Promise.all([set(), set({}, 'sandi-lain-yang-kalah')]);
  assert.deepEqual(both.map((r) => r.status === 200).sort(), [false, true]);
  assert.equal((await set()).status, 409);
  const stored = fs.readFileSync(path.join(data, 'auth.json'), 'utf8');
  assert.ok(!stored.includes(PASSWORD));
  // Whichever of the two won, the rest of this file uses the known one.
  const { setPassword } = await import('../server/auth.ts');
  await setPassword(PASSWORD, true);
});

test('cookies are HttpOnly and same-site, and Secure when reached by the public name', async () => {
  const here = await call('/api/login', { body: { password: PASSWORD } });
  const flags = here.headers['set-cookie']![0]!;
  assert.match(flags, /; HttpOnly/);
  assert.match(flags, /; SameSite=Strict/);
  assert.match(flags, /; Path=\//);
  assert.doesNotMatch(flags, /Secure/);
  const away = await call('/api/login', { body: { password: PASSWORD }, headers: proxied('100.64.0.9') });
  assert.equal(away.status, 200);
  assert.match(away.headers['set-cookie']![0]!, /; HttpOnly; SameSite=Strict; .*Secure/);
});

test('every data route needs a session, in both databases', async () => {
  assert.ok(routes.length > 30);
  for (const mode of ['real', 'demo'])
    for (const [method, route] of [...routes, ['GET', 'no/such/route'] as const]) {
      const a = await call(`/api/${mode}/${route}`, { method, ...(method === 'POST' ? { body: {} } : {}), headers: { cookie: 'money_session=made-up' } });
      assert.equal(a.status, 401, `${method} ${mode}/${route}`);
    }
  assert.equal((await call('/api/logout', { body: {} })).status, 401);
  assert.equal(fs.existsSync(path.join(data, 'real.db')), false);
});

test('signing out ends the session itself, not only the cookie', async () => {
  const cookie = cookieOf(await call('/api/login', { body: { password: PASSWORD } }));
  assert.equal((await call('/api/real/state', { headers: { cookie } })).status, 200);
  const out = await call('/api/logout', { body: {}, headers: { cookie } });
  assert.match(out.headers['set-cookie']![0]!, /Max-Age=0/);
  assert.equal((await call('/api/real/state', { headers: { cookie } })).status, 401);
});

test('unknown hosts, other sites and odd requests are refused', async () => {
  for (const host of ['evil.example', `evil.example:${port}`, 'localhost', '127.0.0.1', `127.0.0.1:${port}.evil.example`, '']) assert.equal((await call('/api/session', { headers: { host } })).status, 421, host);
  for (const host of [`localhost:${port}`, `127.0.0.1:${port}`, PUBLIC, PUBLIC.toUpperCase()]) assert.equal((await call('/api/session', { headers: { host } })).status, 200, host);
  const login = (headers: Record<string, string | null>) => call('/api/login', { body: { password: PASSWORD }, headers });
  assert.equal((await login({ origin: 'https://evil.example' })).status, 403);
  assert.equal((await login({ origin: 'null' })).status, 403);
  assert.equal((await login({ origin: `http://localhost:${port}` })).status, 403); // another host name is another site
  assert.equal((await login({ origin: null })).status, 403);
  assert.equal((await login({ 'sec-fetch-site': 'cross-site' })).status, 403);
  assert.equal((await login({ 'sec-fetch-site': 'same-site' })).status, 403);
  assert.equal((await login({ 'content-type': 'text/plain' })).status, 415);
  assert.equal((await login({ 'content-type': null })).status, 415);
  assert.equal((await login({ ...proxied('100.64.0.9'), origin: `http://${PUBLIC}` })).status, 403);
  assert.equal((await call('/api/session', { headers: { 'sec-fetch-site': 'cross-site' } })).status, 403);
  assert.equal((await call('/api/session', { headers: { origin: 'https://evil.example' } })).status, 403);
  for (const method of ['PUT', 'DELETE', 'OPTIONS']) assert.equal((await call('/api/session', { method })).status, 405);
  assert.equal((await call('/api/login', { body: '{"password":' })).status, 400);
  assert.equal((await call('/api/login', { body: '[]' })).status, 400);
});

test('repeated wrong passwords have to wait, for each client on its own', async () => {
  const attempt = (password: string, headers = {}) => call('/api/login', { body: { password }, headers });
  const codes: number[] = [];
  for (let i = 0; i < 5; i++) codes.push((await attempt(`salah-${i}`)).status);
  assert.deepEqual(codes, [401, 401, 401, 401, 429]);
  const right = await attempt(PASSWORD);
  assert.equal(right.status, 429);
  assert.ok(Number(right.headers['retry-after']) > 0 && Number(right.headers['retry-after']) <= 60);
  assert.match(right.json.error, /Try again in 1 min/);

  // Addresses a client puts in front of its own are ignored.
  for (let i = 0; i < 5; i++) await attempt('salah', proxied(`10.0.0.${i}, 100.64.0.9`));
  assert.equal((await attempt(PASSWORD, proxied('10.0.0.99, 100.64.0.9'))).status, 429);
  assert.equal((await attempt(PASSWORD, proxied('100.64.0.10'))).status, 200);
});

test('guessing from many addresses stops every outside client but not this computer', async () => {
  const { login, waitFor } = await import('../server/auth.ts');
  for (let i = 0; i < 30; i++) await login('salah', `net:100.64.1.${i}`);
  assert.ok(waitFor('net:100.64.9.9') > 0);
  assert.equal(waitFor('local'), 0);
});

test('sessions end after idling and after a week', async () => {
  const { checkSession, newSession } = await import('../server/auth.ts');
  const hour = 3600_000, start = 1_800_000_000_000;
  const idle = newSession(start);
  assert.equal(checkSession(idle, start + 11 * hour), true);
  assert.equal(checkSession(idle, start + 24 * hour), false);
  const busy = newSession(start);
  for (let h = 10; h < 168; h += 10) assert.equal(checkSession(busy, start + h * hour), true);
  assert.equal(checkSession(busy, start + 169 * hour), false);
  assert.equal(checkSession(undefined), false);
});

test('static files: only what was built, with security headers', async () => {
  const page = await call('/');
  assert.equal(page.status, 200);
  const csp = String(page.headers['content-security-policy']);
  for (const rule of ["default-src 'none'", "script-src 'self'", "connect-src 'self'", "frame-ancestors 'none'", "base-uri 'none'"]) assert.ok(csp.includes(rule), rule);
  assert.doesNotMatch(csp, /unsafe|https?:|\*/);
  assert.equal(page.headers['x-content-type-options'], 'nosniff');
  assert.equal(page.headers['x-frame-options'], 'DENY');
  assert.equal(page.headers['referrer-policy'], 'no-referrer');
  assert.equal((await call('/assets/app.js')).status, 200);
  assert.equal((await call('/', { method: 'POST', body: {} })).status, 405);
  for (const bad of ['/../outside.js', '/assets/../../outside.js', '/%2e%2e/outside.js', '/..%2foutside.js', '/%2e%2e%2foutside.js', '/..\\outside.js', `/${path.join(dir, 'outside.js')}`, `//${PUBLIC}/../outside.js`, '/assets', '/assets/', '/.env', '/server/http.ts', '/assets/app.js%00.css']) {
    const a = await call(bad);
    assert.equal(a.status, 404, bad);
    assert.ok(!a.raw.includes('must not be served'), bad);
  }
  assert.equal((await call('http://[')).status, 400);
  const api = await call('/api/session');
  assert.equal(api.headers['cache-control'], 'no-store');
  assert.ok(api.headers['content-security-policy']);
});

test('oversized bodies are refused before they are read', async () => {
  assert.equal((await call('/api/login', { body: { password: 'x'.repeat(5000) } })).status, 413);
  const cookie = cookieOf(await call('/api/login', { body: { password: PASSWORD } }));
  const a = await call('/api/real/import/open', { body: '{}', headers: { cookie, 'content-length': String(31 * 1024 * 1024) } });
  assert.equal(a.status, 413);
});

test('an unexpected error tells neither the browser nor the log what was being read', async () => {
  const cookie = cookieOf(await call('/api/login', { body: { password: PASSWORD } }));
  const said: string[] = [];
  const out = mock.method(console, 'error', (...a: unknown[]) => void said.push(a.join(' ')));
  const prepare = mock.method(DatabaseSync.prototype, 'prepare', () => { throw new TypeError('RAHASIA 1.234.567\n    at ORANG CONTOH'); });
  const a = await call('/api/real/transactions?q=PENCARIAN', { headers: { cookie } });
  prepare.mock.restore();
  out.mock.restore();
  assert.equal(a.status, 500);
  assert.equal(said.length, 1);
  assert.match(said[0]!, /GET TypeError\n\s+at /);
  for (const text of [a.raw.toString(), said[0]!]) assert.doesNotMatch(text, /RAHASIA|ORANG|PENCARIAN|1\.234/);
});

test('the program listens on loopback only and creates an owner-only data folder', async (t) => {
  const own = path.join(dir, 'main-data');
  const p = await freePort();
  const child = spawn(process.execPath, [path.resolve(import.meta.dirname, '../server/main.ts')], { env: { PATH: process.env.PATH, MONEY_DATA_DIR: own, PORT: String(p) }, stdio: ['ignore', 'pipe', 'pipe'] });
  t.after(() => void child.kill('SIGKILL'));
  await new Promise<void>((ok, no) => {
    child.stdout.on('data', (d: Buffer) => d.includes('First run') && ok());
    child.once('exit', () => no(new Error('the program stopped')));
  });
  const reach = (host: string) => new Promise<boolean>((ok) => {
    const s = net.connect({ host, port: p, timeout: 2000 });
    const end = (v: boolean) => (s.destroy(), ok(v));
    s.once('connect', () => end(true)).once('error', () => end(false)).once('timeout', () => end(false));
  });
  assert.equal(await reach('127.0.0.1'), true);
  assert.equal(await reach('::1'), false);
  for (const a of Object.values(os.networkInterfaces()).flat()) if (a && !a.internal && a.family === 'IPv4') assert.equal(await reach(a.address), false);
  assert.equal(fs.statSync(own).mode & 0o777, 0o700);
  child.removeAllListeners('exit');
  const ended = new Promise((ok) => child.once('exit', ok));
  child.kill('SIGTERM');
  assert.equal(await ended, 0);
});

test('with the Mac app around it: a password comes in over a pipe, and the server ends when the app is gone', async (t) => {
  const env = { PATH: process.env.PATH, MONEY_DATA_DIR: path.join(dir, 'mac-data'), PORT: String(await freePort()), MONEY_LIFELINE: '1' };
  const start = (script: string, ...args: string[]) => {
    const child = spawn(process.execPath, [path.resolve(import.meta.dirname, '../server', script), ...args], { env, stdio: ['pipe', 'pipe', 'ignore'] });
    t.after(() => void child.kill('SIGKILL'));
    return { child, ended: new Promise<number | null>((ok) => child.once('exit', ok)) };
  };
  const give = (password: string) => {
    const { child, ended } = start('password-cli.ts', '--stdin');
    child.stdin.end(password);
    return ended;
  };
  assert.equal(await give('pendek'), 1);
  assert.equal(fs.existsSync(path.join(env.MONEY_DATA_DIR, 'auth.json')), false);
  assert.equal(await give(PASSWORD), 0);
  const { child, ended } = start('main.ts');
  await once(child.stdout, 'data');
  const signIn = await fetch(`http://127.0.0.1:${env.PORT}/api/login`, { method: 'POST', headers: { origin: `http://127.0.0.1:${env.PORT}`, 'content-type': 'application/json' }, body: JSON.stringify({ password: PASSWORD }) });
  assert.equal(signIn.status, 200);
  child.stdin.end();
  assert.equal(await ended, 0);
});
