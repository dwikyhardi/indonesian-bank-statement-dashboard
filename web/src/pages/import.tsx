import { useEffect, useMemo, useRef, useState, type DragEvent, type ReactNode } from 'react';
import { reconcile } from '../../../server/import/statement.ts';
import type { Mapping, Reconciliation, SkippedLine } from '../../../server/import/types.ts';
import { formatDate, isISO, todayJakarta } from '../../../shared/dates.ts';
import { formatIDR, parseInput } from '../../../shared/money.ts';
import { ApiError, request } from '../api.ts';
import { useApp, useDb } from '../app.tsx';
import { ColumnEditor, CsvColumns, type PageView } from '../columns.tsx';
import { ACCOUNT_TYPES, columnsOf, complete, rolesOf, type Role } from '../roles.ts';
import { Button, Card, Dialog, Empty, Field, Icon, Money, Notice, PageHead, Spinner, Stale, Stat } from '../ui.tsx';
import './import.css';

type Sample = 'csv' | 'pdf' | 'locked';
interface Source { name: string; file?: File; sample?: Sample }
interface Opened {
  id: string; kind: 'csv' | 'pdf'; source: 'built-in' | 'saved' | 'guess'; savedId: number | null;
  format: { label: string; institution: string; accountType: string; last4: string | null } | null;
  mapping: Mapping; accountId: number | null; pages: { width: number; height: number }[] | null; seenBefore: string | null; scanned: boolean; unread: number[];
}
interface PreviewRow {
  i: number; date: string; time: string | null; description: string; amount: number; balance: number | null; src: string;
  status: 'new' | 'known' | 'possible'; match: { id: number; description: string } | null; unsure?: boolean;
}
interface Preview {
  periodStart: string | null; periodEnd: string | null; rows: PreviewRow[]; skipped: SkippedLine[]; reconciliation: Reconciliation;
  grid: string[][] | null; gridRows: number; page: PageView | null; scan: { ready: boolean; reason: string | null } | null;
}
interface Saved { importId: number; added: number; known: number; leftOut: number; status: string; name: string; scanned: boolean }
interface ImportRow {
  id: number; account: string; account_type: string; label: string; kind: 'csv' | 'pdf' | 'scan'; period_start: string | null; period_end: string | null;
  opening: number | null; closing: number | null; difference: number | null; status: Reconciliation['status']; balances_checked: number; balances_broken: number;
  rows_total: number; rows_new: number; rows_known: number; rows_left_out: number; created_at: string;
}
interface Imports { imports: ImportRow[]; gaps: { accountId: number; after: string; before: string; difference: number }[]; mappings: { id: number; name: string; kind: string }[]; builtIn: string[] }

const many = (n: number, one: string, more = `${one}s`) => `${n.toLocaleString('id-ID')} ${n === 1 ? one : more}`;
/** SQLite stores the moment in UTC. */
const savedOn = (at: string) => formatDate(todayJakarta(new Date(`${at.replace(' ', 'T')}Z`)));
const period = (a: string | null, b: string | null) => (a && b ? (a === b ? formatDate(a) : `${formatDate(a)} to ${formatDate(b)}`) : b ? `up to ${formatDate(b)}` : 'Period not known');

export default function Import() {
  return <div className="import-page"><Pages /></div>;
}

function Pages() {
  const { mode } = useApp();
  const [queue, setQueue] = useState<Source[]>([]);
  const [total, setTotal] = useState(0);
  const [saved, setSaved] = useState<Saved[]>([]);
  const imports = useDb<Imports>('imports');
  const choose = (list: Source[]) => {
    if (!list.length) return;
    setQueue(list);
    setTotal(list.length);
    setSaved([]);
  };
  const next = (s?: Saved) => {
    if (s) setSaved((x) => [...x, s]);
    setQueue((q) => q.slice(1));
    window.scrollTo(0, 0);
  };
  if (queue[0]) return <Session key={total - queue.length} source={queue[0]} at={total - queue.length + 1} total={total} layouts={imports.data?.mappings ?? []} onNext={next} onStop={() => setQueue([])} />;
  return (
    <>
      <PageHead title="Import" sub="Read a statement, check it, then save it. Files are read on this computer and nothing is sent anywhere." />
      {saved.length > 0 && <Finished list={saved} />}
      {mode === 'demo' ? <Samples onChoose={choose} /> : <DropZone onChoose={choose} />}
      {imports.error && <Notice tone="bad">{imports.error}</Notice>}
      {imports.data ? <><History data={imports.data} /><CanRead data={imports.data} /></> : !imports.error && <Spinner />}
    </>
  );
}

// ---- choosing files ----------------------------------------------------------------------------

function DropZone({ onChoose }: { onChoose: (s: Source[]) => void }) {
  const [over, setOver] = useState(false);
  const take = (files: FileList | null) => onChoose([...(files ?? [])].map((file) => ({ name: file.name, file })));
  useEffect(() => {
    // A file dropped beside the box would otherwise open in the browser and leave the app.
    const stop = (e: Event) => e.preventDefault();
    window.addEventListener('dragover', stop);
    window.addEventListener('drop', stop);
    return () => (window.removeEventListener('dragover', stop), window.removeEventListener('drop', stop));
  }, []);
  const drag = (on: boolean) => (e: DragEvent) => (e.preventDefault(), setOver(on));
  return (
    <label className={over ? 'drop over' : 'drop'} onDragOver={drag(true)} onDragLeave={drag(false)} onDrop={(e) => (drag(false)(e), take(e.dataTransfer.files))}>
      <input type="file" multiple accept=".csv,.txt,.pdf,text/csv,application/pdf" className="sr" onChange={(e) => (take(e.target.files), (e.target.value = ''))} />
      <Icon name="import" size={26} />
      <b>Choose statements, or drop them here</b>
      <span className="muted">CSV or PDF, up to 20 MB each. Several files are handled one after another.</span>
    </label>
  );
}

