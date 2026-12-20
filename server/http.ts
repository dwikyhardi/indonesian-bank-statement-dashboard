import fs from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import path from 'node:path';
import { brotliCompressSync, constants } from 'node:zlib';
import { checkSession, endSession, hasPassword, login, setPassword } from './auth.ts';
import { api, Reply, UserError } from './api.ts';
import { ImportError } from './import/types.ts';

export const MAX_BODY = 30 * 1024 * 1024; // a 20 MB file as base64
const COOKIE = 'money_session';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml',
};

const SECURITY = {
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
};

export interface Options {
  port: number;
  dist: string;
  /** Extra host name the app may be reached by, e.g. a Tailscale name. Requests to it must arrive over HTTPS. */
  publicHost?: string;
}

/** The built interface, read once. Only these exact paths exist, so no request can walk the disk. */
function loadStatic(dist: string) {
  const files = new Map<string, { type: string; raw: Buffer; br: Buffer }>();
  if (!fs.existsSync(dist)) return files;
  for (const e of fs.readdirSync(dist, { recursive: true, withFileTypes: true })) {
    const full = path.join(e.parentPath, e.name);
    const type = TYPES[path.extname(e.name)];
    if (!e.isFile() || !type) continue;
    const raw = fs.readFileSync(full);
    files.set('/' + path.relative(dist, full).split(path.sep).join('/'), { type, raw, br: brotliCompressSync(raw, { params: { [constants.BROTLI_PARAM_QUALITY]: 9 } }) });
  }
  return files;
}

export function createApp(opts: Options): Server {
  const statics = loadStatic(opts.dist);
  const localHosts = new Set([`127.0.0.1:${opts.port}`, `localhost:${opts.port}`]);

  return createServer({ requestTimeout: 60_000, headersTimeout: 10_000, maxHeaderSize: 16_384 }, (req, res) => {
    for (const [k, v] of Object.entries(SECURITY)) res.setHeader(k, v);
    handle(req, res).catch((e: unknown) => fail(req, res, e));
  });

  async function handle(req: IncomingMessage, res: ServerResponse) {
    const host = (req.headers.host ?? '').toLowerCase();
    const local = localHosts.has(host);
    const viaProxy = 'x-forwarded-for' in req.headers || 'x-forwarded-host' in req.headers || 'forwarded' in req.headers;
    if (!local && host !== opts.publicHost?.toLowerCase()) return send(res, 421, { error: 'Unknown host.' });
    const origin = local ? `http://${host}` : `https://${host}`;
    const method = req.method ?? 'GET';
    const url = URL.parse(req.url ?? '/', origin);
    if (!url) return send(res, 400, { error: 'The address is not valid.' });

    if (!url.pathname.startsWith('/api/')) {
      if (method !== 'GET' && method !== 'HEAD') return send(res, 405, { error: 'Not allowed.' });
      return sendStatic(req, res, url.pathname);
    }
    // Another site must not be able to make the browser act here, nor read through a link.
    if (req.headers.origin !== undefined && req.headers.origin !== origin) return send(res, 403, { error: 'Request came from another site.' });
    const site = req.headers['sec-fetch-site'];
    if (site !== undefined && site !== 'same-origin' && site !== 'none') return send(res, 403, { error: 'Request came from another site.' });
    if (method !== 'GET') {
      if (method !== 'POST') return send(res, 405, { error: 'Not allowed.' });
      if (req.headers.origin !== origin) return send(res, 403, { error: 'Request is missing its origin.' });
      if (!/^application\/json\b/.test(req.headers['content-type'] ?? '')) return send(res, 415, { error: 'Send JSON.' });
    }

    const token = /(?:^|;\s*)money_session=([\w-]+)/.exec(req.headers.cookie ?? '')?.[1];
    const direct = local && !viaProxy;
    const route = url.pathname.slice(5);

    if (route === 'session' && method === 'GET') {
      return send(res, 200, { signedIn: checkSession(token), needsSetup: !hasPassword(), canSetUp: direct });
    }
    if (route === 'setup' && method === 'POST') {
      if (hasPassword()) return send(res, 409, { error: 'A password is already set.' });
      if (!direct) return send(res, 403, { error: 'Set the first password on the computer that runs the app.' });
      const { password } = await readJson(req, 4096) as { password?: unknown };
      if (typeof password !== 'string') return send(res, 400, { error: 'Type a password.' });
      try {
        await setPassword(password);
      } catch (e) {
        return send(res, 400, { error: (e as { code?: string }).code === 'EEXIST' ? 'A password is already set.' : (e as Error).message });
      }
      const got = await login(password, 'local');
      return 'token' in got ? signIn(res, got.token, !local) : send(res, 500, { error: 'Try to sign in again.' });
    }
    if (route === 'login' && method === 'POST') {
      const { password } = await readJson(req, 4096) as { password?: unknown };
      // The last address is the one our own proxy added; earlier ones can be made up.
      const client = direct ? 'local' : `net:${String(req.headers['x-forwarded-for'] ?? '').split(',').at(-1)!.trim().slice(0, 64)}`;
      const got = await login(typeof password === 'string' ? password : '', client);
      if ('token' in got) return signIn(res, got.token, !local);
      if (got.wait) res.setHeader('Retry-After', String(got.wait));
      return send(res, got.wait ? 429 : 401, { error: got.wait ? `Too many attempts. Try again in ${Math.ceil(got.wait / 60)} min.` : 'That password is not right.' });
    }
    if (!checkSession(token)) return send(res, 401, { error: 'Sign in first.' });
    if (route === 'logout' && method === 'POST') {
      endSession(token);
      res.setHeader('Set-Cookie', `${COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0`);
      return send(res, 200, {});
    }
    const body = method === 'POST' ? await readJson(req, MAX_BODY) : null;
    const out = await api(method, route, url.searchParams, body);
    if (out instanceof Reply) {
      res.writeHead(200, { 'Content-Type': out.type, 'Content-Disposition': `attachment; filename="${out.filename}"`, 'Cache-Control': 'no-store', 'Content-Length': out.body.length });
      return res.end(out.body);
    }
    return send(res, 200, out ?? {});
  }

  function signIn(res: ServerResponse, token: string, secure: boolean) {
    res.setHeader('Set-Cookie', `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=604800${secure ? '; Secure' : ''}`);
    return send(res, 200, { signedIn: true });
  }

  function sendStatic(req: IncomingMessage, res: ServerResponse, pathname: string) {
    const file = statics.get(pathname === '/' ? '/index.html' : pathname);
    if (!file) return send(res, 404, { error: statics.size ? 'Not found.' : 'The interface is not built yet. Run "npm start".' });
    const br = /\bbr\b/.test(String(req.headers['accept-encoding'] ?? ''));
    const body = br ? file.br : file.raw;
    res.writeHead(200, {
      'Content-Type': file.type, 'Content-Length': body.length, Vary: 'Accept-Encoding',
      'Cache-Control': pathname.startsWith('/assets/') ? 'private, max-age=31536000, immutable' : 'no-cache',
      ...(br ? { 'Content-Encoding': 'br' } : {}),
    });
    res.end(req.method === 'HEAD' ? undefined : body);
  }
}

