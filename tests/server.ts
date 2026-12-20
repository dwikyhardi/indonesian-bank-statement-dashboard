// A real server on a free loopback port, in a throw-away data folder. Requests go through
// node:http so that Host, Origin and the raw path can be forged.
import fs from 'node:fs';
import http from 'node:http';
import net, { type AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';

export const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'money-test-'));
process.env.MONEY_DATA_DIR = path.join(dir, 'data');
export const data = process.env.MONEY_DATA_DIR;
export const PUBLIC = 'money.contoh.ts.net';
export const PASSWORD = 'sandi-contoh-untuk-tes';

const dist = path.join(dir, 'dist');
fs.mkdirSync(path.join(dist, 'assets'), { recursive: true });
fs.writeFileSync(path.join(dist, 'index.html'), '<!doctype html><title>Contoh</title>');
fs.writeFileSync(path.join(dist, 'assets/app.js'), 'export {};');
fs.writeFileSync(path.join(dir, 'outside.js'), 'must not be served');

export async function freePort(): Promise<number> {
  const s = net.createServer();
  await new Promise<void>((ok) => s.listen(0, '127.0.0.1', ok));
  const { port } = s.address() as AddressInfo;
  await new Promise((ok) => s.close(ok));
  return port;
}

// Imported only now: the data folder above has to be set first.
const { ensureDataDir } = await import('../server/paths.ts');
const { createApp } = await import('../server/http.ts');
const { closeAll } = await import('../server/api.ts');
ensureDataDir();
export const port = await freePort();
const server = createApp({ port, dist, publicHost: PUBLIC });
await new Promise<void>((ok) => server.listen(port, '127.0.0.1', ok));

export function stop() {
  server.closeAllConnections();
  server.close();
  closeAll();
  fs.rmSync(dir, { recursive: true, force: true });
}

export interface Answer { status: number; headers: http.IncomingHttpHeaders; raw: Buffer; json: any }
export interface Call { method?: string; body?: unknown; headers?: Record<string, string | null> }

let cookie = '';
export const setCookie = (c: string) => void (cookie = c);
export const cookieOf = (a: Answer) => (a.headers['set-cookie']?.[0] ?? '').split(';')[0]!;

/** A well-formed request from the app's own page; `headers` changes or (with null) removes one. */
export function call(target: string, { method, body, headers = {} }: Call = {}): Promise<Answer> {
  const text = body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body);
  const verb = method ?? (text === undefined ? 'GET' : 'POST');
  const all: Record<string, string | null> = {
    host: `127.0.0.1:${port}`, cookie: cookie || null,
    ...(verb === 'GET' ? {} : { origin: `http://127.0.0.1:${port}`, 'content-type': 'application/json' }), ...headers,
  };
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: target, method: verb, agent: false, setHost: false, headers: Object.fromEntries(Object.entries(all).filter(([, v]) => v !== null)) as Record<string, string> }, (res) => {
      const parts: Buffer[] = [];
      res.on('data', (d: Buffer) => parts.push(d));
      res.on('end', () => {
        const raw = Buffer.concat(parts);
        let json: unknown = null;
        try { json = JSON.parse(raw.toString('utf8')); } catch { /* a file or a page */ }
        resolve({ status: res.statusCode!, headers: res.headers, raw, json });
        req.destroy();
      });
    });
    req.on('error', reject);
    req.end(text);
  });
}

/** Headers of a request that came in through the proxy on the public name. */
export const proxied = (client: string): Record<string, string> => ({ host: PUBLIC, origin: `https://${PUBLIC}`, 'x-forwarded-for': client });
