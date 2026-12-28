import { Fragment, useEffect, useMemo, useRef, useState, type CSSProperties, type DragEvent, type ReactNode } from 'react';
import { reconcile } from '../../../server/import/statement.ts';
import type { Mapping, Reconciliation, SkippedLine, TypedChoice, TypedEntry } from '../../../server/import/types.ts';
import { addDays, addMonths, diffDays, formatDate, formatMonth, isISO, monthEnd, monthStart, todayJakarta } from '../../../shared/dates.ts';
import { asPrinted, formatIDR } from '../money.ts';
import { parseInput } from '../../../shared/money.ts';
import { ApiError, request } from '../api.ts';
import { go, useApp, useDb } from '../app.tsx';
import { ColumnEditor, CsvColumns, type PageView } from '../columns.tsx';
import { AccountMark } from '../marks.tsx';
import { usePrefs } from '../prefs.ts';
import { Count, ListEnd, useShown, type End } from '../list.tsx';
import { ACCOUNT_TYPES, columnsOf, complete, rolesOf, type Role } from '../roles.ts';
import { Bar, Button, Card, Check, Choice, Dialog, Empty, Field, Icon, Input, LinkButton, Money, MoneyInput, Notice, PageHead, Select, Spinner, Stale, Stat, Tabs, Views } from '../ui.tsx';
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
  periodStart: string | null; periodEnd: string | null; rows: PreviewRow[]; typed: TypedEntry[]; skipped: SkippedLine[]; reconciliation: Reconciliation;
  grid: string[][] | null; gridRows: number; page: PageView | null; scan: { ready: boolean; reason: string | null } | null;
}
interface Saved { importId: number; added: number; known: number; leftOut: number; status: string; name: string; scanned: boolean }
interface ImportRow {
  id: number; account_id: number; account: string; account_type: string; label: string; kind: 'csv' | 'pdf' | 'scan'; period_start: string | null; period_end: string | null;
  opening: number | null; closing: number | null; difference: number | null; status: Reconciliation['status']; balances_checked: number; balances_broken: number;
  rows_total: number; rows_new: number; rows_known: number; rows_left_out: number; created_at: string;
}
interface Imports { imports: ImportRow[]; gaps: { accountId: number; after: string; before: string; difference: number }[]; mappings: { id: number; name: string; kind: string }[]; builtIn: string[] }

const many = (n: number, one: string, more = `${one}s`) => `${n.toLocaleString('id-ID')} ${n === 1 ? one : more}`;
/** SQLite stores the moment in UTC. */
const savedOn = (at: string) => formatDate(todayJakarta(new Date(`${at.replace(' ', 'T')}Z`)));
const period = (a: string | null, b: string | null) => (a && b ? (a === b ? formatDate(a) : `${a.slice(0, 4) === b.slice(0, 4) ? formatDate(a).slice(0, -5) : formatDate(a)} – ${formatDate(b)}`) : b ? `up to ${formatDate(b)}` : 'Period not known');

export default function Import() {
  return <div className="import-page"><Pages /></div>;
}

function Pages() {
  const { mode, state, toast } = useApp();
  const [queue, setQueue] = useState<Source[]>([]);
  const [total, setTotal] = useState(0);
  const [saved, setSaved] = useState<Saved[]>([]);
  const imports = useDb<Imports>('imports');
  useEffect(() => {
    // A file dropped beside the box would otherwise open in the browser and leave the app.
    const stop = (e: Event) => e.preventDefault();
    window.addEventListener('dragover', stop);
    window.addEventListener('drop', stop);
    return () => (window.removeEventListener('dragover', stop), window.removeEventListener('drop', stop));
  }, []);
  const choose = (list: Source[]) => {
    if (!list.length) return;
    setQueue(list);
    setTotal(list.length);
    setSaved([]);
  };
  const next = (s?: Saved) => {
    if (s) {
      setSaved((x) => [...x, s]);
      toast('Statement saved.');
    }
    setQueue((q) => q.slice(1));
    window.scrollTo(0, 0);
  };
  if (queue[0]) return <Session key={total - queue.length} source={queue[0]} at={total - queue.length + 1} total={total} layouts={imports.data?.mappings ?? []} onNext={next} onStop={() => setQueue([])} />;
  return (
    <>
      <PageHead title="Import" help={
        <>
          <p>Read a statement, check it, then save it. Files are read on this computer and nothing is sent anywhere.</p>
          <h3>What can be read</h3>
          <p>Supported files are CSV and PDFs with text. For a bank that is not built in you say once which column is which, and the app can remember it.</p>
          <p>Scanned PDFs need Tesseract on this computer. What is read from a picture is never certain, so you always check those rows before saving.</p>
        </>
      } />
      <Tabs label="Import" tabs={[{ id: 'files', name: 'Add files' }, { id: 'history', name: 'History', count: imports.data?.imports.length }, { id: 'layouts', name: 'Saved layouts', count: imports.data?.mappings.length }]}>
        {(tab) => tab === 'files' ? (
          <>
            {state.mismatches > 0 && <Notice tone="bad" action={<Button onClick={() => go('import?tab=history')}>Show</Button>}>{state.mismatches === 1 ? 'One imported statement does' : `${state.mismatches} imported statements do`} not add up.</Notice>}
            {mode === 'demo' ? <Samples onChoose={choose} /> : <DropZone banks={saved.length ? [] : imports.data?.builtIn ?? []} onChoose={choose} />}
            {saved.length > 0 && <Finished list={saved} imports={imports.data?.imports ?? []} />}
          </>
        ) : (
          <>
            {imports.error && <Notice tone="bad">{imports.error}</Notice>}
            {imports.data ? (tab === 'history' ? <History data={imports.data} /> : <Layouts list={imports.data.mappings} />) : !imports.error && <Spinner />}
          </>
        )}
      </Tabs>
    </>
  );
}

// ---- choosing files ----------------------------------------------------------------------------

/** "BCA account statement, PDF" and the same in CSV become one bank with two kinds of file. */
const byBank = (labels: string[]) => [...Map.groupBy(labels, (l) => l.split(', ')[0]!)].map(([name, all]) => ({ name, kinds: all.map((l) => l.split(', ')[1]) }));

