import path from 'node:path';
import { hasPassword } from './auth.ts';
import { closeAll } from './api.ts';
import { createApp } from './http.ts';
import { ensureDataDir } from './paths.ts';

const dir = ensureDataDir();
const port = Number(process.env.PORT ?? 4870);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT must be a port number.');

const server = createApp({ port, dist: path.resolve(import.meta.dirname, '../dist'), publicHost: process.env.MONEY_PUBLIC_HOST });
server.on('error', (e: NodeJS.ErrnoException) => {
  console.error(e.code === 'EADDRINUSE' ? `Port ${port} is already in use. Is the app already running?` : `Could not start: ${e.code}`);
  process.exit(1);
});
// Loopback only. A proxy on the same machine (Tailscale Serve) is the one way in from outside.
server.listen(port, '127.0.0.1', () => {
  console.log(`Money dashboard: http://127.0.0.1:${port}`);
  console.log(`Data folder: ${dir}`);
  if (!hasPassword()) console.log('First run: open the address above on this computer to choose a password, or run "npm run password".');
});

function stop() {
  server.close();
  server.closeAllConnections();
  closeAll();
  process.exit(0);
}
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, stop);
// The Mac app holds this pipe open. When it goes away, also by a crash, the server must not stay behind on the port.
if (process.env.MONEY_LIFELINE) process.stdin.once('end', stop).resume();
