import { Component, createContext, lazy, Suspense, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { StoredCategory } from '../../shared/categories.ts';
import type { Account } from '../../shared/api.ts';
import { addMonths, monthEnd, monthStart } from '../../shared/dates.ts';
import { ApiError, request, useLoad, type Mode } from './api.ts';
import { isDark, setHidden, setTheme, usePrefs } from './prefs.ts';
import { NewEntry } from './entry.tsx';
import { Palette } from './palette.tsx';
import { Button, Icon, IconButton, Menu, Notice, Spinner, type IconName } from './ui.tsx';
import { SignIn } from './signin.tsx';
import Overview from './pages/overview.tsx';

const Transactions = lazy(() => import('./pages/transactions.tsx'));
const InOut = lazy(() => import('./pages/in-out.tsx'));
const Spending = lazy(() => import('./pages/spending.tsx'));
const Subscriptions = lazy(() => import('./pages/subscriptions.tsx'));
const Debts = lazy(() => import('./pages/debts.tsx'));
const Forecast = lazy(() => import('./pages/forecast.tsx'));
const Goals = lazy(() => import('./pages/goals.tsx'));
const NetWorth = lazy(() => import('./pages/networth.tsx'));
const Import = lazy(() => import('./pages/import.tsx'));
const Settings = lazy(() => import('./pages/settings.tsx'));

export interface AppState {
  mode: Mode; today: string; first: string | null; last: string | null; n: number;
  accounts: Account[]; categories: StoredCategory[]; gaps: { accountId: number; after: string; before: string; difference: number }[];
  suggested: number; needs: number; mismatches: number;
}
export interface Period { preset: string; from: string; to: string }

/** A button in a message. The message goes away when it is pressed. */
interface ToastAction { name: string; run: () => void }

interface App {
  state: AppState;
  mode: Mode;
  setMode: (m: Mode) => void;
  /** Read from the current database: get<T>('flow?...'). */
  path: (p: string) => string;
  /** Write to the current database, then reload everything on screen. */
  send: <T = unknown>(p: string, body: unknown) => Promise<T>;
  /** Pass to useLoad so data reloads after every change. */
  version: number;
  refresh: () => void;
  period: Period;
  setPeriod: (p: Period) => void;
  /** Empty means every account. */
  accounts: number[];
  setAccounts: (a: number[]) => void;
  /** "from=…&to=…&accounts=…" for the current filters. */
  filter: string;
  toast: (text: string, bad?: boolean, actions?: ToastAction[]) => void;
}
const Context = createContext<App | null>(null);
export const useApp = () => useContext(Context)!;
/** Loads a path of the current database and reloads it after every change. */
export function useDb<T>(p: string | null) {
  const { path, version } = useApp();
  return useLoad<T>(p === null ? null : path(p), version);
}

/** In groups, as the side bar shows them. `phone` is the short name of the ones in the bar at the bottom of a phone. */
export const PAGES: { id: string; name: string; icon: IconName; view: () => ReactNode; group: string; phone?: string }[] = [
  { id: 'overview', name: 'Overview', icon: 'flow', group: '', view: () => <Overview />, phone: 'Overview' },
  { id: 'income', name: 'Income', icon: 'income', group: '', view: () => <InOut direction="in" /> },
  { id: 'expenses', name: 'Expenses', icon: 'expense', group: '', view: () => <InOut direction="out" /> },
  { id: 'transactions', name: 'Transactions', icon: 'list', group: '', view: () => <Transactions />, phone: 'Transactions' },
  { id: 'spending', name: 'Spending & budgets', icon: 'bars', group: 'Spending', view: () => <Spending />, phone: 'Spending' },
  { id: 'subscriptions', name: 'Subscriptions', icon: 'repeat', group: 'Spending', view: () => <Subscriptions /> },
  { id: 'forecast', name: 'Forecast', icon: 'line', group: 'Ahead', view: () => <Forecast />, phone: 'Forecast' },
  { id: 'debts', name: 'Debt payoff', icon: 'down', group: 'Ahead', view: () => <Debts /> },
  { id: 'goals', name: 'Goals', icon: 'flag', group: 'Ahead', view: () => <Goals /> },
  { id: 'networth', name: 'Net worth', icon: 'stack', group: 'Ahead', view: () => <NetWorth /> },
  { id: 'import', name: 'Import', icon: 'import', group: 'Data', view: () => <Import /> },
  { id: 'settings', name: 'Settings & data', icon: 'gear', group: 'Data', view: () => <Settings /> },
];

/** "#/transactions?tab=needs" → ["transactions", params] */
export function useRoute(): [string, URLSearchParams] {
  const [hash, set] = useState(location.hash);
  useEffect(() => {
    const on = () => (set(location.hash), window.scrollTo(0, 0));
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return useMemo(() => {
    const [page, query] = hash.replace(/^#\/?/, '').split('?');
    return [PAGES.some((p) => p.id === page) ? page! : 'overview', new URLSearchParams(query)];
  }, [hash]);
}
export const useParams = () => useRoute()[1];
export const go = (to: string) => void (location.hash = `#/${to}`);
/** A merchant can be a person, so its name stays out of the address, which browsers keep and may sync. */
export const chosenMerchant = {
  set: (key: string) => { try { sessionStorage.setItem('merchant', key); } catch { /* private window */ } },
  get: () => { try { return sessionStorage.getItem('merchant'); } catch { return null; } },
};

const stored = (key: string) => { try { return localStorage.getItem(key); } catch { return null; } };
const store = (key: string, v: string) => { try { localStorage.setItem(key, v); } catch { /* private window */ } };

export function Root() {
  const session = useLoad<{ signedIn: boolean; needsSetup: boolean; canSetUp: boolean }>('session');
  useEffect(() => {
    window.addEventListener('signed-out', session.reload);
    return () => window.removeEventListener('signed-out', session.reload);
  }, [session.reload]);
  if (!session.data) return <main className="lonely">{session.error ? <Notice tone="bad">{session.error}</Notice> : <Spinner />}</main>;
  if (!session.data.signedIn) return <SignIn {...session.data} done={session.reload} />;
  return <Shell signedOut={() => (chosenMerchant.set(''), session.reload())} />;
}

function Shell({ signedOut }: { signedOut: () => void }) {
  const [mode, setModeState] = useState<Mode>(() => (stored('mode') === 'demo' ? 'demo' : 'real'));
  const [version, setVersion] = useState(0);
  const refresh = useCallback(() => setVersion((v) => v + 1), []);
  const state = useLoad<AppState>(`${mode}/state`, version);
  const ready = state.data?.mode === mode ? state.data : null;
  const [page] = useRoute();
  const [more, setMore] = useState(false);
  const [open, setOpen] = useState<'find' | 'entry' | null>(null);
  const { theme, hidden } = usePrefs(); // every amount on screen follows `hidden`, so the whole page renders again
  const [chosen, setPeriod] = useState<Period | null>(null);
  const [accounts, setAccounts] = useState<number[]>([]);
  const [toasts, setToasts] = useState<{ id: number; text: string; bad: boolean; actions: ToastAction[] }[]>([]);
  const drop = (id: number) => setToasts((t) => t.filter((x) => x.id !== id));
  const toast = useCallback((text: string, bad = false, actions: ToastAction[] = []) => {
    const id = Math.random();
    setToasts((t) => [...t.slice(-2), { id, text, bad, actions }]);
    setTimeout(() => drop(id), actions.length ? 10_000 : bad ? 8000 : 4000);
  }, []);
  const setMode = useCallback((m: Mode) => {
    store('mode', m);
    setPeriod(null);
    setAccounts([]);
    setModeState(m);
  }, []);
  useEffect(() => setMore(false), [page]);
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== 'k' || !(e.metaKey || e.ctrlKey) || document.querySelector('dialog[open]')) return;
      e.preventDefault();
      setOpen('find');
    };
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  }, []);

  const period = chosen ?? latestPeriod(ready);
  const app = useMemo<App | null>(() => ready && {
    state: ready, mode, setMode, version, refresh, period, setPeriod, accounts, setAccounts, toast,
    path: (p) => `${mode}/${p}`,
    send: async <T,>(p: string, body: unknown) => {
      try {
        const out = await request<T>(`${mode}/${p}`, body);
        refresh();
        return out;
      } catch (e) {
        toast((e as ApiError).message, true);
        throw e;
      }
    },
    filter: `from=${period.from}&to=${period.to}${accounts.length ? `&accounts=${accounts.join(',')}` : ''}`,
  }, [ready, mode, setMode, version, refresh, period.from, period.to, period.preset, accounts, toast]);

  if (!app) return <main className="lonely">{state.error ? <Notice tone="bad">{state.error}</Notice> : <Spinner />}</main>;
  const current = PAGES.find((p) => p.id === page)!;
  const review = app.state.needs + app.state.suggested;
  const link = (p: (typeof PAGES)[number], name = p.name) => (
    <a key={p.id} href={`#/${p.id}`} className="nav-link" aria-current={p.id === page ? 'page' : undefined}>
      <Icon name={p.icon} />
      <span>{name}</span>
      {p.id === 'transactions' && review > 0 && <b className="badge" aria-label={`${review} to review`}>{review}</b>}
      {p.id === 'import' && app.state.mismatches > 0 && <b className="badge bad" aria-label={`${app.state.mismatches} ${app.state.mismatches === 1 ? 'statement does' : 'statements do'} not add up`}>!</b>}
    </a>
  );
  const signOut = () => void request('logout', {}).finally(signedOut);
  const dark = isDark(theme);
  return (
    <Context value={app}>
      <a className="skip" href="#main" onClick={(e) => (e.preventDefault(), document.getElementById('main')?.focus())}>Skip to content</a>
      <div className="shell">
        <nav className="side" aria-label="Sections">
          <div className="brand"><img src="/icon.svg" alt="" width="32" height="32" />Money</div>
          {[...Map.groupBy(PAGES, (p) => p.group)].map(([group, pages]) => <div key={group} className="nav-group" role="group" aria-label={group || 'Main'}>{group && <h2>{group}</h2>}{pages.map((p) => link(p))}</div>)}
          <button className="nav-link quiet" onClick={signOut}><Icon name="out" /><span>Sign out</span></button>
        </nav>
        <div className="page">
          <header className="topbar">
            <img className="topbar-logo" src="/icon.svg" alt="" width="30" height="30" />
            {mode === 'demo' && <span className="demo-pill" role="status"><b>Demo</b><span>made-up data</span><Button kind="text" onClick={() => setMode('real')}>Use my own</Button></span>}
            <Button className="find" icon="search" aria-label="Search" aria-keyshortcuts="Meta+K Control+K" onClick={() => setOpen('find')}><span>Search</span><kbd>{/Mac|iPhone|iPad/.test(navigator.platform) ? '⌘K' : 'Ctrl K'}</kbd></Button>
            <IconButton icon={hidden ? 'hide' : 'eye'} label={hidden ? 'Show amounts' : 'Hide amounts'} aria-pressed={hidden} onClick={() => setHidden(!hidden)} />
            <IconButton icon={dark ? 'sun' : 'moon'} label={dark ? 'Light colours' : 'Dark colours'} onClick={() => setTheme(dark ? 'light' : 'dark')} />
            <Menu icon="plus" name="Add" look="btn primary" end>
              {(close) => (
                <>
                  <Button kind="ghost" icon="import" onClick={() => (close(), go('import'))}>Import a statement</Button>
                  <Button kind="ghost" icon="plus" onClick={() => (close(), setOpen('entry'))}>Add an entry by hand</Button>
                </>
              )}
            </Menu>
          </header>
          <main id="main" tabIndex={-1}>
            <Suspense fallback={<Spinner />}><div key={`${mode} ${page}`} className="enter"><Fault>{current.view()}</Fault></div></Suspense>
          </main>
        </div>
      </div>
      {open === 'find' && <Palette onClose={() => setOpen(null)} onEntry={() => setOpen('entry')} />}
      {open === 'entry' && <NewEntry onClose={() => setOpen(null)} />}
      <nav className="tabs" aria-label="Sections">
        {PAGES.filter((p) => p.phone).map((p) => link(p, p.phone))}
        <button className="nav-link" aria-expanded={more} onClick={() => setMore(!more)} aria-current={!current.phone ? 'page' : undefined}><Icon name="more" /><span>More</span>{app.state.mismatches > 0 && <b className="badge bad" aria-label="Something under Import needs you">!</b>}</button>
      </nav>
      {more && (
        <div className="sheet-back" onClick={() => setMore(false)}>
          <div className="sheet" role="dialog" aria-label="More sections" onClick={(e) => e.stopPropagation()}>
            {PAGES.filter((p) => !p.phone).map((p) => link(p))}
            <button className="nav-link" onClick={signOut}><Icon name="out" /><span>Sign out</span></button>
          </div>
        </div>
      )}
      <div className="toasts" role="status" aria-live="polite">{toasts.map((t) => <div key={t.id} className={t.bad ? 'toast bad' : 'toast'}><span>{t.text}</span>{t.actions.map((a) => <Button key={a.name} kind="text" onClick={() => (drop(t.id), a.run())}>{a.name}</Button>)}</div>)}</div>
    </Context>
  );
}