function DropZone({ banks, onChoose }: { banks: string[]; onChoose: (s: Source[]) => void }) {
  const [over, setOver] = useState(false);
  const take = (files: FileList | null) => onChoose([...(files ?? [])].map((file) => ({ name: file.name, file })));
  return (
    <section className={over ? 'hero import-hero over' : 'hero import-hero'} aria-label="Add statements" onDragOver={(e) => (e.preventDefault(), setOver(true))}
      onDragLeave={(e: DragEvent) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setOver(false)} onDrop={(e) => (e.preventDefault(), setOver(false), take(e.dataTransfer.files))}>
      <label className="import-drop">
        <input type="file" multiple accept=".csv,.txt,.pdf,text/csv,application/pdf" className="sr" onChange={(e) => (take(e.target.files), (e.target.value = ''))} />
        <Sheets />
        <strong>{over ? 'Let go to read them' : 'Drop your statements here'}</strong>
        <span className="import-pick"><Icon name="plus" size={16} />Choose files</span>
        <small>PDF or CSV, up to 20 MB each. Several files are handled one after another.</small>
        <small className="import-safe"><Icon name="lock" size={15} />Read on this computer. Nothing is sent anywhere.</small>
      </label>
      {banks.length > 0 && (
        <div className="import-side">
          <h2>Read without any setup</h2>
          <p>Any other bank works too: you say once which column is which, and the app can remember it.</p>
          <ul>{byBank(banks).map((b) => <li key={b.name}><AccountMark type={/card/.test(b.name) ? 'credit' : 'bank'} small /><b>{b.name}</b>{b.kinds.map((k) => <small key={k}>{k}</small>)}</li>)}</ul>
        </div>
      )}
    </section>
  );
}
/** Two sheets with rows, the lower one pushed aside. */
const Sheets = () => (
  <svg className="import-sheets" width="92" height="84" viewBox="0 0 92 84" aria-hidden="true">
    <rect className="back" x="36" y="10" width="46" height="60" rx="7" transform="rotate(9 59 40)" />
    <rect className="front" x="14" y="8" width="50" height="66" rx="8" />
    <path className="lines" d="M24 24h14M24 36h30M24 46h30M24 56h30" /><path className="sum" d="M44 24h10" />
  </svg>
);

const SAMPLES: [Sample, string, string][] = [['csv', 'Sample CSV', 'Separate columns for money in and out'], ['pdf', 'Sample PDF', 'A statement with text, one page'], ['locked', 'Locked sample PDF', 'Opens with the password “contoh”']];
function Samples({ onChoose }: { onChoose: (s: Source[]) => void }) {
  const { setMode } = useApp();
  return (
    <section className="hero import-hero" aria-label="Add a sample statement">
      <div className="import-drop">
        <Sheets />
        <strong>Try it with a made-up statement</strong>
        <small>Demo data gets thrown away, so it never takes a real statement.</small>
        <Button className="hero-pill" onClick={() => setMode('real')}>Use my own data<Icon name="right" size={14} /></Button>
      </div>
      <div className="import-side samples">{SAMPLES.map(([sample, name, text]) => <button key={sample} type="button" onClick={() => onChoose([{ name, sample }])}><span className="mark"><Icon name={sample === 'locked' ? 'lock' : sample === 'csv' ? 'table' : 'list'} /></span><b>{name}</b><small>{text}</small><Icon name="right" size={15} /></button>)}</div>
    </section>
  );
}

const TROUBLE = ['mismatch', 'unknown', 'ok'];
/** What was saved just now, one row a file. Those to look at come first. */
function Finished({ list, imports }: { list: Saved[]; imports: ImportRow[] }) {
  const { rows, end } = useShown(list.toSorted((a, b) => TROUBLE.indexOf(a.status) - TROUBLE.indexOf(b.status)));
  return (
    <Card title={list.length === 1 ? 'Statement saved' : `${list.length} statements saved`} sub={rows.length < list.length && <Count shown={rows.length} total={list.length} one="statement" />}>
      <ul className="import-saved">
        {rows.map((s) => {
          const i = imports.find((x) => x.id === s.importId);
          return (
            <li key={s.importId}>
              <AccountMark type={i?.account_type ?? 'bank'} />
              <span><b>{i?.account ?? s.name}</b><small>{i && `${period(i.period_start, i.period_end)} · `}{s.name}</small></span>
              <span>{many(s.added, 'new transaction')}<small>{s.known} already stored{s.leftOut ? `, ${s.leftOut} left out` : ''}</small></span>
              <span className="marks"><Verdict status={s.status} difference={i?.difference} />{s.scanned && <span className="tag warn">Read from a scan</span>}</span>
              <LinkButton kind="link" small href={`#/transactions?import=${s.importId}`}>See transactions</LinkButton>
            </li>
          );
        })}
      </ul>
      <ListEnd {...end} />
    </Card>
  );
}

const Verdict = ({ status, difference }: { status: string; difference?: number | null }) =>
  status === 'ok' ? <span className="import-ok"><Icon name="check" size={15} />Adds up</span>
  : status === 'mismatch' ? <span className="tag bad"><Icon name="warn" size={13} /> {difference ? `Off by ${formatIDR(Math.abs(difference))}` : 'Does not add up'}</span>
  : <span className="tag warn">Not checked</span>;

// ---- what was imported before ------------------------------------------------------------------

/** Runs the change a dialog asks about, and closes the dialog once it went through. */
function useAct() {
  const [busy, setBusy] = useState(false);
  const act = (what: Promise<unknown>, close: () => void) => {
    setBusy(true);
    what.then(close, () => {}).finally(() => setBusy(false));
  };
  return { busy, act };
}

function History({ data }: { data: Imports }) {
  const { state, send, toast } = useApp();
  const [undo, setUndo] = useState<ImportRow | null>(null);
  const { busy, act } = useAct();
  const wrong = data.imports.filter((i) => i.status === 'mismatch');
  const { rows, end } = useShown([...wrong, ...data.imports.filter((i) => i.status !== 'mismatch')]);
  const group = (i: ImportRow | undefined) => !i ? '' : i.status === 'mismatch' ? 'Does not add up' : i.period_end ? formatMonth(i.period_end) : 'Period not known';
  return (
    <>
      {wrong.length > 0 && <Notice tone="bad">{wrong.length === 1 ? 'One statement does' : `${wrong.length} statements do`} not add up. Totals that include {wrong.length === 1 ? 'it' : 'them'} may be wrong. Undo the import and read the file again, or compare it with the bank.</Notice>}
      {data.gaps.map((g) => (
        <Notice key={`${g.accountId}${g.after}`} tone="warn">
          <b>{state.accounts.find((a) => a.id === g.accountId)?.name}</b>: a statement seems to be missing between {formatDate(g.after)} and {formatDate(g.before)}. The balance changes by {formatIDR(g.difference, { sign: true })} in between.
        </Notice>
      ))}
      {data.imports.length > 0 && <Timeline data={data} />}
      <Card title="Imported statements" sub={data.imports.length > 0 && <Count shown={rows.length} total={data.imports.length} one="statement" />}>
        {!data.imports.length ? <Empty>Nothing imported yet.</Empty> : (
          <>
            <table className="history">
              <thead className="sr"><tr><th>Account</th><th>Period</th><th>Transactions</th><th>Actions</th><th>Balance check</th></tr></thead>
              <tbody>
                {rows.map((i, n) => (
                  <Fragment key={i.id}>
                    {group(i) !== group(rows[n - 1]) && <tr className={i.status === 'mismatch' ? 'month bad' : 'month'}><th colSpan={5} scope="rowgroup">{group(i)}</th></tr>}
                    <tr>
                      <td><span className="import-who"><AccountMark type={i.account_type} /><span><b>{i.account}</b><small>{i.label}{i.kind === 'scan' && <span className="tag warn">Read from a scan</span>}</small></span></span></td>
                      <td>{period(i.period_start, i.period_end)}<small>Imported {savedOn(i.created_at)}</small></td>
                      <td>{i.rows_new} new{(i.rows_known > 0 || i.rows_left_out > 0) && <small>{i.rows_known} already stored{i.rows_left_out ? `, ${i.rows_left_out} left out` : ''}</small>}</td>
                      <td className="acts"><LinkButton kind="link" small href={`#/transactions?import=${i.id}`}>Transactions</LinkButton><Button kind="ghost" small onClick={() => setUndo(i)}>Undo</Button></td>
                      <td className="proof"><Verdict status={i.status} difference={i.difference} />{i.balances_broken > 0 && <small>{i.balances_broken} of {i.balances_checked} running balances do not follow</small>}</td>
                    </tr>
                  </Fragment>
                ))}
              </tbody>
            </table>
            <ListEnd {...end} />
          </>
        )}
      </Card>
      {undo && (
        <Dialog title="Undo this import?" sub={`${undo.account}, ${period(undo.period_start, undo.period_end)}`} onClose={() => setUndo(null)}>
          <p>Transactions that only this statement brought in are removed, with the categories and notes you gave them. So are entries you typed that it took the place of. Transactions that another statement also holds stay. You can import the file again later.</p>
          <div className="row end"><Button onClick={() => setUndo(null)}>Keep it</Button><Button kind="danger" busy={busy} onClick={() => act(send<{ removed: number }>('imports/undo', { id: undo.id }).then((r) => toast(`Import undone. ${many(r.removed, 'transaction')} removed.`)), () => setUndo(null))}>Undo import</Button></div>
        </Dialog>
      )}
    </>
  );
}

