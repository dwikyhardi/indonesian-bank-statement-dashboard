// Making an encrypted backup and restoring one, in the "Your data" tab of Settings.
import { useState, type FormEvent, type ReactNode } from 'react';
import { ApiError } from '../api.ts';
import { useApp } from '../app.tsx';
import { Button, Card, Dialog, Field, Icon, Input, Notice, type IconName } from '../ui.tsx';

const LIMIT = 20 * 1024 * 1024;

/** `request()` reads only JSON; a backup comes back as a file, saved through a link to it. */
async function download(path: string, body: unknown) {
  const res = await fetch(`/api/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).catch(() => {
    throw new ApiError('The app is not answering. Check that it is still running.', 0);
  });
  if (!res.ok) {
    if (res.status === 401) window.dispatchEvent(new Event('signed-out'));
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    throw new ApiError(data.error ?? 'Something went wrong.', res.status);
  }
  const link = document.createElement('a');
  link.href = URL.createObjectURL(await res.blob());
  link.download = /filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') ?? '')?.[1] ?? 'money-backup.mdbk';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
}

const base64 = (file: File) => new Promise<string>((done, fail) => {
  const r = new FileReader();
  r.onload = () => done(String(r.result).split(',')[1] ?? '');
  r.onerror = () => fail(new ApiError('This file could not be read from the disk.', 0));
  r.readAsDataURL(file);
});

/** One setting or file: what it is on the left, what you can do on the right. */
export const SettingRow = ({ icon, title, text, children }: { icon: IconName; title: string; text: string; children: ReactNode }) => (
  <li><span className="mark plain" aria-hidden="true"><Icon name={icon} /></span><div><b>{title}</b><small>{text}</small></div><span className="row">{children}</span></li>
);

export function Backup() {
  const { mode } = useApp();
  const [open, setOpen] = useState<'make' | 'restore' | null>(null);
  const demo = mode === 'demo';
  return (
    <Card title={demo ? 'Backup of the demo data' : 'Backup'}>
      <ul className="set-rows">
        <SettingRow icon="lock" title="Encrypted backup" text="Everything in one file, locked with a password you choose. The safe way to keep a copy."><Button kind="primary" onClick={() => setOpen('make')}>Back up…</Button></SettingRow>
        <SettingRow icon="repeat" title="Restore a backup" text={demo ? 'Switch to your own data to restore a backup.' : 'Replaces your own data with a backup. A safety copy of your data is kept.'}><Button disabled={demo} onClick={() => setOpen('restore')}>Restore…</Button></SettingRow>
      </ul>
      {open === 'make' && <MakeBackup onClose={() => setOpen(null)} />}
      {open === 'restore' && <Restore onClose={() => setOpen(null)} />}
    </Card>
  );
}

function MakeBackup({ onClose }: { onClose: () => void }) {
  const { path, toast } = useApp();
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (password !== again) return setError('The two passwords are not the same.');
    setBusy(true);
    setError(null);
    try {
      await download(path('backup'), { password });
      toast('The encrypted backup is downloaded.');
      onClose();
    } catch (x) {
      setError((x as Error).message);
      setBusy(false);
    }
  };
  return (
    <Dialog title="Encrypted backup" onClose={onClose}>
      <form className="form" onSubmit={save}>
        <p>Everything in one file, locked with this password. Keep the file somewhere other than this computer.</p>
        <Notice tone="warn">If you lose this password, nobody can open the backup: not you, not this app, not anyone else. It is not kept anywhere, so write it down somewhere safe.</Notice>
        <Field label="Password for this backup" hint="At least 10 characters. It may differ from your sign-in password.">
          <Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" minLength={10} required autoFocus />
        </Field>
        <Field label="Type it again"><Input type="password" value={again} onChange={(e) => setAgain(e.target.value)} autoComplete="new-password" required /></Field>
        {error && <Notice tone="bad">{error}</Notice>}
        <div className="row end"><Button onClick={onClose}>Cancel</Button><Button kind="primary" type="submit" busy={busy}>Download backup</Button></div>
      </form>
    </Dialog>
  );
}

function Restore({ onClose }: { onClose: () => void }) {
  const { send, toast } = useApp();
  const [file, setFile] = useState<{ file: File; locked: boolean } | null>(null);
  const [password, setPassword] = useState('');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  // An encrypted backup starts with these four letters; anything else the server checks as a plain one.
  const choose = async (f: File | undefined) => setFile(f ? { file: f, locked: (await f.slice(0, 4).text()) === 'MDBK' } : null);
  const big = !!file && file.file.size > LIMIT;
  const run = async (e: FormEvent) => {
    e.preventDefault();
    if (!file || big || text !== 'RESTORE') return;
    setBusy(true);
    try {
      await send('backup/restore', { file: await base64(file.file), password: file.locked ? password : undefined, confirm: text });
      toast('Your data is restored from the backup.');
      onClose();
    } catch {
      setBusy(false);
    }
  };
  return (
    <Dialog title="Restore a backup?" onClose={onClose}>
      <form className="form" onSubmit={run}>
        <p>This replaces all your own data with the data in the backup. Your password stays, and so does the demo data.</p>
        <Notice tone="warn">Your data as it is now is kept in the data folder as a safety copy, <code>real-before-restore-</code> with the date and time, until Delete everything.</Notice>
        <Field label="Backup file" hint={big ? 'This file is larger than 20 MB. Restore it by hand, as How this works explains.' : 'An encrypted backup (.mdbk) or a plain one (.db), up to 20 MB.'}>
          <Input type="file" accept=".mdbk,.db" onChange={(e) => void choose(e.target.files?.[0])} required />
        </Field>
        {file?.locked && <Field label="Password of this backup"><Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="off" required /></Field>}
        <Field label="Type RESTORE to confirm"><Input value={text} onChange={(e) => setText(e.target.value)} autoComplete="off" autoCapitalize="characters" spellCheck={false} /></Field>
        <div className="row end"><Button onClick={onClose}>Cancel</Button><Button kind="danger" type="submit" busy={busy} disabled={!file || big || text !== 'RESTORE'}>Restore</Button></div>
      </form>
    </Dialog>
  );
}
