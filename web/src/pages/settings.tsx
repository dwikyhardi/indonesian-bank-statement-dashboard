import { useState, type FormEvent } from 'react';
import type { Account } from '../../../shared/api.ts';
import { formatDate } from '../../../shared/dates.ts';
import { useApp } from '../app.tsx';
import { ACCOUNT_TYPES } from '../roles.ts';
import { Button, Card, Choice, Dialog, Empty, Field, Input, LinkButton, Money, Notice, PageHead, Select, Tabs } from '../ui.tsx';
import { Backup } from './backup.tsx';
import { Categories } from './categories.tsx';
import './settings.css';

const count = (n: number, one: string) => `${n.toLocaleString('id-ID')} ${one}${n === 1 ? '' : 's'}`;

export default function Settings() {
  const { state, mode, setMode, send, toast } = useApp();
  const [busy, setBusy] = useState(false);
  const [erase, setErase] = useState(false);
  const demo = mode === 'demo';
  const reset = () => {
    setBusy(true);
    send('demo/reset', {}).then(() => toast('Demo data is back to how it started.'), () => {}).finally(() => setBusy(false));
  };
  return (
    <div className="settings-page">
      <PageHead title="Settings & data" help={
        <>
          <h3>Back up and restore</h3>
          <p>An encrypted backup is everything in one file, locked with a password you choose. The password is not kept anywhere: without it nobody can open the file, not even this app.</p>
          <p>Restore a backup under Your data. The app checks the whole file first, so a wrong password or a damaged file changes nothing. Your data from before is kept in the data folder as <code>real-before-restore-</code> with the date and time, until Delete everything. Your password stays, and you stay signed in.</p>
          <h3>Restore a plain backup by hand</h3>
          <p>This works for plain backups only, such as one larger than 20 MB. An encrypted backup is restored in the app.</p>
          <ol>
            <li>Stop the app.</li>
            <li>In the data folder, delete <code>real.db</code>, <code>real.db-wal</code> and <code>real.db-shm</code>. The last two may not be there.</li>
            <li>Copy the backup file into that folder and name it <code>real.db</code>.</li>
            <li>Start the app again. Your password stays the same.</li>
          </ol>
          <h3>Where your data lives</h3>
          <p>On this computer only, in the folder <code>.money-dashboard</code> in your home folder, unless the app was started with another <code>MONEY_DATA_DIR</code>. Statement files and PDF passwords are never kept.</p>
          <p>The files in that folder are not encrypted. Anyone who can use your account on this computer can read them without the password of this app, so turn on FileVault or other disk encryption.</p>
        </>
      } />
      <Tabs label="Settings" tabs={[{ id: 'accounts', name: 'Accounts', count: state.accounts.length }, { id: 'categories', name: 'Categories' }, { id: 'look', name: 'Appearance & demo' }, { id: 'data', name: 'Your data' }]}>
        {(tab) => tab === 'accounts' ? <Accounts /> : tab === 'categories' ? <Categories /> : tab === 'look' ? (
          <div className="grid-2">
            <Appearance />
            <Card title="Demo mode" sub="Made-up accounts and transactions in a separate database. Your own data is never mixed in.">
              <div className="row">
                <Button kind={demo ? 'primary' : 'plain'} onClick={() => setMode(demo ? 'real' : 'demo')}>{demo ? 'Use my own data' : 'Show demo data'}</Button>
                {demo && <Button busy={busy} onClick={reset}>Reset demo data</Button>}
              </div>
            </Card>
          </div>
        ) : (
          <>
            <Backup />
            <Card title={demo ? 'Unencrypted files of the demo data' : 'Unencrypted files'}>
              <div className="data">
                <Notice tone="warn">These files are not encrypted. Anyone who gets one can read every transaction in it, so keep them somewhere private.</Notice>
                <div className="downloads">
                  <LinkButton icon="import" href={`/api/${mode}/backup.db`} download>Plain backup</LinkButton><p>Everything in one database file, without a password. Less safe than the encrypted backup.</p>
                  <LinkButton icon="import" href={`/api/${mode}/export.csv`} download>Transactions as CSV</LinkButton><p>For a spreadsheet: date, account, amount, merchant, category.</p>
                  <LinkButton icon="import" href={`/api/${mode}/export.json`} download>Everything as JSON</LinkButton><p>For other programs. Amounts are in sen, 1/100 rupiah.</p>
                </div>
              </div>
            </Card>
            <Card title="Delete everything" className="danger-zone">
              {demo ? <p>You are looking at demo data. Switch to your own data to delete it.</p> : (
                <div className="row"><p>Removes all accounts, transactions and settings from this computer.</p><Button kind="danger" icon="trash" onClick={() => setErase(true)}>Delete everything…</Button></div>
              )}
            </Card>
          </>
        )}
      </Tabs>
      {erase && <Erase onClose={() => setErase(false)} />}
    </div>
  );
}