/** Which days of the last year each account has a statement for. A gap is marked only where the balances show one. */
function Timeline({ data }: { data: Imports }) {
  const { state } = useApp();
  // A card statement may not print its first day; the search for gaps assumes the same 30 days.
  const dated = data.imports.flatMap((i) => (i.period_end ? [{ ...i, from: i.period_start ?? addDays(i.period_end, -30), to: i.period_end }] : []))
    .sort((a, b) => TROUBLE.indexOf(b.status) - TROUBLE.indexOf(a.status)); // where statements overlap, the one with a problem lies on top
  if (!dated.length) return null;
  const last = dated.reduce((d, i) => (i.to > d ? i.to : d), '');
  const start = dated.reduce((d, i) => (i.from < d ? i.from : d), last);
  const [oldest, newest] = [addMonths(monthStart(last), -11), addMonths(monthStart(last), -5)];
  const from = start < oldest ? oldest : start > newest ? newest : monthStart(start);
  const days = diffDays(monthEnd(last), from) + 1;
  const months: string[] = [];
  for (let m = from; m <= last; m = addMonths(m, 1)) months.push(m);
  const at = (a: string, b: string) => {
    const left = Math.max(0, diffDays(a, from));
    return { left: `${(left / days) * 100}%`, width: `${((diffDays(b, from) + 1 - left) / days) * 100}%` };
  };
  const rows = state.accounts.filter((a) => dated.some((i) => i.account_id === a.id && i.to >= from));
  return (
    <Card title="What you have" sub={start < oldest ? 'The latest 12 months. An empty stretch has no statement, or no transactions.' : 'An empty stretch has no statement, or no transactions.'}
      aside={data.gaps.length > 0 && <span className="import-key"><i />Seems to be missing</span>}>
      <div className="import-time">
        <div className="axis" aria-hidden="true"><span />
          <div>{months.map((m) => <span key={m} style={at(m, monthEnd(m)) as CSSProperties}>{formatMonth(m).slice(0, 3)}</span>)}</div></div>
        <ul>
          {rows.map((a) => (
            <li key={a.id}>
              <span className="name"><AccountMark type={a.type} small /><b>{a.name}</b></span>
              <div className="track">
                {data.gaps.filter((g) => g.accountId === a.id && g.before > from).map((g) => <i key={g.after} className="gap" style={at(addDays(g.after, 1), addDays(g.before, -1))} title={`Seems to be missing: ${formatDate(g.after)} to ${formatDate(g.before)}`} />)}
                {dated.filter((i) => i.account_id === a.id && i.to >= from).map((i) => {
                  const said = `${a.name}, ${period(i.period_start, i.period_end)}: ${i.status === 'ok' ? 'adds up' : i.status === 'mismatch' ? 'does not add up' : 'not checked'}`;
                  return <a key={i.id} href={`#/transactions?import=${i.id}`} className={i.status} style={at(i.from, i.to)} title={said} aria-label={said}>{i.status !== 'ok' && <Icon name="warn" size={14} />}</a>;
                })}
              </div>
            </li>
          ))}
        </ul>
      </div>
    </Card>
  );
}

function Layouts({ list }: { list: Imports['mappings'] }) {
  const { send } = useApp();
  const [drop, setDrop] = useState<Imports['mappings'][number] | null>(null);
  const { busy, act } = useAct();
  const { rows, end } = useShown(list);
  return (
    <>
      <Card title="Your saved layouts" sub="Files with the same headings are read this way.">
        {list.length > 0 && <Count shown={rows.length} total={list.length} one="layout" />}
        {list.length ? <ul className="lines">{rows.map((m) => <li key={m.id}><span className="mark plain" aria-hidden="true"><Icon name={m.kind === 'csv' ? 'table' : 'list'} /></span><span><b>{m.name}</b><small>{m.kind.toUpperCase()}</small></span><Button kind="ghost" small icon="trash" onClick={() => setDrop(m)}>Delete</Button></li>)}</ul>
          : <Empty>No saved layouts yet. A layout is saved with a statement from a bank that is not built in, when you give it a name under “Remember this layout as”.</Empty>}
        <ListEnd {...end} />
      </Card>
      {drop && (
        <Dialog title={`Delete the layout “${drop.name}”?`} onClose={() => setDrop(null)}>
          <p>Nothing you imported changes. The next file like this goes through the column step again.</p>
          <div className="row end"><Button onClick={() => setDrop(null)}>Keep it</Button><Button kind="danger" busy={busy} onClick={() => act(send('mappings/delete', { id: drop.id }), () => setDrop(null))}>Delete layout</Button></div>
        </Dialog>
      )}
    </>
  );
}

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
  const [report, setReport] = useState(false);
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
      <PageHead title={file ? 'Check this statement' : 'Import'} sub={<>{source.name}{total > 1 && <> · file {at} of {total}</>}</>}>{file && <Button kind="ghost" onClick={() => setReport(true)}>Describe this file’s layout</Button>}</PageHead>
      {total > 1 && <Bar value={(at - 0.5) / total} />}
      {!file && !problem && <Card title="Reading the file"><Spinner rows={3} /><p className="muted">A scanned statement can take a minute.</p></Card>}
      {locked && (
        <Card title="This PDF is locked" className="locked" sub="The password is used once to open the file. It is not stored." aside={<span className="mark" aria-hidden="true"><Icon name="lock" /></span>}>
          <form className="form password" autoComplete="off" onSubmit={(e) => {
            e.preventDefault();
            const input = e.currentTarget.elements.namedItem('password') as HTMLInputElement;
            const password = input.value;
            input.value = '';
            void open(password);
          }}>
            {problem.code === 'wrong-password' && <Notice tone="bad">That password does not open this file. Try again.</Notice>}
            <Field label="PDF password" hint={source.sample ? 'For this sample: contoh' : 'Banks often use a birth date or part of an account number.'}><Input name="password" type="password" autoComplete="off" required autoFocus /></Field>
            <div className="row"><Button kind="primary" type="submit" icon="lock">Open</Button>{leave}</div>
          </form>
        </Card>
      )}
      {problem && !locked && <Card><Notice tone="bad">{problem.message}</Notice><div className="row after">{problem.status === 410 && <Button kind="primary" onClick={() => void open()}>Open it again</Button>}{leave}</div></Card>}
      {file && <Review key={file.id} file={file} name={source.name} more={total > at} layout={layouts.find((l) => l.id === file.savedId)?.name ?? ''} leave={leave} onSaved={onNext} onExpired={setProblemAndClose} />}
      {file && report && <Report id={file.id} onClose={() => setReport(false)} />}
    </>
  );
  function setProblemAndClose(e: ApiError) {
    setFile(null);
    setProblem(e);
  }
}

