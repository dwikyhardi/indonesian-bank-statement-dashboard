import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { addMonths, formatDate, formatMonth, monthEnd, monthStart } from '../../shared/dates.ts';
import { formatIDR } from './money.ts';
import { go, useApp, useRoute } from './app.tsx';
import { Button, Check, Chip, Icon, IconButton, Input, Menu, Segmented, Select, Stepper } from './controls.tsx';

export * from './controls.tsx';

/** Holds the place of what is loading. It shows after a moment, so a quick answer does not flicker. `rows` is the number of grey lines. */
export const Spinner = ({ rows = 5 }: { rows?: number }) => (
  <div className="loading" role="status"><span className="sr">Loading…</span>{Array.from({ length: rows }, (_, i) => <i key={i} style={{ '--w': `${[62, 88, 74, 94, 56][i % 5]}%` } as CSSProperties} />)}</div>
);
export const Notice = ({ tone = 'info', children, action }: { tone?: 'info' | 'warn' | 'bad' | 'good'; children: ReactNode; action?: ReactNode }) => (
  <div className={`notice ${tone}`} role={tone === 'bad' ? 'alert' : undefined}><Icon name={tone === 'good' ? 'check' : tone === 'info' ? 'info' : 'warn'} /><div>{children}</div>{action}</div>
);
/** A titled block of the page. `aside` sits at the right of the heading. */
export const Card = ({ title, sub, aside, children, className = '', id }: { title?: ReactNode; sub?: ReactNode; aside?: ReactNode; children: ReactNode; className?: string; id?: string }) => (
  <section className={`card ${className}`} id={id}>
    {(title || sub || aside) && <header><div>{title && <h2>{title}</h2>}{sub && <p>{sub}</p>}</div>{aside}</header>}
    {children}
  </section>
);
/** `help` explains the page: assumptions, rules and limits. It opens in a side panel, because nobody finds it under a list. */
export function PageHead({ title, sub, help, children }: { title: string; sub?: ReactNode; help?: ReactNode; children?: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <header className="page-head">
      <div><h1>{title}</h1>{sub && <p>{sub}</p>}</div>
      {(help || children) && <div className="row">{children}{help && <IconButton icon="info" label="How this works" onClick={() => setOpen(true)} />}</div>}
      {open && <Drawer title="How this works" sub={title} onClose={() => setOpen(false)}><div className="help">{help}</div></Drawer>}
    </header>
  );
}

