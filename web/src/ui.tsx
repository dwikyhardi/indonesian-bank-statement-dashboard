import { useEffect, useId, useLayoutEffect, useRef, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { addMonths, formatDate, formatMonth, monthEnd, monthStart } from '../../shared/dates.ts';
import { formatIDR } from '../../shared/money.ts';
import { useApp } from './app.tsx';

const ICONS = {
  flow: 'M3 6c9 0 9 5 18 5M3 13c9 0 9 5 18 5', list: 'M8 6h13M8 12h13M8 18h13M3.5 6h.01M3.5 12h.01M3.5 18h.01', bars: 'M4 20V10M10 20V4M16 20v-7M22 20H2',
  repeat: 'M4 11a7 7 0 0 1 12-4l3 3M19 4v6h-6M20 13a7 7 0 0 1-12 4l-3-3M5 20v-6h6', down: 'M3 6l7 7 4-4 7 8M21 11v6h-6', line: 'M3 17l5-6 4 3 8-9M3 21h18',
  stack: 'M12 3l9 5-9 5-9-5 9-5zM3 13l9 5 9-5', import: 'M12 3v12M7 10l5 5 5-5M4 20h16', gear: 'M4 7h10M18 7h2M4 17h2M10 17h10M16 5v4M8 15v4', out: 'M14 4h5v16h-5M10 8l-4 4 4 4M6 12h9',
  more: 'M5 12h.01M12 12h.01M19 12h.01', close: 'M6 6l12 12M18 6L6 18', left: 'M15 5l-7 7 7 7', right: 'M9 5l7 7-7 7', check: 'M5 13l4 4L19 7', warn: 'M12 4l9 16H3L12 4zM12 10v4M12 17h.01',
  info: 'M12 11v6M12 7.5h.01M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z', swap: 'M4 8h14l-3-3M20 16H6l3 3', search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM20 20l-4-4', lock: 'M6 11h12v9H6zM9 11V8a3 3 0 0 1 6 0v3', plus: 'M12 5v14M5 12h14', trash: 'M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13',
} as const;
export type IconName = keyof typeof ICONS;
export const Icon = ({ name, size = 18 }: { name: IconName; size?: number }) => (
  <svg className="icon" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={ICONS[name]} /></svg>
);

export function Button({ kind = 'plain', busy, icon, children, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { kind?: 'plain' | 'primary' | 'danger' | 'ghost'; busy?: boolean; icon?: IconName }) {
  return <button type="button" {...rest} disabled={rest.disabled || busy} className={`btn ${kind} ${rest.className ?? ''}`}>{busy ? <span className="spin" /> : icon && <Icon name={icon} size={16} />}{children}</button>;
}
export const Spinner = () => <div className="loading" role="status"><span className="spin" /> Loading…</div>;
export const Notice = ({ tone = 'info', children, action }: { tone?: 'info' | 'warn' | 'bad' | 'good'; children: ReactNode; action?: ReactNode }) => (
  <div className={`notice ${tone}`} role={tone === 'bad' ? 'alert' : undefined}><Icon name={tone === 'good' ? 'check' : tone === 'info' ? 'info' : 'warn'} /><div>{children}</div>{action}</div>
);
export function Field({ label, hint, children, inline }: { label: string; hint?: ReactNode; children: ReactNode; inline?: boolean }) {
  return <label className={inline ? 'field inline' : 'field'}><span>{label}</span>{children}{hint && <small>{hint}</small>}</label>;
}
/** A titled block of the page. `aside` sits at the right of the heading. */
export const Card = ({ title, sub, aside, children, className = '', id }: { title?: ReactNode; sub?: ReactNode; aside?: ReactNode; children: ReactNode; className?: string; id?: string }) => (
  <section className={`card ${className}`} id={id}>
    {(title || aside) && <header><div>{title && <h2>{title}</h2>}{sub && <p>{sub}</p>}</div>{aside}</header>}
    {children}
  </section>
);
export const PageHead = ({ title, sub, children }: { title: string; sub?: ReactNode; children?: ReactNode }) => (
  <header className="page-head"><div><h1>{title}</h1>{sub && <p>{sub}</p>}</div>{children}</header>
);
export const Stat = ({ label, value, note, big }: { label: ReactNode; value: ReactNode; note?: ReactNode; big?: boolean }) => (
  <div className={big ? 'stat big' : 'stat'}><span>{label}</span><b>{value}</b>{note && <small>{note}</small>}</div>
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
    return () => d.close();
  }, []);
  return (
    <dialog ref={ref} className={className} aria-labelledby={id} onCancel={(e) => (e.preventDefault(), onClose())} onMouseDown={(e) => e.target === ref.current && onClose()}>
      <div className="dialog-body">
        <header><div><h2 id={id}>{title}</h2>{sub && <p>{sub}</p>}</div><Button kind="ghost" icon="close" aria-label="Close" onClick={onClose} /></header>
        {children}
      </div>
    </dialog>
  );
}

