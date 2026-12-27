import { useState, type FormEvent } from 'react';
import { request } from './api.ts';
import { Button, Field, Icon, Input, Notice } from './ui.tsx';
import './pages/welcome.css';

export function SignIn({ needsSetup, canSetUp, done }: { needsSetup: boolean; canSetUp: boolean; done: () => void }) {
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (needsSetup && password !== again) return setError('The two passwords are not the same.');
    setBusy(true);
    setError(null);
    try {
      await request(needsSetup ? 'setup' : 'login', { password });
      done();
    } catch (x) {
      setError((x as Error).message);
      setPassword('');
      setAgain('');
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="door">
      <section className="door-side">
        <Bands />
        <span className="door-brand"><img src="/icon.svg" alt="" width="40" height="40" />Money</span>
        <div>
          <h1>See where your money goes</h1>
          <p><Icon name="lock" />It all stays on this computer. Nothing is sent anywhere.</p>
        </div>
      </section>
      <form className="door-form" onSubmit={submit}>
        <h2>{needsSetup ? 'Choose a password' : 'Sign in'}</h2>
        {needsSetup && !canSetUp ? (
          <Notice tone="info">No password is set yet. Open the app on the computer it runs on and choose one there.</Notice>
        ) : (
          <>
            {needsSetup && (
              <ul>
                <li><Icon name="flow" />Money reads your bank and card statements and shows what came in and what it went to. No account, no bank login.</li>
                <li><Icon name="warn" />The password cannot be recovered by email, so keep it somewhere safe.</li>
                <li><Icon name="lock" />It opens the app but does not lock the files on the disk. Turn on FileVault or other disk encryption for that.</li>
              </ul>
            )}
            <input type="text" name="username" value="owner" autoComplete="username" readOnly hidden />
            <Field label="Password" hint={needsSetup ? 'At least 10 characters' : undefined}>
              <Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete={needsSetup ? 'new-password' : 'current-password'} minLength={needsSetup ? 10 : undefined} required autoFocus />
            </Field>
            {needsSetup && <Field label="Type it again"><Input type="password" value={again} onChange={(e) => setAgain(e.target.value)} autoComplete="new-password" required /></Field>}
            {error && <Notice tone="bad">{error}</Notice>}
            <Button kind="primary" type="submit" busy={busy}>{needsSetup ? 'Save and start' : 'Sign in'}</Button>
          </>
        )}
      </form>
    </main>
  );
}

/** One stream that divides: where each band starts and ends, and how wide it is. A picture, not data. */
const BANDS = [[118, 40, 76, 0.95], [184, 164, 52, 0.7], [226, 262, 30, 0.5], [255, 336, 26, 1], [281, 404, 24, 0.32]] as const;
const Bands = () => (
  <svg className="door-bands" viewBox="0 0 800 440" preserveAspectRatio="none" aria-hidden="true">
    {BANDS.map(([from, to, wide, strength], i) => <path key={from} className={i === 3 ? 'spent' : undefined} pathLength={1} d={`M-10 ${from}C340 ${from} 380 ${to} 810 ${to}`} strokeWidth={wide} strokeOpacity={strength} />)}
  </svg>
);
