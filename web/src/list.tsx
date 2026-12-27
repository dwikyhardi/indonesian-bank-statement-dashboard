// Long lists load while they are read. useRows gets pages from the server; useShown takes rows that are
// already here and puts them on screen in batches. Both give an `end` for <ListEnd>, which goes after the list.
import { useEffect, useRef, useState } from 'react';
import { request } from './api.ts';
import { useApp } from './app.tsx';
import { Button, Notice, Spinner } from './ui.tsx';

export interface End { left: number; onMore: () => void; busy?: boolean; error?: string | null }
type Page<T, X> = X & { rows: T[]; total: number };

/** A server list that answers `limit` and `offset` with { rows, total }. A new path starts again at the top; a saved change reads the rows on screen again. */
export function useRows<T, X = unknown>(path: string, size = 100) {
  const app = useApp();
  const url = app.path(path);
  const [got, setGot] = useState<{ url: string; list: Page<T, X> } | null>(null);
  const [state, setState] = useState<{ busy: 'all' | 'more' | null; failed: 'all' | 'more' | null; error: string | null }>({ busy: 'all', failed: null, error: null });
  const turn = useRef(0);
  const list = got?.list ?? null;
  const read = (offset: number, limit: number) => {
    const mine = ++turn.current;
    const what = offset ? 'more' : 'all';
    setState({ busy: what, failed: null, error: null });
    request<Page<T, X>>(`${url}${url.includes('?') ? '&' : '?'}limit=${limit}&offset=${offset}`).then((next) => {
      if (mine !== turn.current) return;
      // Another device changed something, so this page may not continue the rows that are here.
      if (offset && next.total !== list!.total) return read(0, offset + limit);
      setGot({ url, list: offset ? { ...next, rows: [...list!.rows, ...next.rows] } : next });
      setState({ busy: null, failed: null, error: null });
    }, (e: Error) => mine === turn.current && setState({ busy: null, failed: what, error: e.message }));
  };
  // shortcut: the server sends at most 5.000 rows at once, so after a change a longer list starts again at 5.000. Read it in parts if anyone gets there.
  const again = () => read(0, got?.url === url ? Math.max(size, got.list.rows.length) : size);
  useEffect(() => {
    again();
    return () => void turn.current++;
  }, [url, app.version]);
  // Rows that are out of date stay on screen until the new ones are here, but never get more.
  const end: End = { left: list && got!.url === url && state.failed !== 'all' ? list.total - list.rows.length : 0, onMore: () => read(list!.rows.length, size), busy: state.busy !== null, error: state.failed === 'more' ? state.error : null };
  return { list, loading: state.busy === 'all', error: state.failed === 'all' ? state.error : null, reload: again, end };
}

/** The first rows of a list that is already loaded, and more of them on the way down. `reach(i)` makes sure row i is on screen. */
export function useShown<T>(items: readonly T[], size = 40) {
  const [n, setN] = useState(size);
  const end: End = { left: items.length - n, onMore: () => setN(n + size) };
  return { rows: items.slice(0, n), reach: (i: number) => setN((x) => Math.max(x, i + size)), end };
}

/** Loads the next rows shortly before the reader gets here. Asks for a click only after a failure. */
export function ListEnd({ left, onMore, busy = false, error = null }: End) {
  const ref = useRef<HTMLDivElement>(null);
  const more = useRef(onMore);
  useEffect(() => void (more.current = onMore));
  useEffect(() => {
    if (left <= 0 || busy || error) return;
    // Starts again after every batch, because an end that stays in view is reported only once.
    const seen = new IntersectionObserver((e) => e.some((x) => x.isIntersecting) && more.current(), { root: ref.current!.closest('dialog'), rootMargin: '900px 0px' });
    seen.observe(ref.current!);
    return () => seen.disconnect();
  }, [left, busy, error]);
  if (left <= 0) return null;
  // The button goes away when it is pressed, so the keyboard stays here.
  const retry = () => (ref.current!.focus({ preventScroll: true }), onMore());
  return <div ref={ref} className="list-end" tabIndex={-1}>{error ? <Notice tone="bad" action={<Button onClick={retry}>Load more</Button>}>{error}</Notice> : <Spinner rows={2} />}</div>;
}

/** Goes above a list: "100 of 1.287 transactions". */
export const Count = ({ shown, total, one, many = `${one}s` }: { shown: number; total: number; one: string; many?: string }) => (
  <span className="count">{shown < total && `${shown.toLocaleString('id-ID')} of `}<b>{total.toLocaleString('id-ID')}</b> {total === 1 ? one : many}</span>
);
