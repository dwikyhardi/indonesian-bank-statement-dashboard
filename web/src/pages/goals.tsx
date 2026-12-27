import { useState, type FormEvent } from 'react';
import type { Goal, GoalsReply } from '../../../shared/api.ts';
import { formatDate, formatMonth } from '../../../shared/dates.ts';
import { parseInput } from '../../../shared/money.ts';
import { useApp, useDb, Welcome } from '../app.tsx';
import { GoalBar } from '../goal-bar.tsx';
import { usually } from '../lines.tsx';
import { AccountMark } from '../marks.tsx';
import { formatIDR } from '../money.ts';
import { shareOf } from '../sankey.tsx';
import { Bar, BigMoney, Button, Card, Dialog, Empty, Field, IconButton, Input, Money, MoneyInput, Notice, PageHead, Select, Spinner, Stale } from '../ui.tsx';
import './plans.css';

/** What the pace means, in one sentence. */
function story(g: Goal): string {
  if (g.status === 'unknown') return 'Enter a balance for this account under Net worth, or import a statement that prints one.';
  if (g.status === 'reached') return `The account holds ${formatIDR(g.balance!)}.`;
  const need = g.need !== null ? `It takes ${usually(g.need)} a month to be there by ${formatDate(g.due!)}.` : '';
  if (g.pace === null) return `${need} How fast it grows is known once there are balances a month apart.`.trim();
  const over = `from ${formatDate(g.since!)} to ${formatDate(g.until!)}`;
  const pace = g.pace > 0 ? `It grew ${usually(g.pace)} a month ${over}` : g.pace < 0 ? `It went down ${usually(-g.pace)} a month ${over}` : `It did not grow ${over}`;
  return `${pace}${g.arrival ? `, which gets you there around ${formatMonth(g.arrival)}` : ''}. ${need}`.trim();
}

export default function Goals() {
  const { state } = useApp();
  const { data, error, loading } = useDb<GoalsReply>('goals');
  const [edit, setEdit] = useState<Goal | 'new' | null>(null);
  if (!state.accounts.length) return <Welcome />;
  if (!data) return error ? <Notice tone="bad">{error}</Notice> : <Spinner />;
  const own = state.accounts.filter((a) => a.type !== 'credit' && a.type !== 'loan');
  const free = own.filter((a) => !data.goals.some((g) => g.account_id === a.id));
  const judged = data.goals.filter((g) => g.status !== 'open' && g.status !== 'unknown');
  const fine = judged.filter((g) => g.status === 'reached' || g.status === 'ontrack').length;
  return (
    <Stale when={loading}>
      <div className="pl-stack">
        <PageHead title="Goals" help={(
          <ul>
            <li>A goal follows the balance of one account. Each account has one goal, so no money counts twice.</li>
            <li>The pace is what the account gained a month, on average over the last 6 full months, or fewer if less is known. For gold, property or a deposit it is measured between two balances you entered.</li>
            <li>Everything counts from the latest known balance, not from today.</li>
            <li>For gold or a deposit, add it under Net worth first and update its balance there.</li>
          </ul>
        )}><Button icon="plus" kind="primary" disabled={!free.length} onClick={() => setEdit('new')}>Add goal</Button></PageHead>
        {!data.goals.length ? (
          <Card><Empty>{own.length ? 'No goals yet. Choose an account, a target and a date, for example an emergency fund.' : 'A goal needs an account you own, such as savings. Add one under Net worth.'}</Empty></Card>
        ) : (
          <>
            <section className="hero" aria-label="Saved for your goals">
              <header><p>Saved <span>for {data.goals.length === 1 ? 'your goal' : `${data.goals.length} goals`}</span></p></header>
              <BigMoney value={data.saved} />
              <p className="pl-note">of <b>{formatIDR(data.target)}</b>{judged.length > 0 && <> · <b className={fine === judged.length ? 'up' : 'down'}>{fine} of {judged.length}</b> on track or reached</>}</p>
              <div className="goal-all"><Bar value={data.saved / data.target} color="var(--hero-in)" label={`${shareOf(data.saved, data.target)} saved`} /></div>
            </section>
            <ul className="goal-list">
              {data.goals.map((g) => (
                <li key={g.account_id} className="card">
                  <div className="goal-head">
                    <AccountMark type={g.type} />
                    <span className="pl-what"><b>{g.name}</b><small>{g.account}{g.due ? ` · by ${formatDate(g.due)}` : ' · no date'}</small></span>
                    <span className="pl-cost"><Money value={g.left} strong /><small>to go</small></span>
                  </div>
                  <GoalBar g={g} />
                  <p>{story(g)}</p>
                  <div className="goal-acts"><Button small kind="ghost" aria-label={`Change ${g.name}`} onClick={() => setEdit(g)}>Change</Button></div>
                </li>
              ))}
            </ul>
          </>
        )}
        {edit && <Edit goal={edit === 'new' ? null : edit} accounts={free.map((a) => [String(a.id), a.name] as const)} start={(free.find((a) => a.type === 'savings') ?? free[0])?.id} onClose={() => setEdit(null)} />}
      </div>
    </Stale>
  );
}

function Edit({ goal, accounts, start, onClose }: { goal: Goal | null; accounts: (readonly [string, string])[]; start?: number; onClose: () => void }) {
  const { send, toast } = useApp();
  const [account, setAccount] = useState(String(goal?.account_id ?? start ?? ''));
  const [name, setName] = useState(goal?.name ?? '');
  const [target, setTarget] = useState(goal ? formatIDR(goal.target, { symbol: false }) : '');
  const [due, setDue] = useState(goal?.due ?? '');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function save(e: FormEvent) {
    e.preventDefault();
    const value = parseInput(target);
    if (!value || value < 0) return setError('Type an amount like 50.000.000.');
    setError(null);
    setBusy(true);
    await send('goals', { account: Number(account), name, target: value, due: due || null }).then(() => (toast(`${name.trim()} saved`), onClose()), () => setBusy(false));
  }
  const remove = () => send('goals/delete', { account: goal!.account_id }).then(() => (toast(`${goal!.name} removed`), onClose()), () => {});
  return (
    <Dialog title={goal ? goal.name : 'Add goal'} sub={goal ? goal.account : 'It follows the balance of the account you save in.'} onClose={onClose}>
      <form className="form" onSubmit={save}>
        <div className="form-row">
          <Field wide label="What for"><Input value={name} maxLength={60} onChange={(e) => setName(e.target.value)} required autoFocus /></Field>
          {!goal && <Field wide label="Saved in"><Select value={account} onChange={setAccount} options={accounts} /></Field>}
          <Field label="Target"><MoneyInput value={target} onChange={(e) => setTarget(e.target.value)} placeholder="50.000.000" required /></Field>
          <Field label="By, if there is a date"><Input type="date" value={due} onChange={(e) => setDue(e.target.value)} /></Field>
        </div>
        {error && <Notice tone="bad">{error}</Notice>}
        <div className="row end">{goal && <IconButton icon="trash" label={`Remove ${goal.name}`} onClick={remove} />}<Button onClick={onClose}>Cancel</Button><Button kind="primary" type="submit" busy={busy}>Save</Button></div>
      </form>
    </Dialog>
  );
}
