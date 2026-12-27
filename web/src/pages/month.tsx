// "What changed" on the Overview: the latest full month against the ones before it.
import type { MonthChange, MonthReview } from '../../../shared/api.ts';
import { formatDate, formatMonth, monthEnd } from '../../../shared/dates.ts';
import { formatIDR } from '../money.ts';
import { go, useApp, useDb } from '../app.tsx';
import { usually } from '../lines.tsx';
import { CategoryMark, hueOf, Mark } from '../marks.tsx';
import { Bar, Card, Notice } from '../ui.tsx';

const SHOWN = 6;
const EVERY = { weekly: 'a week', monthly: 'a month', quarterly: 'a quarter', yearly: 'a year' };
const said = (c: MonthChange) => (c.over ? `${formatIDR(c.over)} over budget` : c.change > 0 ? `${usually(c.change)} more than usual` : `${usually(-c.change)} less than usual`);

export function WhatChanged() {
  const { accounts, setPeriod } = useApp();
  const { data, error } = useDb<{ review: MonthReview | null }>(`month${accounts.length ? `?accounts=${accounts.join(',')}` : ''}`);
  if (error) return <Notice tone="bad">{error}</Notice>;
  const r = data?.review;
  if (!r) return null;
  const month = formatMonth(r.month), more = r.spent - r.usual;
  const show = (to: string) => {
    setPeriod({ preset: 'month', from: r.month, to: monthEnd(r.month) });
    go(to);
  };
  return (
    <Card title={`What changed in ${month}`} sub={
      <>You spent {formatIDR(r.spent)}{!r.missing.length && (more ? `, ${usually(Math.abs(more))} ${more > 0 ? 'more' : 'less'} than usual` : ', the same as usual')}. Usual is {r.before === 1 ? 'the month before' : `the average of the ${r.before} months before`}.</>
    }>
      {r.missing.length > 0 && <Notice tone="warn">{month} is not complete yet, so what cost less is not shown. Statements so far: {r.missing.map((a) => `${a.name} until ${formatDate(a.until)}`).join(', ')}.</Notice>}
      {r.changes.length + r.prices.length === 0 ? <p className="muted">Nothing unusual. No category moved by more than 15% and Rp100.000.</p> : (
        <ul className="changes">
          {r.prices.map((p) => <li key={`price ${p.name} ${p.change}`}><a href="#/subscriptions"><Mark name={p.name} category="subscriptions" /><span><b>{p.name}</b><small>New price since this month</small></span><span className="said up">{formatIDR(p.change)} more {EVERY[p.cadence]}</span></a></li>)}
          {r.changes.slice(0, SHOWN).map((c) => {
            // Over budget, the budget is what it is measured against; otherwise what is usual.
            const mark = c.over && c.budget ? c.budget : c.usual, top = Math.max(c.value, mark, 1);
            return (
              <li key={c.id}>
                <a href={`#/transactions?category=${c.id}`} onClick={(e) => (e.preventDefault(), show(`transactions?category=${c.id}`))}>
                  <CategoryMark id={c.id} />
                  <span><b>{c.name}</b><small>{formatIDR(c.value)}{c.over && c.budget ? ` of a ${formatIDR(c.budget)} budget` : `, usually ${usually(c.usual)}`}</small>{c.top && (c.over > 0 || c.change > 0) && <small className="chg-top">Largest: {c.top.name}, {formatIDR(c.top.value)}</small>}<Bar value={c.value / top} mark={mark / top} color={hueOf(c.id)} /></span>
                  <span className={`said ${c.over ? 'over' : c.change > 0 ? 'up' : 'down'}`}>{said(c)}</span>
                </a>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}
