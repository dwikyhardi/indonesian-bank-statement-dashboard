// Splitting one transaction over several categories.
import { useState, type CSSProperties, type FormEvent } from 'react';
import type { LedgerRow } from '../../shared/api.ts';
import { formatDate } from '../../shared/dates.ts';
import { formatIDR } from './money.ts';
import { parseInput, sum } from '../../shared/money.ts';
import { useApp, useDb } from './app.tsx';
import { CategoryMark, hueOf } from './marks.tsx';
import { Button, CategorySelect, Dialog, Input, Money, MoneyInput, Notice, Spinner } from './ui.tsx';
import './split.css';

export interface Part { id: number; amount: number; category: string; note: string }
interface Draft { key: number; text: string; category: string | null; note: string }

let made = 0;
const draft = (amount: number | null, category: string | null, note = ''): Draft => ({ key: made++, text: amount ? formatIDR(Math.abs(amount), { symbol: false }) : '', category, note });

/** In the dialog of a split transaction: its categories, and the way to its parts. */
export function SplitParts({ row, onEdit }: { row: LedgerRow; onEdit: (parts: Part[]) => void }) {
  const { state } = useApp();
  const { data, error } = useDb<Part[]>(`split?id=${row.id}`);
  if (!data) return error ? <Notice tone="bad">{error}</Notice> : <Spinner />;
  return (
    <section className="split-parts">
      <header><h3>Split in {data.length} parts</h3><Button small onClick={() => onEdit(data)}>Change the split</Button></header>
      <ul>{data.map((p) => (
        <li key={p.id}><CategoryMark small id={p.category} /><span><b>{state.categories.find((c) => c.id === p.category)?.name ?? p.category}</b>{p.note && <small>{p.note}</small>}</span><Money value={p.amount} sign /></li>
      ))}</ul>
    </section>
  );
}

/** Divides the amount of one transaction over categories. Saving needs every sen divided. */
export function SplitEditor({ row, parts, onClose }: { row: LedgerRow; parts: Part[]; onClose: () => void }) {
  const { send, toast } = useApp();
  const [rows, setRows] = useState(() => (parts.length ? parts.map((p) => draft(p.amount, p.category, p.note)) : [draft(null, row.category), draft(null, null)]));
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const whole = Math.abs(row.amount);
  const values = rows.map((r) => parseInput(r.text));
  const over = values.some((v) => v !== null && v > whole);
  // Each part counts up to the whole, so a mistyped one cannot overflow the sum.
  const left = whole - sum(values.map((v) => (v && v > 0 ? Math.min(v, whole) : 0)));
  const change = (key: number, to: Partial<Draft>) => (setRows(rows.map((r) => (r.key === key ? { ...r, ...to } : r))), setProblem(''));
  const work = async (fn: () => Promise<unknown>, said: string) => {
    setBusy(true);
    try {
      await fn();
      toast(said);
      onClose();
    } catch { /* already shown */ } finally {
      setBusy(false);
    }
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (rows.some((r, i) => !r.category || !(values[i]! > 0))) return setProblem('Give every part an amount like 150.000 and a category.');
    void work(() => send('split', { id: row.id, parts: rows.map((r, i) => ({ amount: Math.sign(row.amount) * values[i]!, category: r.category, note: r.note.trim() })) }), 'Split saved');
  };
  return (
    <Dialog title={`Split ${formatIDR(Math.abs(row.amount))}`} sub={`${row.merchant} · ${formatDate(row.date)}`} onClose={onClose}>
      <form className="split" onSubmit={submit}>
        <div className="split-bar" data-over={over || left < 0 || undefined} aria-hidden="true">
          {rows.map((r, i) => values[i]! > 0 && <i key={r.key} style={{ '--v': values[i], '--c': hueOf(r.category) } as CSSProperties} />)}
          {left > 0 && <i className="rest" style={{ '--v': left } as CSSProperties} />}
        </div>
        <div className="row split-head">
          <b role="status" className={over || left < 0 ? 'over' : undefined}>{over ? 'One part is more than the whole transaction' : left > 0 ? `${formatIDR(left)} still to divide` : left < 0 ? `${formatIDR(-left)} more than the transaction` : 'All of it is divided'}</b>
          <Button icon="plus" disabled={rows.length >= 20} onClick={() => setRows([...rows, draft(left > 0 ? left : null, null)])}>Add a part</Button>
          {parts.length > 0 && <Button kind="ghost" icon="trash" disabled={busy} onClick={() => work(() => send('split/remove', { id: row.id }), 'The split is removed')}>Remove the split</Button>}
          <Button type="submit" kind="primary" busy={busy} disabled={over || left !== 0}>Save</Button>
        </div>
        {problem && <Notice tone="bad">{problem}</Notice>}
        <ul className="split-rows">
          {rows.map((r, i) => (
            <li key={r.key}>
              <CategoryMark id={r.category} />
              <MoneyInput aria-label={`Amount of part ${i + 1}`} autoFocus={i === 0} placeholder="150.000" value={r.text} aria-invalid={!!problem && !(values[i]! > 0)} onChange={(e) => change(r.key, { text: e.target.value })} />
              <CategorySelect label={`Category of part ${i + 1}`} none="Choose a category" value={r.category} onChange={(category) => change(r.key, { category })} />
              <Button kind="ghost" icon="trash" aria-label={`Remove part ${i + 1}`} disabled={rows.length <= 2} onClick={() => setRows(rows.filter((x) => x.key !== r.key))} />
              <Input className="split-note" aria-label={`Note for part ${i + 1}`} placeholder="Note, if you like" maxLength={200} value={r.note} onChange={(e) => change(r.key, { note: e.target.value })} />
            </li>
          ))}
        </ul>
      </form>
    </Dialog>
  );
}