// ---- checking and saving -----------------------------------------------------------------------

type View = 'rows' | 'possible' | 'typed' | 'skipped' | 'columns';
interface EditRow { key: number; date: string; description: string; out: boolean; amount: string; balance: string }
let nextKey = 1_000_000; // rows that came from the file use their position
const plain = (sen: number) => formatIDR(sen, { symbol: false });
const toEdit = (r: PreviewRow): EditRow => ({ key: r.i, date: r.date, description: r.description, out: r.amount < 0, amount: plain(Math.abs(r.amount)), balance: r.balance === null ? '' : plain(r.balance) });
const finished = (r: EditRow) => isISO(r.date) && !!r.description.trim() && !!parseInput(r.amount) && (!r.balance.trim() || parseInput(r.balance) !== null);
const toRow = (r: EditRow) => ({ date: r.date, description: r.description.trim(), amount: Math.abs(parseInput(r.amount)!) * (r.out ? -1 : 1), balance: r.balance.trim() ? parseInput(r.balance) : null });
/** Names a row by what it says and what it resembles, so a decision never slides to another row. */
const about = (r: PreviewRow) => [r.match?.id, r.date, r.amount, r.description].join('|');
/** The same, but different for equal rows: a typed entry gives its place to one of them. */
function eachRow(rows: PreviewRow[]): Map<string, PreviewRow> {
  const seen = new Map<string, number>();
  return new Map(rows.map((r) => {
    const n = seen.get(about(r)) ?? 0;
    seen.set(about(r), n + 1);
    return [`${n}|${about(r)}`, r];
  }));
}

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
  const [answers, setAnswers] = useState<Record<number, string>>({}); // typed entry → a name from `eachRow`, "delete" or "wait"
  const [saveAs, setSaveAs] = useState(layout);
  const [accept, setAccept] = useState(false);
  const [busy, setBusy] = useState(false);
  const [got, setGot] = useState<{ key: string; data: Preview } | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Every row of a scan has to be compared, so it starts there. Otherwise duplicates come first, as they need a decision; without any, the first preview moves on to the rows.
  const [view, setView] = useState<View>(file.scanned ? 'rows' : file.source === 'guess' ? 'columns' : 'possible');
  const [jump, setJump] = useState<string | null>(null);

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
        (data) => {
          if (mine !== turn.current) return;
          setGot({ key, data });
          setError(null);
          // A view whose list is gone gives way to the rows, and does not come back by itself.
          setView((v) => (v === 'possible' && !data.rows.some((r) => r.status === 'possible') ? (data.typed.some((e) => e.row === null) ? 'typed' : 'rows')
            : (v === 'typed' && !data.typed.length) || (v === 'skipped' && !data.skipped.length) ? 'rows' : v));
        },
        (e: ApiError) => mine === turn.current && (e.status === 410 ? onExpired(e) : setError(e.message)),
      );
    }, got ? 300 : 0);
    return () => clearTimeout(timer);
  }, [key, unfinished]);
  // The balance check counts again after every change, so an earlier "save anyway" no longer holds.
  useEffect(() => setAccept(false), [key]);
  // A click that jumps also opens the view and the batch, in the same render, so the target is here by now.
  useEffect(() => {
    if (jump === null) return;
    setJump(null);
    const to = document.getElementById(jump);
    if (!to) return;
    to.scrollIntoView({ block: jump === 'views' ? 'start' : 'center' });
    (to.querySelector<HTMLElement>('[aria-pressed="true"], input') ?? to).focus({ preventScroll: true });
  }, [jump]);

  const data = got?.data;
  const fromFile = useMemo(() => data?.rows.map(toEdit) ?? [], [data]);
  const list = edited ?? fromFile; // only a scan is ever edited, so for other files this is data.rows, one to one
  const shown = useShown(list);
  if (!data) return error ? <Card><Notice tone="bad">{error}</Notice><div className="row after">{leave}</div></Card> : <Card><Spinner /></Card>;
  const current = got.key === key && unfinished < 0 && !error;
  const rows = usable ? data.rows : [];
  const rec = data.reconciliation;
  const scan = data.scan;
  // Rows of one page share a name, so run the same check with positions to find the exact row.
  const first = rec.brokenAt.length && usable ? Number(reconcile(rows.map((r, i) => ({ ...r, src: String(i) })), rec.opening, rec.closing).brokenAt[0]?.split(',')[0] ?? -1) : -1;
  const possible = rows.filter((r) => r.status === 'possible');
  const unsure = rows.filter((r) => r.unsure);
  const undecided = possible.filter((r) => !choices[about(r)]).length;
  const entries = usable ? data.typed : [];
  const named = eachRow(rows);
  const nameAt = new Map([...named].map(([name, r]) => [r.i, name]));
  // What the user chose goes first, then the clear matches. A row takes the place of one entry only.
  const answer = new Map<number, string>(), takenBy = new Map<string, TypedEntry>();
  const chosen = (e: TypedEntry) => { const a = answers[e.id]; return a !== undefined && (named.get(a)?.status === 'new' || a === 'delete' || (a === 'wait' && e.canWait)) ? a : undefined; };
  for (const [list, pick] of [[entries.filter((e) => chosen(e)), chosen], [entries.filter((e) => !chosen(e)), (e: TypedEntry) => (e.row === null ? undefined : nameAt.get(e.row))]] as const) {
    for (const e of list) {
      const a = pick(e);
      if (!a || takenBy.has(a)) continue;
      answer.set(e.id, a);
      if (named.has(a)) takenBy.set(a, e);
    }
  }
  const unanswered = entries.length - answer.size;
  const entryOf = (r: PreviewRow) => takenBy.get(nameAt.get(r.i)!);
  const adds = (r: PreviewRow) => !entryOf(r) && (choices[about(r)] ?? (r.status === 'new' ? 'add' : 'skip')) === 'add';
  const added = rows.filter(adds).length;
  const decide = (list: PreviewRow[], c: 'add' | 'skip') => setChoices((x) => ({ ...x, ...Object.fromEntries(list.map((r) => [about(r), c])) }));
  const open = (v: View) => (setView(v), setJump('views'));
  const showRow = (i: number) => (setView('rows'), shown.reach(i), setJump(`row-${i}`));
  const views: [View, string, number?][] = [['rows', 'Transactions', usable ? list.length : undefined]];
  if (possible.length) views.push(['possible', 'Possible duplicates', possible.length]);
  if (entries.length) views.push(['typed', 'Entries you typed', entries.length]);
  if (usable && data.skipped.length) views.push(['skipped', 'Not read as transactions', data.skipped.length]);
  if (!file.format) views.push(['columns', 'Columns']);

  const rowLink = (i: number) => <Button kind="text" onClick={() => showRow(i)}>Show the row</Button>;
  const why: ReactNode =
    !usable ? <>Choose a date, a description and an amount column. {view !== 'columns' && <Button kind="text" onClick={() => open('columns')}>Show the columns</Button>}</>
    : error ? error
    : account === '' ? 'Choose the account this statement belongs to.'
    : account === 'new' && !fresh.name.trim() ? 'Give the new account a name.'
    : badTyped ? 'Check the balances you typed.'
    : unfinished >= 0 ? <>Row {unfinished + 1} is not complete yet. {rowLink(unfinished)}</>
    : !current ? 'Checking…'
    : !rows.length ? 'No transactions were found, so there is nothing to save.'
    : scan && !scan.ready ? (first >= 0 ? <>Correct the rows first. The balance breaks at row {first + 1}. {rowLink(first)}</> : scan.reason)
    : undecided ? <>Decide about {many(undecided, 'possible duplicate')}. {view !== 'possible' && <Button kind="text" onClick={() => open('possible')}>Show {undecided === 1 ? 'it' : 'them'}</Button>}</>
    : unanswered ? <>Decide about {many(unanswered, 'entry', 'entries')} you typed. {view !== 'typed' && <Button kind="text" onClick={() => open('typed')}>Show {unanswered === 1 ? 'it' : 'them'}</Button>}</>
    : !scan && rec.status !== 'ok' && !accept ? 'Look at the balance check first.'
    : null;

  const save = async () => {
    setBusy(true);
    try {
      const out = await send<Omit<Saved, 'name' | 'scanned'>>('import/commit', {
        ...body, newAccount: account === 'new' ? fresh : undefined, saveAs: file.format ? undefined : saveAs,
        choices: Object.fromEntries(rows.flatMap((r) => (r.match && choices[about(r)] ? [[r.i, choices[about(r)]]] : []))),
        typed: Object.fromEntries([...answer].map(([id, a]) => [id, named.get(a)?.i ?? (a as TypedChoice)])),
      });
      onSaved({ ...out, name, scanned: file.scanned });
    } catch (e) {
      setBusy(false);
      if ((e as ApiError).status === 410) onExpired(e as ApiError);
    }
  };

  return (
    <>
      {file.seenBefore && <Notice>You imported this same file on {savedOn(file.seenBefore)}. Rows that are already stored are not added twice.</Notice>}
      {file.scanned && <Notice tone="warn"><b>Read from a scan.</b> Digits can be misread. Compare every row with the paper, and correct it here. It can be saved once the balances add up.{unsure.length > 0 && <> {many(unsure.length, 'row is', 'rows are')} marked for a closer look. <Button kind="text" onClick={() => showRow(rows.indexOf(unsure[0]!))}>Show {unsure.length === 1 ? 'it' : 'the first'}</Button></>}</Notice>}
      {file.unread.length > 0 && <Notice tone="warn">{file.unread.length === 1 ? `Page ${file.unread[0]} holds` : `Pages ${file.unread.join(', ')} hold`} no text and {file.unread.length === 1 ? 'was' : 'were'} not read.</Notice>}
      <Card className="import-check" title={file.format?.label ?? (layout || 'Statement')} sub={usable && rows.length ? `${period(data.periodStart, data.periodEnd)} · ${many(rows.length, 'transaction')}` : undefined}
        aside={file.source === 'guess' ? <span className="tag warn">Columns guessed</span> : <span className="tag good"><Icon name="check" size={13} /> {file.source === 'saved' ? 'Your saved layout' : 'Layout recognised'}</span>}>
        <div className="import-two">
          <div className="into">
            <Field label="Import into">
              <Select value={String(account)} onChange={(id) => setAccount(id === 'new' || id === '' ? id : Number(id))}
                options={[...(account === '' ? [['', 'Choose an account…'] as const] : []), ...state.accounts.map((a) => [String(a.id), a.name] as const), ['new', 'New account…']]} />
            </Field>
            {account === 'new' && (
              <>
                <Field label="Account name"><Input value={fresh.name} maxLength={60} onChange={(e) => setFresh({ ...fresh, name: e.target.value })} /></Field>
                <Field label="Type"><Select value={fresh.type} onChange={(type) => setFresh({ ...fresh, type })} options={ACCOUNT_TYPES} /></Field>
                {!file.format && <Field label="Bank or provider (optional)"><Input value={fresh.institution} maxLength={60} onChange={(e) => setFresh({ ...fresh, institution: e.target.value })} /></Field>}
              </>
            )}
          </div>
          {usable && (
            <Stale when={!current}>
              {!rows.length ? <Said tone="warn" title="No transactions found">There is nothing to check yet.</Said> : <BalanceCheck rec={rec} owed={owed} count={rows.length} broken={first} ready={!scan || scan.ready} onShow={() => showRow(first)} line={rows} typed={typed} always={file.scanned} onType={setTyped} />}
              {data.skipped.length > 0 && (file.scanned || rec.status !== 'ok') && (
                <p className="after">{many(data.skipped.length, 'line was', 'lines were')} not read as {data.skipped.length === 1 ? 'a transaction' : 'transactions'}. <Button kind="text" onClick={() => open('skipped')}>Look at {data.skipped.length === 1 ? 'it' : 'them'}</Button></p>
              )}
              {rows.length > 0 && !scan && rec.status !== 'ok' && (
                <Check checked={accept} onChange={(e) => setAccept(e.target.checked)}>{rec.status === 'mismatch' ? 'Save it although it does not add up. It stays marked in the import history.' : 'Save it without a balance check.'}</Check>
              )}
            </Stale>
          )}
        </div>
      </Card>
      <Card id="views" className="stacked">
        {error && <Notice tone="bad">{error}</Notice>}
        <Views label="What to check" value={view} options={views} onChange={setView} />
        {view === 'columns' ? (
          <MapFile file={file} data={data} mapping={mapping} onChange={setMapping} onPage={setPage} locked={!!edited} onUnlock={() => (setEdited(null), setUsed([]))}
            lastDay={typed.lastDay} onLastDay={(lastDay) => setTyped({ ...typed, lastDay })} saveAs={saveAs} onSaveAs={setSaveAs} />
        ) : view === 'possible' ? <Possible list={possible} choices={choices} onDecide={decide} />
          : view === 'typed' ? <Typed list={entries} rows={named} answer={answer} takenBy={takenBy} onAnswer={(e, a) => setAnswers({ ...answers, [e.id]: a })} />
          : view === 'skipped' ? (
            <Skipped list={data.skipped} used={used} onUse={file.scanned ? (line, n) => {
              const down = list.length > 1 && list[0]!.date > list.at(-1)!.date;
              const date = line.draft?.date ?? '';
              const spot = date ? list.findIndex((r) => (down ? r.date < date : r.date > date)) : -1;
              const to = spot < 0 ? list.length : spot;
              setEdited(list.toSpliced(to, 0, { key: nextKey++, date, description: line.draft?.description ?? '', out: true, amount: '', balance: '' }));
              setUsed([...used, n]);
              showRow(to);
            } : undefined} />
          )
          : !usable ? <Empty>Choose a date, a description and an amount column to see the transactions.</Empty>
          : file.scanned ? <ScanRows list={list} shown={shown.rows} end={shown.end} seen={current ? rows : []} broken={current ? first : -1} onChange={setEdited} onJump={showRow} />
          : !rows.length ? <Empty>No transactions were found with these columns.</Empty>
          : (
            <Stale when={!current}>
              <Count shown={shown.rows.length} total={rows.length} one="transaction" />
              {rows.length >= 3000 && <p className="muted">Only the first 3.000 rows are shown. All of them are saved.</p>}
              <table className="rows stack">
                <thead><tr><th>Date</th><th>Description</th><th className="num">Amount</th><th className="num">Balance</th><th>Status</th></tr></thead>
                <tbody>
                  {rows.slice(0, shown.rows.length).map((r, i) => (
                    <tr key={i} id={`row-${i}`} tabIndex={-1} className={[i === first ? 'broken' : '', adds(r) || entryOf(r) ? '' : 'left'].join(' ')}>
                      <td>{formatDate(r.date)}</td><td>{r.description}</td><td className="num"><Money value={r.amount} sign /></td><td className="num muted">{r.balance === null ? '' : formatIDR(r.balance)}</td>
                      <td><RowStatus row={r} entry={entryOf(r)} choice={choices[about(r)]} onChoose={(c) => decide([r], c)} />{i === first && <span className="tag bad">Balance breaks here</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <ListEnd {...shown.end} />
            </Stale>
          )}
      </Card>
      <div className="save-bar">
        <div role="status">{usable && rows.length > 0 && <b>{added} to add{takenBy.size > 0 && `, ${takenBy.size} in place of your ${takenBy.size === 1 ? 'entry' : 'entries'}`}{rows.length - added - takenBy.size > 0 && `, ${rows.length - added - takenBy.size} not added`}</b>}<small>{why ?? (added || entries.length ? 'Nothing is saved until you confirm.' : 'Nothing new. Saving only records that this statement was read.')}</small></div>
        {leave}
        <Button kind="primary" icon="check" busy={busy} disabled={!!why} onClick={() => void save()}>{more ? 'Save, next file' : added ? `Save ${many(added, 'transaction')}` : 'Save statement'}</Button>
      </div>
    </>
  );
}

/** The decisions live in the page, so they also hold for rows that are not on screen yet. */
function Possible({ list, choices, onDecide }: { list: PreviewRow[]; choices: Record<string, 'add' | 'skip'>; onDecide: (list: PreviewRow[], c: 'add' | 'skip') => void }) {
  const { rows, end } = useShown(list);
  return (
    <>
      <p className="muted">These may already be stored. They have the same day and amount as a stored transaction, but are not certainly the same one.</p>
      <div className="row"><Button onClick={() => onDecide(list, 'skip')}>Skip all</Button><Button onClick={() => onDecide(list, 'add')}>Add all</Button><Count shown={rows.length} total={list.length} one="possible duplicate" /></div>
      <div>
        <ul className="dups">
          {rows.map((r) => (
            <li key={r.i}>
              <div><b>{r.description}</b><small>{formatDate(r.date)} · stored as “{r.match!.description}”</small></div>
              <Money value={r.amount} sign />
              <Choice inline quiet legend={r.description} value={choices[about(r)]} onChange={(c) => onDecide([r], c)} options={[['skip', 'Skip, same one'], ['add', 'Add, another one']]} />
            </li>
          ))}
        </ul>
        <ListEnd {...end} />
      </div>
    </>
  );
}

/** The rows nearest in time first: a mistyped amount is found by its day. */
const NEAREST = 50;
function Typed({ list, rows, answer, takenBy, onAnswer }: { list: TypedEntry[]; rows: Map<string, PreviewRow>; answer: Map<number, string>; takenBy: Map<string, TypedEntry>; onAnswer: (e: TypedEntry, a: string) => void }) {
  const { rows: shown, end } = useShown(list);
  const apart = (e: TypedEntry, r: PreviewRow) => Math.abs(diffDays(r.date, e.date));
  return (
    <>
      <p className="muted">You typed these before the statement came. The row you choose takes the place of your entry and keeps its category and note. Clear matches are filled in.</p>
      <Count shown={shown.length} total={list.length} one="entry you typed" many="entries you typed" />
      <div>
        <ul className="dups import-typed">
          {shown.map((e) => {
            const now = answer.get(e.id) ?? '';
            const near = [...rows].filter(([name, r]) => name === now || (r.status === 'new' && !takenBy.has(name)))
              .sort(([, a], [, b]) => apart(e, a) - apart(e, b) || Math.abs(a.amount - e.amount) - Math.abs(b.amount - e.amount)).slice(0, NEAREST);
            if (rows.has(now) && !near.some(([name]) => name === now)) near.push([now, rows.get(now)!]);
            const row = rows.get(now);
            return (
              <li key={e.id}>
                <div><b>{e.description}</b><small>{formatDate(e.date)}{!now && ' · no clear match on this statement'}{row && row.amount !== e.amount && ` · becomes ${formatIDR(row.amount, { sign: true })}${e.split ? ', and its split is removed' : ''}`}</small></div>
                <Money value={e.amount} sign />
                <Select aria-label={`What ${e.description} is on the statement`} aria-invalid={!now} value={now} onChange={(a) => onAnswer(e, a)}
                  options={[...(now ? [] : [['', 'Choose…'] as const]), ...near.map(([name, r]) => [name, `${formatDate(r.date)} · ${formatIDR(r.amount, { sign: true })} · ${r.description.slice(0, 60)}`] as const),
                    ...(e.canWait ? [['wait', 'Not here yet. Keep my entry'] as const] : []), ['delete', 'Not on this statement. Delete my entry'] as const]} />
              </li>
            );
          })}
        </ul>
        <ListEnd {...end} />
      </div>
    </>
  );
}

function RowStatus({ row, entry, choice, onChoose }: { row: PreviewRow; entry?: TypedEntry; choice?: 'add' | 'skip'; onChoose: (c: 'add' | 'skip') => void }) {
  if (entry) return <span className="tag good">In place of “{entry.description}”</span>;
  if (row.status === 'new') return <span className="import-new">New</span>;
  if (row.status === 'possible') return <span className="tag warn">{choice === 'add' ? 'Will be added' : choice === 'skip' ? 'Will be skipped' : 'Possible duplicate'}</span>;
  return choice === 'add' ? <><span className="tag warn">Will be added again</span><Button kind="link" small onClick={() => onChoose('skip')}>Undo</Button></> : <><span className="tag">Already stored</span><Button kind="link" small onClick={() => onChoose('add')}>Add anyway</Button></>;
}

function BalanceCheck({ rec, owed, count, broken, ready, always, line, onShow, typed, onType }: {
  rec: Reconciliation; owed: boolean; count: number; broken: number; ready: boolean; always: boolean; line: PreviewRow[]; onShow: () => void;
  typed: { opening: string; closing: string; lastDay: string }; onType: (t: { opening: string; closing: string; lastDay: string }) => void;
}) {
  const { hidden } = usePrefs();
  // A card prints what is owed as a positive number, so show all three numbers that way.
  const show = (v: number | null, sign = false) => (v === null ? <span className="muted">Not in the file</span> : formatIDR(owed ? 0 - v : v, { sign }));
  const good = rec.status === 'ok' && ready && !rec.brokenAt.length;
  const field = (k: 'opening' | 'closing', label: string) => (
    <Field label={label} hint={typed[k].trim() && parseInput(typed[k]) === null ? 'Write it like 1.250.000,50' : undefined}>
      <MoneyInput value={typed[k]} placeholder={rec[k] === null || hidden ? 'As printed' : plain(owed ? 0 - rec[k] : rec[k])} aria-invalid={!!typed[k].trim() && parseInput(typed[k]) === null} onChange={(e) => onType({ ...typed, [k]: e.target.value })} />
    </Field>
  );
  return (
    <div className="check">
      <Said tone={good ? 'good' : rec.status === 'mismatch' ? 'bad' : 'warn'} action={!good && broken >= 0 && <Button onClick={onShow}>Show row {broken + 1}</Button>}
        title={good ? (rec.difference === 0 ? 'This statement adds up exactly' : 'The running balances add up') : rec.difference ? `Off by ${formatIDR(Math.abs(rec.difference))}` : rec.status === 'mismatch' || broken >= 0 ? 'The running balance does not follow' : 'Not checked yet'}>
        {good ? (
          <>{rec.difference !== 0 ? 'Every printed balance follows from the one before.' : rec.checkedBalances > 0 && `All ${rec.checkedBalances} running balances match too.`}</>
        ) : rec.status === 'unknown' ? 'The file does not hold enough balances to check this. Type the opening and closing balance printed on the statement to check it.' : (
          <>
            {rec.difference ? 'A transaction may be missing or misread. ' : rec.difference === null && rec.status === 'ok' ? 'Type the opening and closing balance printed on the statement. ' : null}
            {broken >= 0 && `The running balance first stops matching at row ${broken + 1}.`}
          </>
        )}
      </Said>
      <div className="equation">
        <Stat label={owed ? 'Owed at the start' : 'Opening balance'} value={show(rec.opening)} />
        <i aria-hidden="true">+</i>
        <Stat label={owed ? 'Charges less payments' : 'Money in less money out'} value={show(rec.movement, true)} note={many(count, 'transaction')} />
        {rec.difference ? <i className="off" role="img" aria-label="is not">≠</i> : <i aria-hidden="true">=</i>}
        <Stat label={owed ? 'Owed at the end' : 'Closing balance'} value={show(rec.closing)} />
      </div>
      <Running rows={line} broken={broken} owed={owed} />
      {(always || rec.status !== 'ok' || typed.opening || typed.closing) && <div className="into">{field('opening', owed ? 'Owed at the start, as printed' : 'Opening balance, as printed')}{field('closing', owed ? 'Owed at the end, as printed' : 'Closing balance, as printed')}</div>}
    </div>
  );
}

/** The answer of the balance check, large enough to be the first thing seen. */
const Said = ({ tone, title, action, children }: { tone: 'good' | 'warn' | 'bad'; title: string; action?: ReactNode; children: ReactNode }) => (
  <div className={`import-said ${tone}`} role={tone === 'bad' ? 'alert' : undefined}><i><Icon name={tone === 'good' ? 'check' : 'warn'} size={20} /></i><div><b>{title}</b><small>{children}</small></div>{action}</div>
);

/** The printed running balance, row by row, with a mark where it first stops matching. The rows below hold the numbers. */
function Running({ rows, broken, owed }: { rows: PreviewRow[]; broken: number; owed: boolean }) {
  const points = rows.flatMap((r, i) => (r.balance === null ? [] : [[i, owed ? 0 - r.balance : r.balance] as const]));
  if (points.length < 3) return null;
  if (rows[0]!.date > rows.at(-1)!.date) points.reverse();
  const values = points.map((p) => p[1]);
  const [low, high] = [Math.min(...values), Math.max(...values)];
  const x = (n: number) => (n / (points.length - 1)) * 100;
  const y = (v: number) => (high === low ? 50 : 100 - ((v - low) / (high - low)) * 100);
  const line = points.map(([, v], n) => `${n ? `H${x(n)}V` : `M0 `}${y(v)}`).join('');
  const at = points.findIndex(([i]) => i === broken);
  return (
    <div className={at >= 0 ? 'import-running off' : 'import-running'} aria-hidden="true">
      <svg viewBox="0 0 100 100" preserveAspectRatio="none"><path className="fill" d={`${line}V112H0Z`} /><path d={line} /></svg>
      {at >= 0 && <i style={{ left: `${x(at)}%`, top: `${y(points[at]![1])}%` }} />}
    </div>
  );
}

/** Rows read from a picture: every cell can be corrected. */
function ScanRows({ list, shown, end, seen, broken, onChange, onJump }: { list: EditRow[]; shown: EditRow[]; end: End; seen: PreviewRow[]; broken: number; onChange: (l: EditRow[]) => void; onJump: (i: number) => void }) {
  const set = (i: number, part: Partial<EditRow>) => onChange(list.with(i, { ...list[i]!, ...part }));
  const addAfter = (i: number) => {
    onChange(list.toSpliced(i + 1, 0, { key: nextKey++, date: list[i]?.date ?? '', description: '', out: true, amount: '', balance: '' }));
    onJump(i + 1);
  };
  return (
    <>
      <p className="muted">Correct what was misread. Marked rows were hard to read or have an unexpected date.</p>
      <div className="row"><Button icon="plus" onClick={() => addAfter(list.length - 1)}>Add a row</Button>{list.length > 0 && <Count shown={shown.length} total={list.length} one="transaction" />}</div>
      {!list.length && <Empty>No transactions could be read. Add them by hand, or cancel.</Empty>}
      <div>
        {list.length > 0 && <div className="scan-head" aria-hidden="true"><span /><span>Date</span><span>Description</span><span>Out or in</span><span>Amount</span><span>Balance</span></div>}
        <ol className="scan-rows">
          {shown.map((r, i) => {
            const s = seen[i];
            const n = i + 1;
            return (
              <li key={r.key} id={`row-${i}`} tabIndex={-1} className={[i === broken ? 'broken' : '', s?.unsure ? 'unsure' : '', finished(r) ? '' : 'open'].join(' ')}>
                <span className="no">{n}</span>
                <Input className="d" type="date" aria-label={`Row ${n}, date`} value={r.date} onChange={(e) => set(i, { date: e.target.value })} />
                <Input className="t" aria-label={`Row ${n}, description`} value={r.description} onChange={(e) => set(i, { description: e.target.value })} />
                <Select className="o" aria-label={`Row ${n}, direction`} value={r.out ? 'out' : 'in'} onChange={(way) => set(i, { out: way === 'out' })} options={[['out', 'Out'], ['in', 'In']]} />
                <MoneyInput before={null} className="a num" aria-label={`Row ${n}, amount`} placeholder="Amount" aria-invalid={!parseInput(r.amount)} value={r.amount} onChange={(e) => set(i, { amount: e.target.value })} />
                <MoneyInput before={null} inputMode="text" className="b num" aria-label={`Row ${n}, balance`} placeholder="Balance" aria-invalid={!!r.balance.trim() && parseInput(r.balance) === null} value={r.balance} onChange={(e) => set(i, { balance: e.target.value })} />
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
        <ListEnd {...end} />
      </div>
    </>
  );
}

function Skipped({ list, used, onUse }: { list: SkippedLine[]; used: number[]; onUse?: (l: SkippedLine, n: number) => void }) {
  const notable = list.filter((l) => l.notable).length;
  const { rows, end } = useShown(list.map((l, n) => ({ ...l, n })).sort((a, b) => Number(b.notable) - Number(a.notable)));
  return (
    <>
      <p className="muted">Headings, totals and notes belong here. A transaction does not.</p>
      <div className="row"><Count shown={rows.length} total={list.length} one="line" />{notable > 0 && <span className="tag warn">{notable} with a date or amount</span>}</div>
      <div>
        <ul className="skipped">
          {rows.map((l) => (
            <li key={l.n} className={l.notable ? 'notable' : undefined}>
              <small>{l.src}</small><span>{asPrinted(l.text)}</span>
              {onUse && l.notable && (used.includes(l.n) ? <span className="tag">Added as a row</span> : <Button small onClick={() => onUse(l, l.n)}>Make it a row</Button>)}
            </li>
          ))}
        </ul>
        <ListEnd {...end} />
      </div>
    </>
  );
}

// ---- files without a known layout --------------------------------------------------------------

const DELIMITERS = [[',', 'Comma ,'], [';', 'Semicolon ;'], ['\t', 'Tab'], ['|', 'Bar |']] as const;
const ENCODINGS = [['utf-8', 'UTF-8 (usual)'], ['windows-1252', 'Windows-1252 (older Excel)'], ['utf-16le', 'UTF-16 LE'], ['utf-16be', 'UTF-16 BE']] as const;
const ORDERS = [['DMY', 'Day, month, year'], ['MDY', 'Month, day, year'], ['YMD', 'Year, month, day'], ['DM', 'Day and month, no year']] as const;

function MapFile({ file, data, mapping: m, onChange, onPage, locked, onUnlock, lastDay, onLastDay, saveAs, onSaveAs }: {
  file: Opened; data: Preview; mapping: Mapping; onChange: (m: Mapping) => void; onPage: (n: number) => void; locked: boolean; onUnlock: () => void;
  lastDay: string; onLastDay: (d: string) => void; saveAs: string; onSaveAs: (s: string) => void;
}) {
  if (locked) return <Notice action={<Button onClick={onUnlock}>Change the columns</Button>}>You have corrected rows by hand. Changing the columns reads the scan again and drops those corrections.</Notice>;
  const { csv, pdf } = m;
  const width = csv ? Math.max(1, ...(data.grid ?? []).map((r) => r.length)) : pdf!.edges.length - 1;
  const roles = rolesOf(m.columns, width);
  const setRoles = (r: Role[]) => onChange({ ...m, columns: columnsOf(r) });
  const lines = data.grid?.slice(0, 14) ?? [];
  return (
    <>
      <p className="muted">{file.source === 'guess' ? 'This layout is not built in, so the app guessed. Correct the guess here.' : 'Change here how this file is read.'} The transactions follow along.</p>
      <div className="map-options">
        {csv && (
          <>
            <Field label="Separator"><Select value={csv.delimiter} options={DELIMITERS} onChange={(delimiter) => onChange({ ...m, csv: { ...csv, delimiter } })} /></Field>
            <Field label="Text encoding"><Select value={csv.encoding} options={ENCODINGS} onChange={(encoding) => onChange({ ...m, csv: { ...csv, encoding } })} /></Field>
            <Field label="Headings are on"><Select value={String(csv.headerRow)} options={[['-1', 'No heading line'], ...Array.from({ length: Math.max(lines.length, csv.headerRow + 1) }, (_, i) => [String(i), `Line ${i + 1}`] as const)]} onChange={(v) => onChange({ ...m, csv: { ...csv, headerRow: Number(v) } })} /></Field>
          </>
        )}
        <Field label="Dates are written"><Select value={m.dateOrder} options={ORDERS} onChange={(dateOrder) => onChange({ ...m, dateOrder })} /></Field>
        <Field label="Amounts are written"><Select value={m.decimal} options={[[',', '1.234.567,89'], ['.', '1,234,567.89']] as const} onChange={(decimal) => onChange({ ...m, decimal })} /></Field>
        {m.columns.amount !== undefined && <Field label="An amount without a sign or mark is"><Select value={m.unsigned} options={[['out', 'Money out'], ['in', 'Money in']] as const} onChange={(unsigned) => onChange({ ...m, unsigned })} /></Field>}
        {m.dateOrder === 'DM' && <Field label="Last day of the statement" hint="Needed to know the year"><Input type="date" value={lastDay} onChange={(e) => onLastDay(e.target.value)} /></Field>}
      </div>
      {pdf && data.page && <Check checked={pdf.merge} onChange={(e) => onChange({ ...m, pdf: { ...pdf, merge: e.target.checked } })}>A line without a date continues the transaction above it</Check>}
      <div className="remember"><Field label="Remember this layout as" hint="Later files with the same headings are read this way. Leave it empty to use it once."><Input value={saveAs} maxLength={60} placeholder="For example: Bank Contoh savings" onChange={(e) => onSaveAs(e.target.value)} /></Field></div>
      {csv && data.grid && <CsvColumns grid={data.grid} headerRow={csv.headerRow} roles={roles} onChange={setRoles} />}
      {pdf && data.page && <ColumnEditor page={data.page} pages={file.pages?.length ?? 1} onPage={onPage} cut={{ edges: pdf.edges, roles }} onChange={(c) => onChange({ ...m, pdf: { ...pdf, edges: c.edges }, columns: columnsOf(c.roles) })} />}
    </>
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
