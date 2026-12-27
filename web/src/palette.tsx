// Search from anywhere: pages, actions, categories and merchants. Opens with ⌘K or Ctrl K.
import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import type { LedgerRow } from '../../shared/api.ts';
import { request } from './api.ts';
import { chosenMerchant, go, PAGES, useApp } from './app.tsx';
import { CategoryMark, Mark } from './marks.tsx';
import { isDark, prefs, setHidden, setTheme } from './prefs.ts';
import { Icon, Input, type IconName } from './ui.tsx';

interface Found { id: string; name: string; note?: string; mark: ReactNode; run: () => void }
const icon = (name: IconName) => <span className="mark small plain"><Icon name={name} size={17} /></span>;

export function Palette({ onClose, onEntry }: { onClose: () => void; onEntry: () => void }) {
  const { state, path, mode, setMode, setPeriod, setAccounts } = useApp();
  const [text, setText] = useState('');
  const [found, setFound] = useState<{ q: string; rows: LedgerRow[] }>({ q: '', rows: [] });
  /** The entry chosen by arrow or pointer. It stays chosen when more results arrive. */
  const [picked, setPicked] = useState<string | null>(null);
  const [waiting, setWaiting] = useState(false);
  const box = useRef<HTMLDialogElement>(null);
  const id = useId();
  const q = text.trim().toLowerCase();
  useLayoutEffect(() => {
    const d = box.current!;
    if (!d.open) d.showModal();
    return () => d.close();
  }, []);
  useEffect(() => {
    setPicked(null);
    setWaiting(false);
    if (q.length < 2) return;
    let live = true;
    const t = setTimeout(() => request<{ rows: LedgerRow[] }>(path(`transactions?${new URLSearchParams({ q, limit: '60' })}`)).then((r) => r.rows, () => []).then((rows) => live && setFound({ q, rows })), 140);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [q, path]);

  const everything = () => (setAccounts([]), setPeriod({ preset: 'all', from: state.first ?? state.today, to: state.last ?? state.today }));
  const { hidden, theme } = prefs();
  const actions: Found[] = [
    { id: 'do import', name: 'Import a statement', mark: icon('import'), run: () => go('import') },
    { id: 'do entry', name: 'Add cash or another entry', mark: icon('plus'), run: onEntry },
    { id: 'do hide', name: hidden ? 'Show amounts' : 'Hide amounts', mark: icon(hidden ? 'eye' : 'hide'), run: () => setHidden(!hidden) },
    { id: 'do theme', name: isDark(theme) ? 'Light colours' : 'Dark colours', mark: icon(isDark(theme) ? 'sun' : 'moon'), run: () => setTheme(isDark(theme) ? 'light' : 'dark') },
    { id: 'do demo', name: mode === 'demo' ? 'Use my own data' : 'Look around with demo data', mark: icon('swap'), run: () => setMode(mode === 'demo' ? 'real' : 'demo') },
  ];
  const has = (f: Found) => f.name.toLowerCase().includes(q);
  const merchants = [...new Map((found.q === q ? found.rows : []).map((r) => [r.merchant_key, r])).values()].slice(0, 6).map((r): Found => ({
    id: `m ${r.merchant_key}`, name: r.merchant, note: 'All transactions', mark: <Mark small name={r.merchant} category={r.category} />,
    // The name stays out of the address; the number only makes the address a new one.
    run: () => (chosenMerchant.set(r.merchant_key), everything(), go(`transactions?merchant=${Date.now()}`)),
  }));
  const groups = ([
    ['Pages', PAGES.map((p): Found => ({ id: `p ${p.id}`, name: p.name, mark: icon(p.icon), run: () => go(p.id) })).filter(has)],
    ['Categories', q ? state.categories.filter((c) => !c.hidden).map((c): Found => ({ id: `c ${c.id}`, name: c.name, mark: <CategoryMark small id={c.id} />, run: () => go(`transactions?category=${c.id}`) })).filter(has).slice(0, 5) : []],
    ['Merchants', merchants],
    ['Actions', actions.filter(has)],
  ] as [string, Found[]][]).filter(([, list]) => list.length);
  const all = groups.flatMap(([, list]) => list);
  const on = all.find((f) => f.id === picked) ?? all[0];
  const run = (f: Found | undefined) => f && (onClose(), f.run());
  const pending = q.length > 1 && found.q !== q;
  // Enter before the answer is there opens the first result when it comes.
  useEffect(() => {
    if (waiting && !pending) run(on);
  }, [waiting, pending]);
  const onKeyDown = (e: KeyboardEvent) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (e.key === 'Enter') return e.preventDefault(), on ? run(on) : setWaiting(pending);
    if (!step || !all.length) return;
    e.preventDefault();
    const next = (all.indexOf(on!) + step + all.length) % all.length;
    setPicked(all[next]!.id);
    box.current!.querySelectorAll('[role=option]')[next]!.scrollIntoView({ block: 'nearest' });
  };
  return (
    <dialog ref={box} className="palette" aria-label="Search" onCancel={(e) => (e.preventDefault(), onClose())} onMouseDown={(e) => e.target === box.current && onClose()}>
      <Input before={<Icon name="search" />} placeholder="Merchant, category, page or action" aria-label="Search" role="combobox" aria-expanded aria-controls={id} aria-activedescendant={on && `${id}-${all.indexOf(on)}`} autoFocus autoComplete="off" spellCheck={false} value={text} onChange={(e) => setText(e.target.value)} onKeyDown={onKeyDown} />
      <div id={id} role="listbox" aria-label="Results">
        {groups.map(([name, list]) => (
          <div key={name} role="group" aria-label={name}>
            <h3>{name}</h3>
            {list.map((f) => <div key={f.id} id={`${id}-${all.indexOf(f)}`} role="option" aria-selected={f === on} onPointerMove={() => setPicked(f.id)} onClick={() => run(f)}>{f.mark}<span>{f.name}</span>{f.note && <small>{f.note}</small>}</div>)}
          </div>
        ))}
        {!all.length && !pending && <p className="empty">Nothing found for “{text.trim()}”.</p>}
      </div>
    </dialog>
  );
}