const SAMPLES: [Sample, string, string][] = [['csv', 'Sample CSV', 'Separate columns for money in and out'], ['pdf', 'Sample PDF', 'A statement with text, one page'], ['locked', 'Locked sample PDF', 'Opens with the password “contoh”']];
function Samples({ onChoose }: { onChoose: (s: Source[]) => void }) {
  const { setMode } = useApp();
  return (
    <Card title="Try an import with a made-up statement" sub="Demo data gets thrown away, so it never takes a real statement.">
      <div className="samples">{SAMPLES.map(([sample, name, text]) => <button key={sample} type="button" onClick={() => onChoose([{ name, sample }])}><Icon name={sample === 'locked' ? 'lock' : 'import'} /><b>{name}</b><small>{text}</small></button>)}</div>
      <div className="row"><span className="muted">Ready for your own statements?</span><Button onClick={() => setMode('real')}>Use my own data</Button></div>
    </Card>
  );
}

function Finished({ list }: { list: Saved[] }) {
  return (
    <Card title={list.length === 1 ? 'Statement saved' : `${list.length} statements saved`}>
      <ul className="lines">
        {list.map((s) => (
          <li key={s.importId}>
            <span><b>{s.name}</b><small>{many(s.added, 'new transaction')}, {s.known} already stored{s.leftOut ? `, ${s.leftOut} left out` : ''}</small></span>
            {s.scanned && <span className="tag warn">Read from a scan</span>}
            <Verdict status={s.status} />
            <a href={`#/transactions?import=${s.importId}`}>See transactions</a>
          </li>
        ))}
      </ul>
    </Card>
  );
}

const Verdict = ({ status, difference }: { status: string; difference?: number | null }) =>
  status === 'ok' ? <span className="tag good"><Icon name="check" size={13} /> Adds up</span>
  : status === 'mismatch' ? <span className="tag bad"><Icon name="warn" size={13} /> {difference ? `Off by ${formatIDR(Math.abs(difference))}` : 'Does not add up'}</span>
  : <span className="tag warn">Not checked</span>;

// ---- what was imported before ------------------------------------------------------------------

