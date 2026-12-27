import { useState, type FormEvent } from 'react';
import { request } from './api.ts';
import { Button, Field, Input, Notice } from './ui.tsx';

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
    <main className="lonely">
      <form className="signin" onSubmit={submit}>
        <img src="/icon.svg" alt="" width="44" height="44" />
        <h1>{needsSetup ? 'See where your money goes' : 'Money'}</h1>
        {needsSetup && !canSetUp ? (
          <Notice tone="info">No password is set yet. Open the app on the computer it runs on and choose one there.</Notice>
        ) : (
          <>
            {needsSetup && (
              <>
                <p>Money reads your bank and card statements and shows what came in and what it went to. It all stays on this computer: no account, no bank login, nothing sent anywhere.</p>
                <p className="muted">Choose a password for opening the app. It cannot be recovered by email, so keep it somewhere safe. It does not lock the files on the disk: turn on FileVault or other disk encryption for that.</p>
              </>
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