/** A fault in one page leaves the rest of the app usable. */
class Fault extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError = () => ({ failed: true });
  override render() {
    return this.state.failed ? <Notice tone="bad" action={<Button onClick={() => location.reload()}>Load again</Button>}>This page could not be shown. Your data is safe.</Notice> : this.props.children;
  }
}

/** Statements lag behind, so periods count back from the newest transaction, not from today. */
function latestPeriod(s: AppState | null): Period {
  const last = s?.last ?? s?.today ?? '2026-01-31';
  return { preset: '6m', from: addMonths(monthStart(last), -5), to: monthEnd(last) };
}

/** What an empty page will show, so a new user knows why to come back to it. */
const LATER: Record<string, string> = {
  income: 'What you earned, with every payment that came in.',
  expenses: 'What you paid, with every payment that went out and its category.',
  transactions: 'Every transaction of all your accounts in one list, with the shop and a category.',
  spending: 'What each category costs you, month by month, and whether you stay within a budget.',
  subscriptions: 'Subscriptions, bills and instalments that come back, found by themselves, and which of them became dearer.',
  debts: 'When your cards and loans are paid off, and how much interest a little extra a month saves.',
  forecast: 'Whether your money lasts for the next 90 days, with the bills and income that are coming.',
  goals: 'What you are saving for, and whether you get there in time.',
  networth: 'What you own minus what you owe, and how that changes over time.',
};

/** Shown on every page when a database has no transactions yet. `children` are other ways to begin on that page. */
export function Welcome({ children }: { children?: ReactNode }) {
  const { setMode, mode } = useApp();
  const [page] = useRoute();
  return (
    <section className="welcome">
      <h1>{LATER[page] ? PAGES.find((p) => p.id === page)!.name : 'See where your money goes'}</h1>
      <p>{LATER[page] ?? 'A flow chart from your income to every shop, made from your own bank statements.'}</p>
      <ol>
        <li><b>Download your statements</b><span>As PDF or CSV, from your bank’s app or website. Three months or more give the best picture.</span></li>
        <li><b>Import them here</b><span>They are read on this computer and nothing is sent anywhere. The app checks that the balances add up before you save.</span></li>
        <li><b>Name what is left</b><span>Most shops get a category by themselves. For the rest you choose once, also for the future.</span></li>
      </ol>
      <div className="row">
        <Button kind="primary" onClick={() => go('import')}>Import a statement</Button>
        {mode === 'real' && <Button onClick={() => setMode('demo')}>Look around with demo data</Button>}
        {children}
      </div>
    </section>
  );
}
