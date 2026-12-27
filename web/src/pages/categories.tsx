// The Categories tab of Settings: rename, add, hide and remove categories.
import { useState, type FormEvent } from 'react';
import type { CategoryKind, StoredCategory } from '../../../shared/categories.ts';
import { useApp, useDb } from '../app.tsx';
import { CategoryMark } from '../marks.tsx';
import { Button, Card, Dialog, Field, GROUPS, Input, Notice, Select, Spinner, Views } from '../ui.tsx';
import './categories.css';

/** One category as `GET categories` gives it. `used` means it cannot change kind and needs a place to move to before it goes. */
interface Row extends StoredCategory { transactions: number; merchants: number; budgets: number; used: boolean }

const count = (n: number, one: string) => `${n.toLocaleString('id-ID')} ${one}${n === 1 ? '' : 's'}`;
const uses = (c: Row) => [c.transactions > 0 && count(c.transactions, 'transaction'), c.merchants > 0 && `the choice for ${count(c.merchants, 'merchant')}`, c.budgets > 0 && 'a budget'].filter(Boolean).join(', ');

export function Categories() {
  const { send, toast } = useApp();
  const { data, error } = useDb<Row[]>('categories');
  // A kind on its own means a new category of that kind.
  const [edit, setEdit] = useState<Row | CategoryKind | null>(null);
  const [drop, setDrop] = useState<Row | null>(null);
  const [kind, setKind] = useState<CategoryKind>('expense');
  if (!data) return error ? <Notice tone="bad">{error}</Notice> : <Spinner />;
  const hide = (c: Row) => void send('categories/hide', { id: c.id, hidden: !c.hidden })
    .then(() => toast(c.hidden ? `“${c.name}” is offered again.` : `“${c.name}” is no longer offered. Transactions that have it keep it.`), () => {});
  const shown = data.filter((c) => c.kind === kind);
  return (
    <>
      <div className="ce-head">
        <Views label="Kind" value={kind} onChange={setKind} options={GROUPS.map(([k, name]) => [k, name, data.filter((c) => c.kind === k).length] as const)} />
        <Button icon="plus" onClick={() => setEdit(kind)}>Add a category</Button>
      </div>
      <Card>
        <ul className="ce-list" aria-label={GROUPS.find(([k]) => k === kind)![1]}>
          {shown.map((c) => (
            <li key={c.id} className={c.hidden ? 'ce-off' : undefined}>
              <CategoryMark id={c.id} small />
              <span className="ce-name"><b>{c.name}</b>{c.hidden && <span className="tag">Hidden</span>}{c.budgets > 0 && <span className="tag">Has a budget</span>}</span>
              <span className="ce-use"><small>{c.own && 'Your own'}</small>
              <small>{count(c.transactions, 'transaction')}</small>
              <small>{c.merchants > 0 && count(c.merchants, 'merchant')}</small></span>
              <span className="row">
                {c.own && <Button kind="ghost" small icon="trash" title="Remove" aria-label={`Remove ${c.name}`} onClick={() => setDrop(c)} />}
                <Button kind="ghost" small aria-label={`Rename ${c.name}`} onClick={() => setEdit(c)}>Rename</Button>
                <Button kind="ghost" small aria-label={`${c.hidden ? 'Show' : 'Hide'} ${c.name}`} onClick={() => hide(c)}>{c.hidden ? 'Show' : 'Hide'}</Button>
              </span>
            </li>
          ))}
        </ul>
      </Card>
      {edit && <Edit category={edit} onClose={() => setEdit(null)} />}
      {drop && <Remove category={drop} others={data.filter((c) => c.kind === drop.kind && c.id !== drop.id)} onClose={() => setDrop(null)} />}
    </>
  );
}

function Edit({ category, onClose }: { category: Row | CategoryKind; onClose: () => void }) {
  const { send, toast } = useApp();
  const [busy, setBusy] = useState(false);
  const c = typeof category === 'string' ? null : category;
  const kind = typeof category === 'string' ? category : category.kind;
  const save = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true);
    send('categories', { id: c?.id, name: f.get('name'), kind: f.get('kind') ?? undefined })
      .then(() => (toast(c ? 'Category saved.' : 'Category added.'), onClose()), () => {}).finally(() => setBusy(false));
  };
  return (
    <Dialog title={c ? `Rename “${c.name}”` : 'Add a category'} onClose={onClose}>
      <form className="form" onSubmit={save}>
        <Field label="Name"><Input name="name" required maxLength={40} defaultValue={c?.name ?? ''} autoComplete="off" autoFocus /></Field>
        {/* The kind decides how a category is totalled, so it is fixed once anything uses the category. */}
        {(!c || (c.own && !c.used)) && <Field label="Kind"><Select name="kind" defaultValue={kind} options={GROUPS} /></Field>}
        <div className="row end"><Button onClick={onClose}>Cancel</Button><Button kind="primary" type="submit" busy={busy}>{c ? 'Save' : 'Add'}</Button></div>
      </form>
    </Dialog>
  );
}

function Remove({ category: c, others, onClose }: { category: Row; others: Row[]; onClose: () => void }) {
  const { send, toast } = useApp();
  const [to, setTo] = useState('');
  const [busy, setBusy] = useState(false);
  const remove = (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    send('categories/delete', { id: c.id, to: to || undefined }).then(() => (toast('Category removed.'), onClose()), () => {}).finally(() => setBusy(false));
  };
  return (
    <Dialog title={`Remove “${c.name}”?`} onClose={onClose}>
      <form className="form" onSubmit={remove}>
        {c.used ? (
          <>
            <p>{uses(c) ? `It is used by ${uses(c)}.` : 'It is in use.'} All of it moves to the category you choose, and then this one is removed. Totals stay the same.</p>
            <Field label="Move to" hint={c.budgets > 0 ? 'If both have a budget, the budget of the chosen category stays.' : undefined}>
              <Select value={to} onChange={setTo} options={[['', 'Choose a category'], ...others.map((o) => [o.id, o.hidden ? `${o.name} (hidden)` : o.name] as const)]} />
            </Field>
          </>
        ) : <p>Nothing uses it.</p>}
        <div className="row end"><Button onClick={onClose}>Keep it</Button><Button kind="danger" type="submit" busy={busy} disabled={c.used && !to}>{c.used ? 'Move and remove' : 'Remove'}</Button></div>
      </form>
    </Dialog>
  );
}
