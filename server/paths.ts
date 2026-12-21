import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** Outside the project, so no git command can ever touch it. */
export const dataDir = () => path.resolve(process.env.MONEY_DATA_DIR ?? path.join(os.homedir(), '.money-dashboard'));

export function ensureDataDir(): string {
  process.umask(0o077);
  const dir = dataDir();
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  fs.chmodSync(dir, 0o700);
  // A backup is written here for a moment, also while one is restored and updated; a crash could have left one behind.
  for (const f of fs.readdirSync(dir)) if (/^backup-[0-9a-f]{16}(-before-update)?\.db/.test(f)) fs.rmSync(path.join(dir, f), { force: true });
  return dir;
}