export function CategorySelect({ value, onChange, label = 'Category', none = 'Needs a category', disabled }: { value: string | null; onChange: (id: string | null) => void; label?: string; none?: string; disabled?: boolean }) {
  const { state } = useApp();
  const groups = [['income', 'Income'], ['expense', 'Spending'], ['debt', 'Debt'], ['savings', 'Savings'], ['fees', 'Fees & interest']] as const;
  return (
    <select aria-label={label} value={value ?? ''} disabled={disabled} className={value ? 'category' : 'category todo'} onChange={(e) => onChange(e.target.value || null)}>
      <option value="">{none}</option>
      {groups.map(([kind, name]) => <optgroup key={kind} label={name}>{state.categories.filter((c) => c.kind === kind).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</optgroup>)}
    </select>
  );
}

/** The one filter row: period first, then accounts. Everything below it follows. */
export function Filters({ children }: { children?: ReactNode }) {
  const { state, period, setPeriod, accounts, setAccounts } = useApp();
  const last = state.last ?? state.today;
  const back = (n: number) => ({ from: addMonths(monthStart(last), 1 - n), to: monthEnd(last) });
  const year = last.slice(0, 4);
  const presets: [string, string, { from: string; to: string }][] = [
    ['1m', `Latest month (${formatMonth(last)})`, back(1)], ['3m', 'Last 3 months', back(3)], ['6m', 'Last 6 months', back(6)], ['12m', 'Last 12 months', back(12)],
    ['year', `Year ${year}`, { from: `${year}-01-01`, to: `${year}-12-31` }], ['all', 'Everything', { from: state.first ?? last, to: last }],
  ];
  const oneMonth = period.from === monthStart(period.from) && period.to === monthEnd(period.from);
  const shift = (n: number) => {
    const from = addMonths(monthStart(period.from), n);
    setPeriod({ preset: 'month', from, to: monthEnd(from) });
  };
  return (
    <div className="filters">
      <select aria-label="Period" value={presets.some((p) => p[0] === period.preset) ? period.preset : oneMonth ? 'month' : 'custom'} onChange={(e) => {
        const p = presets.find((x) => x[0] === e.target.value);
        if (p) setPeriod({ preset: p[0], ...p[2] });
        else if (e.target.value === 'month') setPeriod({ preset: 'month', from: monthStart(last), to: monthEnd(last) });
        else setPeriod({ ...period, preset: 'custom' });
      }}>
        {presets.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        <option value="month">One month…</option>
        <option value="custom">Custom dates…</option>
      </select>
      {period.preset === 'month' || (oneMonth && period.preset !== 'custom') ? (
        <span className="stepper"><Button kind="ghost" icon="left" aria-label="Previous month" onClick={() => shift(-1)} /><b>{formatMonth(period.from)}</b><Button kind="ghost" icon="right" aria-label="Next month" disabled={period.to >= monthEnd(last)} onClick={() => shift(1)} /></span>
      ) : period.preset === 'custom' ? (
        <span className="dates">
          <input type="date" aria-label="From" value={period.from} max={period.to} onChange={(e) => e.target.value && setPeriod({ ...period, from: e.target.value })} />
          <input type="date" aria-label="To" value={period.to} min={period.from} onChange={(e) => e.target.value && setPeriod({ ...period, to: e.target.value })} />
        </span>
      ) : <span className="muted range">{formatDate(period.from)} to {formatDate(period.to)}</span>}
      <AccountPicker accounts={state.accounts.filter((a) => a.transactions > 0)} chosen={accounts} onChange={setAccounts} />
      {children}
    </div>
  );
}

function AccountPicker({ accounts, chosen, onChange }: { accounts: { id: number; name: string }[]; chosen: number[]; onChange: (ids: number[]) => void }) {
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const close = (e: Event) => ref.current?.open && !ref.current.contains(e.target as Node) && (ref.current.open = false);
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, []);
  if (accounts.length < 2) return null;
  const on = (id: number) => !chosen.length || chosen.includes(id);
  const toggle = (id: number) => {
    const next = accounts.map((a) => a.id).filter((x) => (x === id ? !on(x) : on(x)));
    onChange(next.length === accounts.length || !next.length ? [] : next);
  };
  return (
    <details className="picker" ref={ref} onKeyDown={(e) => e.key === 'Escape' && ref.current && (ref.current.open = false)}>
      <summary>{chosen.length ? (chosen.length === 1 ? accounts.find((a) => a.id === chosen[0])?.name : `${chosen.length} accounts`) : 'All accounts'}</summary>
      <div>
        {accounts.map((a) => <label key={a.id}><input type="checkbox" checked={on(a.id)} onChange={() => toggle(a.id)} />{a.name}<button type="button" onClick={() => onChange([a.id])}>only</button></label>)}
        {chosen.length > 0 && <Button kind="ghost" onClick={() => onChange([])}>Show all accounts</Button>}
      </div>
    </details>
  );
}