/** `todo` shows the count as a mark that asks for attention. */
export interface Tab<T extends string> { id: T; name: string; count?: number; todo?: boolean }
/** Splits a page that holds more than one list, so every list is the last thing on its tab. The choice is kept in the address as ?tab=; the first tab needs none. */
export function Tabs<T extends string>({ label, tabs, children }: { label: string; tabs: readonly Tab<T>[]; children: (tab: T) => ReactNode }) {
  const [page, params] = useRoute();
  const bar = useRef<HTMLDivElement>(null);
  const at = Math.max(0, tabs.findIndex((t) => t.id === params.get('tab')));
  const tab = tabs[at]!.id;
  const open = (i: number) => go(i ? `${page}?tab=${tabs[i]!.id}` : page);
  useEffect(() => void bar.current!.children[at]!.scrollIntoView({ block: 'nearest', inline: 'nearest' }), [at]); // newer browsers return a promise here
  return (
    <>
      <div className="tabbar" role="tablist" aria-label={label} ref={bar} onKeyDown={(e) => {
        const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
        if (!step) return;
        const next = (at + step + tabs.length) % tabs.length;
        open(next);
        (bar.current!.children[next] as HTMLElement).focus();
      }}>
        {tabs.map((t, i) => (
          <button key={t.id} role="tab" id={`tab-${t.id}`} aria-selected={i === at} aria-controls="tab-panel" tabIndex={i === at ? 0 : -1} onClick={() => open(i)}>
            {t.name}{!!t.count && <b className={t.todo ? 'badge' : 'badge plain'}>{t.count.toLocaleString('id-ID')}</b>}
          </button>
        ))}
      </div>
      <div key={tab} id="tab-panel" role="tabpanel" aria-labelledby={`tab-${tab}`} className="tab-panel">{children(tab)}</div>
    </>
  );
}
/** Picks one of several lists inside a tab or card. Goes above the list. */
export const Views = <T extends string>({ label, value, options, onChange }: { label: string; value: T; options: readonly (readonly [T, string, number?])[]; onChange: (v: T) => void }) => (
  <div className="row" role="group" aria-label={label}>{options.map(([id, name, n]) => <Chip key={id} aria-pressed={id === value} onClick={() => onChange(id)}>{name}{n !== undefined && <span className="chip-n">{n.toLocaleString('id-ID')}</span>}</Chip>)}</div>
);
/** The numbers behind a chart. Goes in the heading of its card; the table opens in a side panel and pushes nothing down. `children` can take a function that closes it. */
export function AsTable({ title, children }: { title: string; children: ReactNode | ((close: () => void) => ReactNode) }) {
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  return <><IconButton icon="table" label="Show as a table" onClick={() => setOpen(true)} />{open && <Drawer title={title} onClose={close}>{typeof children === 'function' ? children(close) : children}</Drawer>}</>;
}
/** The one large amount of a page. Each digit rolls to its new value, so a change is seen where it happens. */
export function BigMoney({ value }: { value: number }) {
  const text = formatIDR(value);
  const [, sign, digits] = /^(\u2212?)Rp(.*)$/.exec(text)!;
  return (
    <span className="big-money">
      <span className="sr">{text}</span>
      <span aria-hidden="true">{sign}<small>Rp</small>{[...digits!].map((ch, i, a) => /\d/.test(ch)
        ? <span key={a.length - i} className="digit" style={{ '--d': ch } as CSSProperties}><span>{'0123456789'.split('').map((d) => <i key={d}>{d}</i>)}</span></span>
        : <span key={a.length - i}>{ch}</span>)}</span>
    </span>
  );
}
export const Stat = ({ label, value, note }: { label: ReactNode; value: ReactNode; note?: ReactNode }) => (
  <div className="stat"><span>{label}</span><b>{value}</b>{note && <small>{note}</small>}</div>
);
/** An amount in a table or list. `sign` shows + and −; green is only for money coming in. */
export const Money = ({ value, sign, strong }: { value: number; sign?: boolean; strong?: boolean }) => (
  <span className={`money${sign && value > 0 ? ' in' : ''}${strong ? ' strong' : ''}`}>{formatIDR(value, { sign })}</span>
);
export const Empty = ({ children }: { children: ReactNode }) => <p className="empty">{children}</p>;
/** Keeps old content visible, dimmed, while new data loads. */
export const Stale = ({ when, children }: { when: boolean; children: ReactNode }) => <div className={when ? 'stale' : undefined} aria-busy={when}>{children}</div>;

/** Side panel on wide screens, full height on phones. Uses the browser's own modal dialog. */
export function Drawer({ title, sub, onClose, children }: { title: ReactNode; sub?: ReactNode; onClose: () => void; children: ReactNode }) {
  return <Dialog className="drawer" title={title} sub={sub} onClose={onClose}>{children}</Dialog>;
}
export function Dialog({ title, sub, onClose, children, className = 'modal' }: { title: ReactNode; sub?: ReactNode; onClose: () => void; children: ReactNode; className?: string }) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  // Closing before React removes the element lets the browser hand focus back.
  useLayoutEffect(() => {
    const d = ref.current!;
    if (!d.open) d.showModal();
    // React focuses before the dialog is open, which does nothing.
    d.querySelector<HTMLElement>('[data-focus]')?.focus();
    return () => d.close();
  }, []);
  return (
    <dialog ref={ref} className={className} aria-labelledby={id} onCancel={(e) => (e.stopPropagation(), e.preventDefault(), onClose())} onMouseDown={(e) => e.target === ref.current && onClose()}>
      <div className="dialog-body">
        <header><div><h2 id={id}>{title}</h2>{sub && <p>{sub}</p>}</div><Button kind="ghost" icon="close" aria-label="Close" onClick={onClose} /></header>
        {children}
      </div>
    </dialog>
  );
}