function Accounts() {
  const { state, send, toast } = useApp();
  const [edit, setEdit] = useState<Account | 'new' | null>(null);
  const [drop, setDrop] = useState<Account | null>(null);
  const [busy, setBusy] = useState(false);
  const run = (what: Promise<unknown>, text: string, close: () => void) => {
    setBusy(true);
    what.then(() => (toast(text), close()), () => {}).finally(() => setBusy(false));
  };
  const save = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    run(send('accounts', { id: edit === 'new' ? undefined : edit!.id, name: f.get('name'), type: f.get('type'), institution: f.get('institution') }), 'Account saved.', () => setEdit(null));
  };
  return (
    <Card aside={<Button icon="plus" onClick={() => setEdit('new')}>Add an account</Button>}>
      {!state.accounts.length ? <Empty>No accounts yet. Importing a statement adds one.</Empty> : (
        <ul className="accounts">
          {state.accounts.map((a) => (
            <li key={a.id}>
              <div><b>{a.name}</b><small>{ACCOUNT_TYPES.find((t) => t[0] === a.type)?.[1]}{a.institution && ` · ${a.institution}`}{a.last4 && ` · ends in ${a.last4}`}</small></div>
              <div className="amount">{a.balance === null ? <span className="muted">No balance</span> : <Money value={a.balance} strong />}<small>{a.balanceDate ? `on ${formatDate(a.balanceDate)}` : ''}</small></div>
              <span className="row"><Button kind="ghost" small onClick={() => setEdit(a)} aria-label={`Edit ${a.name}`}>Edit</Button><Button kind="ghost" small icon="trash" onClick={() => setDrop(a)} aria-label={`Delete ${a.name}`} title="Delete" /></span>
            </li>
          ))}
        </ul>
      )}
      {edit && (
        <Dialog title={edit === 'new' ? 'Add an account' : 'Edit account'} onClose={() => setEdit(null)}>
          <form className="form" onSubmit={save}>
            <Field label="Name"><Input name="name" required maxLength={60} defaultValue={edit === 'new' ? '' : edit.name} autoFocus /></Field>
            <Field label="Type" hint="Credit cards and loans count as debt."><Select name="type" defaultValue={edit === 'new' ? 'bank' : edit.type} options={ACCOUNT_TYPES} /></Field>
            <Field label="Bank or provider (optional)" hint={edit !== 'new' && edit.last4 ? 'Used to recognise the next statement of this account.' : undefined}><Input name="institution" maxLength={60} defaultValue={edit === 'new' ? '' : edit.institution} /></Field>
            <div className="row end"><Button onClick={() => setEdit(null)}>Cancel</Button><Button kind="primary" type="submit" busy={busy}>Save</Button></div>
          </form>
        </Dialog>
      )}
      {drop && (
        <Dialog title={`Delete “${drop.name}”?`} onClose={() => setDrop(null)}>
          <p>This removes the account with <b>{count(drop.transactions, 'transaction')}</b> and <b>{count(drop.statements, 'imported statement')}</b>, and the categories, notes, balances and debt terms that belong to it. It cannot be undone, except from a backup.</p>
          <div className="row end"><Button onClick={() => setDrop(null)}>Keep it</Button><Button kind="danger" busy={busy} onClick={() => run(send('accounts/delete', { id: drop.id }), 'Account deleted.', () => setDrop(null))}>Delete account</Button></div>
        </Dialog>
      )}
    </Card>
  );
}

type Theme = 'system' | 'light' | 'dark';
function Appearance() {
  const [theme, setTheme] = useState<Theme>(() => (document.documentElement.dataset.theme as Theme | undefined) ?? 'system');
  const choose = (t: Theme) => {
    setTheme(t);
    if (t === 'system') delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = t;
    try {
      if (t === 'system') localStorage.removeItem('theme');
      else localStorage.setItem('theme', t);
    } catch { /* private window: the choice lasts until the page is closed */ }
  };
  return (
    <Card title="Appearance">
      <Choice legend="Colours" quiet value={theme} onChange={choose} options={[['system', 'Follow this device'], ['light', 'Light'], ['dark', 'Dark']]} />
    </Card>
  );
}

function Erase({ onClose }: { onClose: () => void }) {
  const { send, toast } = useApp();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const run = (e: FormEvent) => {
    e.preventDefault();
    if (text !== 'DELETE') return;
    setBusy(true);
    send('erase', { confirm: text }).then(() => (toast('Everything was deleted.'), onClose()), () => setBusy(false));
  };
  return (
    <Dialog title="Delete everything?" onClose={onClose}>
      <form className="form" onSubmit={run}>
        <p>This cannot be undone. It removes your own data from this computer: all accounts, transactions, imports, categories, budgets, debt terms, planned items and saved layouts, and the safety copies made before a restore or an update. The demo data goes too.</p>
        <p>These stay: your password, and any export or backup you already downloaded. Delete those files yourself if you no longer want them.</p>
        <Field label="Type DELETE to confirm"><Input value={text} onChange={(e) => setText(e.target.value)} autoComplete="off" autoCapitalize="characters" spellCheck={false} autoFocus /></Field>
        <div className="row end"><Button onClick={onClose}>Cancel</Button><Button kind="danger" type="submit" busy={busy} disabled={text !== 'DELETE'}>Delete everything</Button></div>
      </form>
    </Dialog>
  );
}