function send(res: ServerResponse, status: number, body: unknown) {
  if (res.headersSent) return void res.end();
  const text = Buffer.from(JSON.stringify(body));
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Length': text.length });
  res.end(text);
}

function fail(req: IncomingMessage, res: ServerResponse, e: unknown) {
  if (e instanceof UserError) return send(res, e.status, { error: e.message });
  if (e instanceof ImportError) return send(res, 422, { error: e.message, code: e.code });
  // Error messages can quote what was being read, so only the kind and the code location are logged.
  const err = e as Error;
  const where = (err?.stack ?? '').replace(err?.message ?? '', '').split('\n').filter((l) => /^\s+at /.test(l)).slice(0, 4).join('\n');
  console.error(`${new Date().toISOString()} ${req.method} ${err?.name ?? 'Error'}\n${where}`);
  send(res, 500, { error: 'Something went wrong on the server. Nothing was saved.' });
}

async function readJson(req: IncomingMessage, limit: number): Promise<Record<string, unknown>> {
  if (Number(req.headers['content-length'] ?? 0) > limit) {
    req.resume();
    throw new UserError('That file is too large. The limit is 20 MB.', 413);
  }
  const parts: Buffer[] = [];
  let size = 0;
  for await (const part of req as AsyncIterable<Buffer>) {
    size += part.length;
    if (size > limit) throw new UserError('That file is too large. The limit is 20 MB.', 413);
    parts.push(part);
  }
  try {
    const v: unknown = JSON.parse(Buffer.concat(parts).toString('utf8') || '{}');
    if (v && typeof v === 'object' && !Array.isArray(v)) return v as Record<string, unknown>;
  } catch { /* falls through */ }
  throw new UserError('The request was not readable.');
}