export const GROUPS = [['income', 'Income'], ['expense', 'Spending'], ['debt', 'Debt'], ['savings', 'Savings'], ['fees', 'Fees & interest']] as const;
/** All categories in groups. Hidden ones are left out, except the one already chosen, so a form keeps its value; a filter passes `hidden` to offer them too. `none` is the empty choice; `options` adds others before the groups. */
export function CategorySelect({ value, onChange, label = 'Category', none = 'Needs a category', options = [], hidden = false }: { value: string | null; onChange: (id: string | null) => void; label?: string; none?: string; options?: [string, string][]; hidden?: boolean }) {
  const { state } = useApp();
  return (
    <Select aria-label={label} value={value ?? ''} onChange={(id) => onChange(id || null)} options={[['', none], ...options]}>
      {GROUPS.map(([kind, name]) => <optgroup key={kind} label={name}>{state.categories.filter((c) => c.kind === kind && (hidden || !c.hidden || c.id === value)).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</optgroup>)}
    </Select>
  );
}

/** "Jun – Nov 2026" for whole months, otherwise both dates. */
export function periodName({ from, to }: { from: string; to: string }): string {
  if (from !== monthStart(from) || to !== monthEnd(to)) return `${formatDate(from)} – ${formatDate(to)}`;
  if (from.slice(0, 7) === to.slice(0, 7)) return formatMonth(from);
  return `${from.slice(0, 4) === to.slice(0, 4) ? formatMonth(from).slice(0, 3) : formatMonth(from)} – ${formatMonth(to)}`;
}

/** The one filter row: period first, then accounts. Everything below it follows. */
export function Filters({ children }: { children?: ReactNode }) {
  const { state, period, setPeriod, accounts, setAccounts } = useApp();
  const last = state.last ?? state.today;
  const back = (n: number) => ({ from: addMonths(monthStart(last), 1 - n), to: monthEnd(last) });
  const year = last.slice(0, 4);
  const presets: [string, string, string, { from: string; to: string }][] = [
    ['1m', '1M', `Latest month, ${formatMonth(last)}`, back(1)], ['3m', '3M', 'Last 3 months', back(3)], ['6m', '6M', 'Last 6 months', back(6)], ['12m', '1Y', 'Last 12 months', back(12)], ['all', 'All', 'Everything', { from: state.first ?? last, to: last }],
  ];
  const shift = (n: number) => {
    const end = monthStart(period.to);
    // From a longer period, or one that ends inside a month, one step on is that last month itself.
    const from = n > 0 && (period.from !== end || period.to !== monthEnd(end)) ? end : addMonths(end, n);
    setPeriod({ preset: 'month', from, to: monthEnd(from) });
  };
  return (
    <div className="filters">
      <Segmented label="Period" value={presets.find((p) => p[0] === period.preset)?.[0] ?? null} options={presets.map(([id, short, full]) => [id, short, full] as const)} onChange={(id) => setPeriod({ preset: id, ...presets.find((p) => p[0] === id)![3] })} />
      <Menu icon="date" label={`Dates: ${periodName(period)}`} name={periodName(period)}>
        {() => (
          <div className="dates">
            <span className="label">One month</span>
            <Stepper unit="month" last={period.to >= monthEnd(last)} onStep={shift}>{formatMonth(period.to)}</Stepper>
            <span className="label">From and to</span>
            <span className="row">
              <Input type="date" aria-label="From" value={period.from} max={period.to} onChange={(e) => e.target.value && setPeriod({ ...period, preset: 'custom', from: e.target.value })} />
              <Input type="date" aria-label="To" value={period.to} min={period.from} onChange={(e) => e.target.value && setPeriod({ ...period, preset: 'custom', to: e.target.value })} />
            </span>
            <Button onClick={() => setPeriod({ preset: 'year', from: `${year}-01-01`, to: `${year}-12-31` })}>All of {year}</Button>
          </div>
        )}
      </Menu>
      <AccountPicker accounts={state.accounts.filter((a) => a.transactions > 0)} chosen={accounts} onChange={setAccounts} />
      {children}
    </div>
  );
}

export function AccountPicker({ accounts, chosen, onChange }: { accounts: { id: number; name: string }[]; chosen: number[]; onChange: (ids: number[]) => void }) {
  if (accounts.length < 2) return null;
  const on = (id: number) => !chosen.length || chosen.includes(id);
  const toggle = (id: number) => {
    const next = accounts.map((a) => a.id).filter((x) => (x === id ? !on(x) : on(x)));
    onChange(next.length === accounts.length || !next.length ? [] : next);
  };
  return (
    <Menu label="Accounts" name={chosen.length ? (chosen.length === 1 ? accounts.find((a) => a.id === chosen[0])?.name : `${chosen.length} accounts`) : 'All accounts'}>
      {() => (
        <>
          <Button kind="link" disabled={!chosen.length} onClick={() => onChange([])}>Show all accounts</Button>
          {accounts.map((a) => <Check key={a.id} checked={on(a.id)} onChange={() => toggle(a.id)}>{a.name}<Button kind="link" small onClick={() => onChange([a.id])}>only</Button></Check>)}
        </>
      )}
    </Menu>
  );
}
