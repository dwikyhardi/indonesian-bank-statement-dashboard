// Sets or replaces the sign-in password from a terminal on the machine that runs the app.
import { text as readAll } from 'node:stream/consumers';
import { hasPassword, MIN_PASSWORD, setPassword } from './auth.ts';
import { ensureDataDir } from './paths.ts';

ensureDataDir();

function ask(prompt: string): Promise<string> {
  process.stdout.write(prompt);
  const { stdin } = process;
  stdin.setRawMode(true);
  stdin.setEncoding('utf8');
  stdin.resume();
  return new Promise((resolve) => {
    let text = '';
    const read = (chunk: string) => {
      for (const ch of chunk) {
        if (ch === '\r' || ch === '\n') {
          stdin.off('data', read);
          stdin.setRawMode(false);
          stdin.pause();
          process.stdout.write('\n');
          resolve(text);
          return;
        }
        if (ch === '\u0003') process.exit(130);
        if (ch === '\u007f' || ch === '\b') text = text.slice(0, -1);
        else if (ch >= ' ') text += ch;
      }
    };
    stdin.on('data', read);
  });
}

let first: string;
if (process.argv.includes('--stdin')) {
  // The Mac app asks for the password in its own window, twice, and passes it on here.
  first = await readAll(process.stdin);
} else {
  if (!process.stdin.isTTY) {
    console.error('Run this in a terminal, so the password can be typed without showing it.');
    process.exit(1);
  }
  first = await ask(`${hasPassword() ? 'New' : 'Choose a'} password (at least ${MIN_PASSWORD} characters): `);
  if (first !== (await ask('Type it again: '))) {
    console.error('The two did not match. Nothing was changed.');
    process.exit(1);
  }
}
try {
  await setPassword(first, true);
  console.log('Password saved. Restart the app to sign out every device.');
} catch (e) {
  console.error((e as Error).message);
  process.exit(1);
}
