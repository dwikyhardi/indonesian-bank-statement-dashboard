import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { dataDir } from './paths.ts';

// 32 MB per check: slow for a guesser, light enough for a small shared server.
const COST = { N: 2 ** 15, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };
export const MIN_PASSWORD = 10;
const IDLE_MS = 12 * 3600_000;
const MAX_AGE_MS = 7 * 24 * 3600_000;
const FREE_TRIES = 5;
const GLOBAL_TRIES = 30;
const WINDOW_MS = 15 * 60_000;

const file = () => path.join(dataDir(), 'auth.json');
interface Stored { salt: string; hash: string; N: number; r: number; p: number }

const derive = (password: string, salt: Buffer, c: { N: number; r: number; p: number }) =>
  new Promise<Buffer>((ok, no) => scrypt(password.normalize('NFKC'), salt, 32, { ...c, maxmem: COST.maxmem }, (e, k) => (e ? no(e) : ok(k))));

export const hasPassword = () => fs.existsSync(file());

export async function setPassword(password: string, replace = false): Promise<void> {
  if (password.length < MIN_PASSWORD) throw new Error(`Use at least ${MIN_PASSWORD} characters.`);
  if (password.length > 200) throw new Error('Use at most 200 characters.');
  const salt = randomBytes(16);
  const hash = await derive(password, salt, COST);
  const body: Stored = { salt: salt.toString('base64'), hash: hash.toString('base64'), N: COST.N, r: COST.r, p: COST.p };
  // "wx" makes a second first-run attempt fail instead of replacing the password.
  fs.writeFileSync(file(), JSON.stringify(body), { mode: 0o600, flag: replace ? 'w' : 'wx' });
  fs.chmodSync(file(), 0o600);
  sessions.clear();
}

async function matches(password: string): Promise<boolean> {
  const s = JSON.parse(fs.readFileSync(file(), 'utf8')) as Stored;
  const got = await derive(password.slice(0, 200), Buffer.from(s.salt, 'base64'), s);
  return timingSafeEqual(got, Buffer.from(s.hash, 'base64'));
}

// Only hashes of session tokens are kept, and only in memory: a restart signs everyone out.
const sessions = new Map<string, { created: number; seen: number }>();
const hashed = (token: string) => createHash('sha256').update(token).digest('base64');

export function checkSession(token: string | undefined, now = Date.now()): boolean {
  if (!token) return false;
  const key = hashed(token);
  const s = sessions.get(key);
  if (!s) return false;
  if (now - s.seen > IDLE_MS || now - s.created > MAX_AGE_MS) {
    sessions.delete(key);
    return false;
  }
  s.seen = now;
  return true;
}
export const endSession = (token: string | undefined) => void (token && sessions.delete(hashed(token)));

export function newSession(now = Date.now()): string {
  for (const [k, s] of sessions) if (now - s.seen > IDLE_MS || now - s.created > MAX_AGE_MS) sessions.delete(k);
  const token = randomBytes(32).toString('base64url');
  sessions.set(hashed(token), { created: now, seen: now });
  return token;
}

interface Tries { count: number; until: number; last: number }
const tries = new Map<string, Tries>();
let checking: Promise<unknown> = Promise.resolve();

export const resetTries = () => tries.clear();

/** Seconds to wait before this client may try again, or 0. */
export function waitFor(client: string, now = Date.now()): number {
  const own = tries.get(client);
  const all = tries.get('*');
  const until = Math.max(own?.until ?? 0, client === 'local' ? 0 : (all?.until ?? 0));
  return until > now ? Math.ceil((until - now) / 1000) : 0;
}

function failed(key: string, free: number, now: number) {
  const t = tries.get(key) ?? { count: 0, until: 0, last: now };
  if (now - t.last > WINDOW_MS && t.until <= now) t.count = 0;
  t.count++;
  t.last = now;
  if (t.count >= free) t.until = now + Math.min(WINDOW_MS, 60_000 * 2 ** (t.count - free));
  tries.set(key, t);
}

/** `client` is "local" or the address the proxy reported. One check runs at a time. */
export function login(password: string, client: string): Promise<{ token: string } | { wait: number }> {
  const job = checking.then(async () => {
    const now = Date.now();
    const wait = waitFor(client, now);
    if (wait) return { wait };
    if (hasPassword() && (await matches(password))) {
      tries.delete(client);
      return { token: newSession() };
    }
    if (tries.size > 1000) tries.clear();
    failed(client, FREE_TRIES, now);
    if (client !== 'local') failed('*', GLOBAL_TRIES, now);
    return { wait: waitFor(client) };
  });
  checking = job.catch(() => {});
  return job;
}