function History({ data }: { data: Imports }) {
  const { state, send, toast } = useApp();
  const [all, setAll] = useState(false);
  const [undo, setUndo] = useState<ImportRow | null>(null);
  const [drop, setDrop] = useState<Imports['mappings'][number] | null>(null);
  const [busy, setBusy] = useState(false);
  const wrong = data.imports.filter((i) => i.status === 'mismatch');
  const shown = all ? data.imports : data.imports.filter((x, i) => i < 10 || x.status === 'mismatch');
  const act = (what: Promise<unknown>, close: () => void) => {
    setBusy(true);
    what.then(close, () => {}).finally(() => setBusy(false));
  };
  return (
    <>
      <Card title="Imported statements" sub={data.imports.length ? `${many(data.imports.length, 'statement')}, newest period first` : undefined}>
        {wrong.length > 0 && <Notice tone="bad">{wrong.length === 1 ? 'One statement does' : `${wrong.length} statements do`} not add up. Totals that include {wrong.length === 1 ? 'it' : 'them'} may be wrong. Undo the import and read the file again, or compare it with the bank.</Notice>}
        {data.gaps.map((g) => (
          <Notice key={`${g.accountId}${g.after}`} tone="warn">
            <b>{state.accounts.find((a) => a.id === g.accountId)?.name}</b>: a statement seems to be missing between {formatDate(g.after)} and {formatDate(g.before)}. The balance changes by {formatIDR(g.difference, { sign: true })} in between.
          </Notice>
        ))}
        {!data.imports.length ? <Empty>Nothing imported yet.</Empty> : (
          <table className="history stack">
            <thead><tr><th>Account</th><th>Period</th><th>Transactions</th><th>Balance check</th><th><span className="sr">Actions</span></th></tr></thead>
            <tbody>
              {shown.map((i) => (
                <tr key={i.id}>
                  <td><b>{i.account}</b><small>{i.label}{i.kind === 'scan' && <span className="tag warn">Read from a scan</span>}</small></td>
                  <td>{period(i.period_start, i.period_end)}<small>Imported {savedOn(i.created_at)}</small></td>
                  <td>{i.rows_new} new<small>{i.rows_known} already stored{i.rows_left_out ? `, ${i.rows_left_out} left out` : ''}</small></td>
                  <td><Verdict status={i.status} difference={i.difference} />{i.balances_broken > 0 && <small>{i.balances_broken} of {i.balances_checked} running balances do not follow</small>}</td>
                  <td className="acts"><a href={`#/transactions?import=${i.id}`}>Transactions</a><Button kind="ghost" onClick={() => setUndo(i)}>Undo</Button></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {shown.length < data.imports.length && <Button onClick={() => setAll(true)}>Show all {data.imports.length}</Button>}
      </Card>
      {data.mappings.length > 0 && (
        <Card title="Your saved layouts" sub="Files with the same headings are read this way.">
          <ul className="lines">{data.mappings.map((m) => <li key={m.id}><span><b>{m.name}</b><small>{m.kind.toUpperCase()}</small></span><Button kind="ghost" icon="trash" onClick={() => setDrop(m)}>Delete</Button></li>)}</ul>
        </Card>
      )}
      {undo && (
        <Dialog title="Undo this import?" sub={`${undo.account}, ${period(undo.period_start, undo.period_end)}`} onClose={() => setUndo(null)}>
          <p>Transactions that only this statement brought in are removed, with the categories and notes you gave them. Transactions that another statement also holds stay. You can import the file again later.</p>
          <div className="row end"><Button onClick={() => setUndo(null)}>Keep it</Button><Button kind="danger" busy={busy} onClick={() => act(send<{ removed: number }>('imports/undo', { id: undo.id }).then((r) => toast(`Import undone. ${many(r.removed, 'transaction')} removed.`)), () => setUndo(null))}>Undo import</Button></div>
        </Dialog>
      )}
      {drop && (
        <Dialog title={`Delete the layout “${drop.name}”?`} onClose={() => setDrop(null)}>
          <p>Nothing you imported changes. The next file like this goes through the column step again.</p>
          <div className="row end"><Button onClick={() => setDrop(null)}>Keep it</Button><Button kind="danger" busy={busy} onClick={() => act(send('mappings/delete', { id: drop.id }), () => setDrop(null))}>Delete layout</Button></div>
        </Dialog>
      )}
    </>
  );
}

const CanRead = ({ data }: { data: Imports }) => (
  <Card title="What can be read">
    <div className="grid-2 can-read">
      <div><h3>Built in, checked against real statements</h3><ul>{data.builtIn.map((b) => <li key={b}><Icon name="check" size={15} /> {b}</li>)}</ul></div>
      <div>
        <h3>Everything else</h3>
        <p>Supported files are CSV and PDFs with text. For any other bank you say once which column is which, and the app can remember it.</p>
        <p>Scanned PDFs need Tesseract on this computer. What is read from a picture is never certain, so you always check those rows before saving.</p>
      </div>
    </div>
  </Card>
);

// ---- one file ----------------------------------------------------------------------------------

const base64 = (file: File) => new Promise<string>((done, fail) => {
  const r = new FileReader();
  r.onload = () => done(String(r.result).split(',')[1] ?? '');
  r.onerror = () => fail(new ApiError('This file could not be read from the disk.', 0));
  r.readAsDataURL(file);
});

function Session({ source, at, total, layouts, onNext, onStop }: { source: Source; at: number; total: number; layouts: Imports['mappings']; onNext: (s?: Saved) => void; onStop: () => void }) {
  const { path } = useApp();
  const [file, setFile] = useState<Opened | null>(null);
  const [problem, setProblem] = useState<ApiError | null>(null);
  const live = useRef<{ gone: boolean; id: string | null }>({ gone: false, id: null });
  const close = (id: string | null) => void (id && request(path('import/close'), { id }).catch(() => {}));
  const open = async (password?: string) => {
    setFile(null);
    setProblem(null);
    try {
      if (source.file && source.file.size > 20 * 1024 * 1024) throw new ApiError('This file is larger than 20 MB.', 413);
      const body = source.file ? { data: await base64(source.file), password } : { sample: source.sample, password };
      const f = await request<Opened>(path('import/open'), body);
      if (live.current.gone) return close(f.id);
      live.current.id = f.id;
      setFile(f);
    } catch (e) {
      setProblem(e as ApiError);
    }
  };
  useEffect(() => {
    live.current.gone = false;
    void open();
    return () => {
      live.current.gone = true;
      close(live.current.id);
    };
  }, []);

  const locked = problem?.code === 'needs-password' || problem?.code === 'wrong-password';
  const leave = (
    <>
      {total > at && <Button onClick={() => onNext()}>Skip this file</Button>}
      <Button kind="ghost" onClick={onStop}>{total > at ? 'Stop here' : 'Cancel'}</Button>
    </>
  );
  return (
    <>
      <PageHead title={file ? 'Check this statement' : 'Import'} sub={<>{source.name}{total > 1 && <> · file {at} of {total}</>}</>} />
      {!file && !problem && <Card><Spinner /><p className="muted">A scanned statement can take a minute.</p></Card>}
      {locked && (
        <Card title="This PDF is locked" sub="The password is used once to open the file. It is not stored.">
          <form className="password" autoComplete="off" onSubmit={(e) => {
            e.preventDefault();
            const input = e.currentTarget.elements.namedItem('password') as HTMLInputElement;
            const password = input.value;
            input.value = '';
            void open(password);
          }}>
            {problem.code === 'wrong-password' && <Notice tone="bad">That password does not open this file. Try again.</Notice>}
            <Field label="PDF password" hint={source.sample ? 'For this sample: contoh' : 'Banks often use a birth date or part of an account number.'}><input name="password" type="password" autoComplete="off" required autoFocus /></Field>
            <div className="row"><Button kind="primary" type="submit" icon="lock">Open</Button>{leave}</div>
          </form>
        </Card>
      )}
      {problem && !locked && <Card><Notice tone="bad">{problem.message}</Notice><div className="row after">{problem.status === 410 && <Button kind="primary" onClick={() => void open()}>Open it again</Button>}{leave}</div></Card>}
      {file && <Review key={file.id} file={file} name={source.name} more={total > at} layout={layouts.find((l) => l.id === file.savedId)?.name ?? ''} leave={leave} onSaved={onNext} onExpired={setProblemAndClose} />}
    </>
  );
  function setProblemAndClose(e: ApiError) {
    setFile(null);
    setProblem(e);
  }
}

// ---- checking and saving -----------------------------------------------------------------------

interface EditRow { key: number; date: string; description: string; out: boolean; amount: string; balance: string }
let nextKey = 1_000_000; // rows that came from the file use their position
const plain = (sen: number) => formatIDR(sen, { symbol: false });
const toEdit = (r: PreviewRow): EditRow => ({ key: r.i, date: r.date, description: r.description, out: r.amount < 0, amount: plain(Math.abs(r.amount)), balance: r.balance === null ? '' : plain(r.balance) });
const finished = (r: EditRow) => isISO(r.date) && !!r.description.trim() && !!parseInput(r.amount) && (!r.balance.trim() || parseInput(r.balance) !== null);
const toRow = (r: EditRow) => ({ date: r.date, description: r.description.trim(), amount: Math.abs(parseInput(r.amount)!) * (r.out ? -1 : 1), balance: r.balance.trim() ? parseInput(r.balance) : null });
/** Names a row by what it says and what it resembles, so a decision never slides to another row. */
const about = (r: PreviewRow) => [r.match?.id, r.date, r.amount, r.description].join('|');

function Review({ file, name, more, layout, leave, onSaved, onExpired }: { file: Opened; name: string; more: boolean; layout: string; leave: ReactNode; onSaved: (s: Saved) => void; onExpired: (e: ApiError) => void }) {
  const { path, send, state } = useApp();
  const [mapping, setMapping] = useState(file.mapping);
  const [account, setAccount] = useState<number | 'new' | ''>(file.accountId ?? (file.format || !state.accounts.length ? 'new' : ''));
  const [fresh, setFresh] = useState({ name: file.format ? `${file.format.institution}${file.format.accountType === 'credit' ? ' card' : ''}${file.format.last4 ? ` ${file.format.last4}` : ''}` : '', type: file.format?.accountType ?? 'bank', institution: file.format?.institution ?? '' });
  const [typed, setTyped] = useState({ opening: '', closing: '', lastDay: '' });
  const [page, setPage] = useState(1);
  const [edited, setEdited] = useState<EditRow[] | null>(null);
  const [used, setUsed] = useState<number[]>([]);
  const [choices, setChoices] = useState<Record<string, 'add' | 'skip'>>({});
  const [saveAs, setSaveAs] = useState(layout);
  const [accept, setAccept] = useState(false);
  const [busy, setBusy] = useState(false);
  const [got, setGot] = useState<{ key: string; data: Preview } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [all, setAll] = useState(file.scanned);
  const [jump, setJump] = useState<number | null>(null);
  const [report, setReport] = useState(false);

  const type = account === 'new' ? fresh.type : state.accounts.find((a) => a.id === account)?.type;
  const owed = type === 'credit' || type === 'loan';
  const usable = !!file.format || complete(mapping.columns);
  const sen = (t: string) => (t.trim() ? parseInput(t) : null);
  const badTyped = (['opening', 'closing'] as const).some((k) => typed[k].trim() && parseInput(typed[k]) === null);
  const unfinished = edited?.findIndex((r) => !finished(r)) ?? -1;
  const body = {
    // Columns still being chosen: ask for the table or page only, its rows are ignored.
    id: file.id, mapping: usable ? mapping : { ...mapping, columns: { date: 0, description: [0], amount: 0 } },
    accountId: typeof account === 'number' ? account : null, newAccount: account === 'new' ? { type: fresh.type } : undefined,
    overrides: { opening: sen(typed.opening), closing: sen(typed.closing), periodEnd: typed.lastDay || null },
    page, rows: edited && unfinished < 0 ? edited.map(toRow) : undefined,
  };
  const key = JSON.stringify(body);
  const turn = useRef(0);
  useEffect(() => {
    if (unfinished >= 0) return;
    const mine = ++turn.current;
    const timer = setTimeout(() => {
      request<Preview>(path('import/preview'), body).then(
        (data) => mine === turn.current && (setGot({ key, data }), setError(null)),
        (e: ApiError) => mine === turn.current && (e.status === 410 ? onExpired(e) : setError(e.message)),
      );
    }, got ? 300 : 0);
    return () => clearTimeout(timer);
  }, [key, unfinished]);
  // The balance check counts again after every change, so an earlier "save anyway" no longer holds.
  useEffect(() => setAccept(false), [key]);
  useEffect(() => {
    if (jump === null) return;
    const row = document.getElementById(`row-${jump}`);
    if (!row) return;
    row.scrollIntoView({ block: 'center' });
    (row.querySelector<HTMLElement>('input') ?? row).focus({ preventScroll: true });
    setJump(null);
  }, [jump, all, edited]);

  const data = got?.data;
  const fromFile = useMemo(() => data?.rows.map(toEdit) ?? [], [data]);
  if (!data) return error ? <Card><Notice tone="bad">{error}</Notice><div className="row after">{leave}</div></Card> : <Card><Spinner /></Card>;
  const current = got.key === key && unfinished < 0 && !error;
  const rows = usable ? data.rows : [];
  const rec = data.reconciliation;
  const scan = data.scan;
  // Rows of one page share a name, so run the same check with positions to find the exact row.
  const first = rec.brokenAt.length && usable ? Number(reconcile(rows.map((r, i) => ({ ...r, src: String(i) })), rec.opening, rec.closing).brokenAt[0]?.split(',')[0] ?? -1) : -1;
  const possible = rows.filter((r) => r.status === 'possible');
  const undecided = possible.filter((r) => !choices[about(r)]).length;
  const adds = (r: PreviewRow) => (choices[about(r)] ?? (r.status === 'new' ? 'add' : 'skip')) === 'add';
  const added = rows.filter(adds).length;
  const decide = (list: PreviewRow[], c: 'add' | 'skip') => setChoices((x) => ({ ...x, ...Object.fromEntries(list.map((r) => [about(r), c])) }));
  const showRow = (i: number) => (setAll(true), setJump(i));
  const edit = (list: EditRow[]) => setEdited(list);

  const why =
    !usable ? 'Choose a date, a description and an amount column.'
    : error ? error
    : account === '' ? 'Choose the account this statement belongs to.'
    : account === 'new' && !fresh.name.trim() ? 'Give the new account a name.'
    : badTyped ? 'Check the balances you typed.'
    : unfinished >= 0 ? `Row ${unfinished + 1} is not complete yet.`
    : !current ? 'Checking…'
    : !rows.length ? 'No transactions were found, so there is nothing to save.'
    : scan && !scan.ready ? (first >= 0 ? `Correct the rows first. The balance breaks at row ${first + 1}.` : scan.reason)
    : undecided ? `Decide about ${many(undecided, 'possible duplicate')}.`
    : !scan && rec.status !== 'ok' && !accept ? 'Look at the balance check first.'
    : null;

  const save = async () => {
    setBusy(true);
    try {
      const out = await send<Omit<Saved, 'name' | 'scanned'>>('import/commit', {
        ...body, newAccount: account === 'new' ? fresh : undefined, saveAs: file.format ? undefined : saveAs,
        choices: Object.fromEntries(rows.flatMap((r, i) => (r.match && choices[about(r)] ? [[i, choices[about(r)]]] : []))),
      });
      onSaved({ ...out, name, scanned: file.scanned });
    } catch (e) {
      setBusy(false);
      if ((e as ApiError).status === 410) onExpired(e as ApiError);
    }
  };

  const columns = !file.format && (
    <MapFile file={file} data={data} mapping={mapping} onChange={setMapping} page={page} onPage={setPage} locked={!!edited} onUnlock={() => (setEdited(null), setUsed([]))}
      lastDay={typed.lastDay} onLastDay={(lastDay) => setTyped({ ...typed, lastDay })} saveAs={saveAs} onSaveAs={setSaveAs} />
  );
  return (
    <>
      {file.seenBefore && <Notice>You imported this same file on {savedOn(file.seenBefore)}. Rows that are already stored are not added twice.</Notice>}
      {file.scanned && <Notice tone="warn"><b>Read from a scan.</b> Digits can be misread. Compare every row with the paper, and correct it here. It can be saved once the balances add up.</Notice>}
      {file.unread.length > 0 && <Notice tone="warn">{file.unread.length === 1 ? `Page ${file.unread[0]} holds` : `Pages ${file.unread.join(', ')} hold`} no text and {file.unread.length === 1 ? 'was' : 'were'} not read.</Notice>}
      {file.source === 'guess' && columns}
      <Card title={file.format?.label ?? (layout || 'Statement')} sub={usable && rows.length ? `${period(data.periodStart, data.periodEnd)} · ${many(rows.length, 'transaction')}` : undefined}
        aside={file.source === 'guess' ? <span className="tag warn">Columns guessed</span> : <span className="tag good"><Icon name="check" size={13} /> {file.source === 'saved' ? 'Your saved layout' : 'Layout recognised'}</span>}>
        <div className="into">
          <Field label="Import into">
            <select value={account} onChange={(e) => setAccount(e.target.value === 'new' || !e.target.value ? (e.target.value as 'new' | '') : Number(e.target.value))}>
              {account === '' && <option value="">Choose an account…</option>}
              {state.accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              <option value="new">New account…</option>
            </select>
          </Field>
          {account === 'new' && (
            <>
              <Field label="Account name"><input value={fresh.name} maxLength={60} onChange={(e) => setFresh({ ...fresh, name: e.target.value })} /></Field>
              <Field label="Type"><select value={fresh.type} onChange={(e) => setFresh({ ...fresh, type: e.target.value })}>{ACCOUNT_TYPES.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></Field>
              {!file.format && <Field label="Bank or provider (optional)"><input value={fresh.institution} maxLength={60} onChange={(e) => setFresh({ ...fresh, institution: e.target.value })} /></Field>}
            </>
          )}
        </div>
        {usable && rows.length > 0 && (
          <Stale when={!current}>
            <BalanceCheck rec={rec} owed={owed} count={rows.length} broken={first} ready={!scan || scan.ready} onShow={() => showRow(first)} typed={typed} always={file.scanned} onType={setTyped} />
            {!scan && rec.status !== 'ok' && (
              <label className="accept"><input type="checkbox" checked={accept} onChange={(e) => setAccept(e.target.checked)} />{rec.status === 'mismatch' ? 'Save it although it does not add up. It stays marked in the import history.' : 'Save it without a balance check.'}</label>
            )}
          </Stale>
        )}
      </Card>
      {file.source === 'saved' && <details className="card fold"><summary>Change how this file is read</summary>{columns}</details>}
      {possible.length > 0 && (
        <Card title={`${many(possible.length, 'row')} may already be stored`} sub="Same day and amount as a stored transaction, but not certainly the same one." className="dups"
          aside={<div className="row"><Button onClick={() => decide(possible, 'skip')}>Skip all</Button><Button onClick={() => decide(possible, 'add')}>Add all</Button></div>}>
          <ul>
            {possible.map((r) => (
              <li key={r.i}>
                <div><b>{r.description}</b><small>{formatDate(r.date)} · stored as “{r.match!.description}”</small></div>
                <Money value={r.amount} sign />
                <fieldset><legend className="sr">{r.description}</legend>{([['skip', 'Skip, same one'], ['add', 'Add, another one']] as const).map(([c, label]) => <label key={c}><input type="radio" name={`dup-${r.i}`} checked={choices[about(r)] === c} onChange={() => decide([r], c)} />{label}</label>)}</fieldset>
              </li>
            ))}
          </ul>
        </Card>
      )}
      <Card title="Transactions in this file" sub={file.scanned ? 'Correct what was misread. Marked rows were hard to read or have an unexpected date.' : undefined}>
        {error && <Notice tone="bad">{error}</Notice>}
        {!usable ? <Empty>Choose a date, a description and an amount column to see the transactions.</Empty>
          : file.scanned ? <ScanRows list={edited ?? fromFile} seen={current ? rows : []} broken={current ? first : -1} onChange={edit} onJump={setJump} />
          : !rows.length ? <Empty>No transactions were found with these columns.</Empty>
          : (
            <Stale when={!current}>
              <table className="rows stack">
                <thead><tr><th>Date</th><th>Description</th><th className="num">Amount</th><th className="num">Balance</th><th>Status</th></tr></thead>
                <tbody>
                  {(all ? rows : rows.slice(0, 12)).map((r, i) => (
                    <tr key={i} id={`row-${i}`} tabIndex={-1} className={[i === first ? 'broken' : '', adds(r) ? '' : 'left'].join(' ')}>
                      <td>{formatDate(r.date)}</td><td>{r.description}</td><td className="num"><Money value={r.amount} sign /></td><td className="num muted">{r.balance === null ? '' : formatIDR(r.balance)}</td>
                      <td><RowStatus row={r} choice={choices[about(r)]} onChoose={(c) => decide([r], c)} />{i === first && <span className="tag bad">Balance breaks here</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {!all && rows.length > 12 && <Button onClick={() => setAll(true)}>Show all {rows.length} rows</Button>}
              {rows.length >= 3000 && <p className="muted">Only the first 3.000 rows are shown. All of them are saved.</p>}
            </Stale>
          )}
      </Card>
      {usable && data.skipped.length > 0 && (
        <Skipped list={data.skipped} open={file.scanned || rec.status !== 'ok'} used={used} onUse={file.scanned ? (line, n) => {
          const list = edited ?? fromFile;
          const down = list.length > 1 && list[0]!.date > list.at(-1)!.date;
          const date = line.draft?.date ?? '';
          const spot = date ? list.findIndex((r) => (down ? r.date < date : r.date > date)) : -1;
          const to = spot < 0 ? list.length : spot;
          setEdited(list.toSpliced(to, 0, { key: nextKey++, date, description: line.draft?.description ?? '', out: true, amount: '', balance: '' }));
          setUsed([...used, n]);
          setJump(to);
        } : undefined} />
      )}
      <p className="muted report-line">Something not read right? <Button kind="ghost" onClick={() => setReport(true)}>Describe this file’s layout</Button></p>
      <div className="save-bar">
        <div role="status">{usable && rows.length > 0 && <b>{added} to add{rows.length - added > 0 && `, ${rows.length - added} not added`}</b>}<small>{why ?? (added ? 'Nothing is saved until you confirm.' : 'Nothing new. Saving only records that this statement was read.')}</small></div>
        {leave}
        <Button kind="primary" icon="check" busy={busy} disabled={!!why} onClick={() => void save()}>{more ? 'Save, next file' : added ? `Save ${many(added, 'transaction')}` : 'Save statement'}</Button>
      </div>
      {report && <Report id={file.id} onClose={() => setReport(false)} />}
    </>
  );
}

function RowStatus({ row, choice, onChoose }: { row: PreviewRow; choice?: 'add' | 'skip'; onChoose: (c: 'add' | 'skip') => void }) {
  if (row.status === 'new') return <span className="tag good">New</span>;
  if (row.status === 'possible') return <span className="tag warn">{choice === 'add' ? 'Will be added' : choice === 'skip' ? 'Will be skipped' : 'Possible duplicate'}</span>;
  return choice === 'add' ? <><span className="tag warn">Will be added again</span><Button kind="ghost" onClick={() => onChoose('skip')}>Undo</Button></> : <><span className="tag">Already stored</span><Button kind="ghost" onClick={() => onChoose('add')}>Add anyway</Button></>;
}

function BalanceCheck({ rec, owed, count, broken, ready, always, onShow, typed, onType }: {
  rec: Reconciliation; owed: boolean; count: number; broken: number; ready: boolean; always: boolean; onShow: () => void;
  typed: { opening: string; closing: string; lastDay: string }; onType: (t: { opening: string; closing: string; lastDay: string }) => void;
}) {
  // A card prints what is owed as a positive number, so show all three numbers that way.
  const show = (v: number | null, sign = false) => (v === null ? <span className="muted">Not in the file</span> : formatIDR(owed ? 0 - v : v, { sign }));
  const good = rec.status === 'ok' && ready && !rec.brokenAt.length;
  const field = (k: 'opening' | 'closing', label: string) => (
    <Field label={label} hint={typed[k].trim() && parseInput(typed[k]) === null ? 'Write it like 1.250.000,50' : undefined}>
      <input inputMode="decimal" value={typed[k]} placeholder={rec[k] === null ? 'As printed' : plain(owed ? 0 - rec[k] : rec[k])} aria-invalid={!!typed[k].trim() && parseInput(typed[k]) === null} onChange={(e) => onType({ ...typed, [k]: e.target.value })} />
    </Field>
  );
  return (
    <div className="check">
      <div className="equation">
        <Stat label={owed ? 'Owed at the start' : 'Opening balance'} value={show(rec.opening)} />
        <i aria-hidden="true">+</i>
        <Stat label={owed ? 'Charges less payments' : 'Money in less money out'} value={show(rec.movement, true)} note={many(count, 'transaction')} />
        <i aria-hidden="true">=</i>
        <Stat label={owed ? 'Owed at the end' : 'Closing balance'} value={show(rec.closing)} />
      </div>
      {good ? (
        <Notice tone="good">{rec.difference === 0 ? 'This statement adds up exactly.' : 'Every printed balance follows from the one before.'}{rec.difference === 0 && rec.checkedBalances > 0 && ` All ${rec.checkedBalances} running balances match too.`}</Notice>
      ) : rec.status === 'unknown' ? (
        <Notice tone="warn">The file does not hold enough balances to check this. Type the opening and closing balance printed on the statement to check it.</Notice>
      ) : (
        <Notice tone={rec.status === 'mismatch' ? 'bad' : 'warn'} action={broken >= 0 && <Button onClick={onShow}>Show row {broken + 1}</Button>}>
          {rec.difference ? <><b>Off by {formatIDR(Math.abs(rec.difference))}.</b> A transaction may be missing or misread. </> : rec.difference === null && rec.status === 'ok' ? 'Type the opening and closing balance printed on the statement. ' : null}
          {broken >= 0 && `The running balance first stops matching at row ${broken + 1}.`}
        </Notice>
      )}
      {(always || rec.status !== 'ok' || typed.opening || typed.closing) && <div className="into">{field('opening', owed ? 'Owed at the start, as printed' : 'Opening balance, as printed')}{field('closing', owed ? 'Owed at the end, as printed' : 'Closing balance, as printed')}</div>}
    </div>
  );
}

/** Rows read from a picture: every cell can be corrected. */
function ScanRows({ list, seen, broken, onChange, onJump }: { list: EditRow[]; seen: PreviewRow[]; broken: number; onChange: (l: EditRow[]) => void; onJump: (i: number) => void }) {
  const set = (i: number, part: Partial<EditRow>) => onChange(list.with(i, { ...list[i]!, ...part }));
  const addAfter = (i: number) => {
    onChange(list.toSpliced(i + 1, 0, { key: nextKey++, date: list[i]?.date ?? '', description: '', out: true, amount: '', balance: '' }));
    onJump(i + 1);
  };
  return (
    <>
      {list.length > 0 && <div className="scan-head" aria-hidden="true"><span /><span>Date</span><span>Description</span><span>Out or in</span><span>Amount</span><span>Balance</span></div>}
      <ol className="scan-rows">
        {list.map((r, i) => {
          const s = seen[i];
          const n = i + 1;
          return (
            <li key={r.key} id={`row-${i}`} tabIndex={-1} className={[i === broken ? 'broken' : '', s?.unsure ? 'unsure' : '', finished(r) ? '' : 'open'].join(' ')}>
              <span className="no">{n}</span>
              <input className="d" type="date" aria-label={`Row ${n}, date`} value={r.date} onChange={(e) => set(i, { date: e.target.value })} />
              <input className="t" aria-label={`Row ${n}, description`} value={r.description} onChange={(e) => set(i, { description: e.target.value })} />
              <select className="o" aria-label={`Row ${n}, direction`} value={r.out ? 'out' : 'in'} onChange={(e) => set(i, { out: e.target.value === 'out' })}><option value="out">Out</option><option value="in">In</option></select>
              <input className="a num" inputMode="decimal" aria-label={`Row ${n}, amount`} placeholder="Amount" aria-invalid={!parseInput(r.amount)} value={r.amount} onChange={(e) => set(i, { amount: e.target.value })} />
              <input className="b num" aria-label={`Row ${n}, balance`} placeholder="Balance" aria-invalid={!!r.balance.trim() && parseInput(r.balance) === null} value={r.balance} onChange={(e) => set(i, { balance: e.target.value })} />
              <span className="x"><Button kind="ghost" icon="plus" aria-label={`Add a row below row ${n}`} title="Add a row below" onClick={() => addAfter(i)} /><Button kind="ghost" icon="trash" aria-label={`Delete row ${n}`} title="Delete this row" onClick={() => onChange(list.toSpliced(i, 1))} /></span>
              {(i === broken || s?.unsure || (s && s.status !== 'new')) && (
                <span className="s">
                  {i === broken && <span className="tag bad">Balance first breaks here. Compare this row and the one before it</span>}
                  {s?.unsure && <span className="tag warn">Check this row</span>}
                  {s?.status === 'known' && <span className="tag">Already stored</span>}
                  {s?.status === 'possible' && <span className="tag warn">Possible duplicate</span>}
                </span>
              )}
            </li>
          );
        })}
      </ol>
      {!list.length && <Empty>No transactions could be read. Add them by hand, or cancel.</Empty>}
      <Button icon="plus" onClick={() => addAfter(list.length - 1)}>Add a row</Button>
    </>
  );
}

function Skipped({ list, open, used, onUse }: { list: SkippedLine[]; open: boolean; used: number[]; onUse?: (l: SkippedLine, n: number) => void }) {
  const order = list.map((l, n) => ({ ...l, n })).sort((a, b) => Number(b.notable) - Number(a.notable));
  const notable = list.filter((l) => l.notable).length;
  return (
    <details className="card fold" open={open && notable > 0}>
      <summary>{many(list.length, 'line')} not read as transactions{notable > 0 && <span className={open ? 'tag warn' : 'tag'}>{notable} with a date or amount</span>}</summary>
      <p className="muted">Headings, totals and notes belong here. A transaction does not.</p>
      <ul className="skipped">
        {order.map((l) => (
          <li key={l.n} className={l.notable ? 'notable' : undefined}>
            <small>{l.src}</small><span>{l.text}</span>
            {onUse && l.notable && (used.includes(l.n) ? <span className="tag">Added as a row</span> : <Button onClick={() => onUse(l, l.n)}>Make it a row</Button>)}
          </li>
        ))}
      </ul>
    </details>
  );
}

// ---- files without a known layout --------------------------------------------------------------

const DELIMITERS = [[',', 'Comma ,'], [';', 'Semicolon ;'], ['\t', 'Tab'], ['|', 'Bar |']] as const;
const ENCODINGS = [['utf-8', 'UTF-8 (usual)'], ['windows-1252', 'Windows-1252 (older Excel)'], ['utf-16le', 'UTF-16 LE'], ['utf-16be', 'UTF-16 BE']] as const;
const ORDERS = [['DMY', 'Day, month, year'], ['MDY', 'Month, day, year'], ['YMD', 'Year, month, day'], ['DM', 'Day and month, no year']] as const;

function Pick<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: readonly (readonly [T, string])[]; onChange: (v: T) => void }) {
  return <Field label={label}><select value={value} onChange={(e) => onChange(e.target.value as T)}>{options.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></Field>;
}

function MapFile({ file, data, mapping: m, onChange, page, onPage, locked, onUnlock, lastDay, onLastDay, saveAs, onSaveAs }: {
  file: Opened; data: Preview; mapping: Mapping; onChange: (m: Mapping) => void; page: number; onPage: (n: number) => void; locked: boolean; onUnlock: () => void;
  lastDay: string; onLastDay: (d: string) => void; saveAs: string; onSaveAs: (s: string) => void;
}) {
  if (locked) return <Card title="Which column is which?"><Notice action={<Button onClick={onUnlock}>Change the columns</Button>}>You have corrected rows by hand. Changing the columns reads the scan again and drops those corrections.</Notice></Card>;
  const { csv, pdf } = m;
  const width = csv ? Math.max(1, ...(data.grid ?? []).map((r) => r.length)) : pdf!.edges.length - 1;
  const roles = rolesOf(m.columns, width);
  const setRoles = (r: Role[]) => onChange({ ...m, columns: columnsOf(r) });
  const lines = data.grid?.slice(0, 14) ?? [];
  return (
    <Card title="Which column is which?" sub="This layout is not built in, so the app guessed. Correct the guess here. The transactions below follow along.">
      <div className="map-options">
        {csv && (
          <>
            <Pick label="Separator" value={csv.delimiter} options={DELIMITERS} onChange={(delimiter) => onChange({ ...m, csv: { ...csv, delimiter } })} />
            <Pick label="Text encoding" value={csv.encoding} options={ENCODINGS} onChange={(encoding) => onChange({ ...m, csv: { ...csv, encoding } })} />
            <Pick label="Headings are on" value={String(csv.headerRow)} options={[['-1', 'No heading line'], ...Array.from({ length: Math.max(lines.length, csv.headerRow + 1) }, (_, i) => [String(i), `Line ${i + 1}`] as const)]} onChange={(v) => onChange({ ...m, csv: { ...csv, headerRow: Number(v) } })} />
          </>
        )}
        <Pick label="Dates are written" value={m.dateOrder} options={ORDERS} onChange={(dateOrder) => onChange({ ...m, dateOrder })} />
        <Pick label="Amounts are written" value={m.decimal} options={[[',', '1.234.567,89'], ['.', '1,234,567.89']] as const} onChange={(decimal) => onChange({ ...m, decimal })} />
        {m.columns.amount !== undefined && <Pick label="An amount without a sign or mark is" value={m.unsigned} options={[['out', 'Money out'], ['in', 'Money in']] as const} onChange={(unsigned) => onChange({ ...m, unsigned })} />}
        {m.dateOrder === 'DM' && <Field label="Last day of the statement" hint="Needed to know the year"><input type="date" value={lastDay} onChange={(e) => onLastDay(e.target.value)} /></Field>}
      </div>
      {csv && data.grid && <CsvColumns grid={data.grid} headerRow={csv.headerRow} roles={roles} onChange={setRoles} />}
      {pdf && data.page && (
        <>
          <ColumnEditor page={data.page} pages={file.pages?.length ?? 1} onPage={onPage} cut={{ edges: pdf.edges, roles }} onChange={(c) => onChange({ ...m, pdf: { ...pdf, edges: c.edges }, columns: columnsOf(c.roles) })} />
          <label className="accept"><input type="checkbox" checked={pdf.merge} onChange={(e) => onChange({ ...m, pdf: { ...pdf, merge: e.target.checked } })} />A line without a date continues the transaction above it</label>
        </>
      )}
      <div className="remember"><Field label="Remember this layout as" hint="Later files with the same headings are read this way. Leave it empty to use it once."><input value={saveAs} maxLength={60} placeholder="For example: Bank Contoh savings" onChange={(e) => onSaveAs(e.target.value)} /></Field></div>
    </Card>
  );
}

function Report({ id, onClose }: { id: string; onClose: () => void }) {
  const { path, toast } = useApp();
  const [text, setText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => void request<{ text: string }>(path('import/describe'), { id }).then((r) => setText(r.text), (e: Error) => setError(e.message)), []);
  const copy = () => navigator.clipboard.writeText(text!).then(() => toast('Copied.'), () => (box.current?.select(), toast('Could not copy. The text is selected, so copy it with the keyboard.', true)));
  return (
    <Dialog className="modal wide" title="This file’s layout" onClose={onClose}>
      <p>This text shows where things stand in the file, so support for it can be added. Every digit is replaced by 9, and every word that is not common statement wording by XXXX. It was made on this computer and is not sent anywhere. Read it through before you share it.</p>
      {error ? <Notice tone="bad">{error}</Notice> : text === null ? <Spinner /> : (
        <>
          <textarea ref={box} className="raw report" readOnly value={text} rows={16} aria-label="Layout report" />
          <div className="row end"><Button onClick={onClose}>Close</Button><Button kind="primary" onClick={() => void copy()}>Copy the text</Button></div>
        </>
      )}
    </Dialog>
  );
}
