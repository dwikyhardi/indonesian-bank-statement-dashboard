// Cash and other entries typed by hand.
import { formatDate } from '../../shared/dates.ts';
import { all, COVERS_TO, get, getSetting, run, setSetting, type Db } from '../db.ts';
import { canonical, removeTransactions } from '../import/commit.ts';
import { balancesAt, dayBefore } from '../logic/balances.ts';
import { identify } from '../logic/merchants.ts';
import { amountOf, categoryOf, changed, date, int, str, UserError, type Body, type Routes } from '../input.ts';

/** The last day the statements of an account `a` cover. */
const COVERED = `(SELECT MAX(${COVERS_TO}) FROM imports i WHERE i.account_id = a.id)`;
function accountOf(db: Db, id: number) {
  const a = get<{ type: string; covered: string | null }>(db, `SELECT type, ${COVERED} AS covered FROM accounts a WHERE id = ?`, id);
  if (!a) throw new UserError('That account no longer exists.', 404);
  return a;
}

/** Where ATM withdrawals go, and from which day. */
function cashSetting(db: Db) {
  const account = getSetting(db, 'cash_account'), since = getSetting(db, 'cash_since');
  return account && since ? { account: Number(account), since } : null;
}

const noteOf = (v: unknown) => {
  if (v === undefined) return '';
  if (typeof v !== 'string' || v.length > 500) throw new UserError('A note can have up to 500 characters.');
  return v.trim();
};

/** The columns an entry shares with an imported row; the name gets a merchant the way a statement line does. `old` is the entry before a change. */
function fields(db: Db, b: Body, old?: { account_id: number; date: string; category: string | null; loan: number | null }) {
  const account = int(b.account, 'Account'), on = date(b.date, 'Date'), amount = amountOf(b.amount, 'Amount');
  if (!amount) throw new UserError('Enter an amount.');
  const name = str(b.name, 'Name'), category = categoryOf(db, b.category ?? null), note = noteOf(b.note);
  const { type, covered } = accountOf(db, account);
  // What the statements cover is complete, so an entry there would count twice. One that waits for its statement may keep its day.
  if (covered && on <= covered && !(old?.account_id === account && old.date === on))
    throw new UserError(`The statements of this account go up to ${formatDate(covered)}, and everything until then is in them. Choose a later day.`);
  const who = identify(name, amount, type === 'credit', on);
  // The form sends only the category. The loan chosen with it stays, or comes from the merchant when that has the same category.
  const loan = old?.category === category ? old.loan : get<{ loan_id: number | null }>(db, 'SELECT loan_id FROM merchants WHERE key = ? AND category_id = ?', who.key, category)?.loan_id ?? null;
  return [account, on, name, canonical(name), amount, who.key, who.name, who.category, who.hint, who.instalment?.no ?? null, who.instalment?.of ?? null, category, note, loan];
}
const INSERT = `INSERT INTO transactions (account_id, date, description, canonical, amount, merchant_key, merchant, auto_category, hint, instalment_no, instalment_of, own_category, note, loan_id, entered)
  VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,1)`;

export const cashRoutes: Routes = {
  'GET cash': ({ db }) => {
    const c = cashSetting(db);
    return {
      account: c?.account ?? null, since: c?.since ?? null,
      start: c ? (get<{ balance: number }>(db, 'SELECT balance FROM balances WHERE account_id = ? AND date = ?', c.account, dayBefore(c.since))?.balance ?? null) : null,
      accounts: all<{ id: number; covered: string | null }>(db, `SELECT id, ${COVERED} AS covered FROM accounts a`),
    };
  },

  /** Adds an entry, or changes one with `id`. Only entries typed by the user can be changed. */
  'POST cash/entry': ({ db, b }) => {
    if (b.id === undefined || b.id === null) {
      const values = fields(db, b);
      let id = 0;
      changed(db, () => (id = Number(run(db, INSERT, ...values).lastInsertRowid)));
      return { id };
    }
    const id = int(b.id, 'Entry');
    changed(db, () => {
      const t = get<{ account_id: number; date: string; amount: number; split: number; category: string | null; loan: number | null }>(db, 'SELECT account_id, date, amount, split, category, loan FROM ledger WHERE id = ? AND entered = 1', id);
      if (!t) throw new UserError('Only entries you typed can be changed.', 404);
      const values = fields(db, b, t);
      if (t.split && t.amount !== values[4]) throw new UserError('This entry is split. Change its parts first, or take the split away.');
      run(db, `UPDATE transactions SET account_id = ?, date = ?, description = ?, canonical = ?, amount = ?, merchant_key = ?, merchant = ?, auto_category = ?, hint = ?,
        instalment_no = ?, instalment_of = ?, own_category = ?, note = ?, loan_id = ? WHERE id = ?`, ...values, id);
    });
    return { id };
  },
  'POST cash/delete': ({ db, b }) => {
    const id = int(b.id, 'Entry');
    changed(db, () => {
      if (!removeTransactions(db, 'id = ? AND entered = 1', id)) throw new UserError('Only entries you typed can be deleted.', 404);
    });
  },

  /**
   * `{ off: true }` stops moving withdrawals. Otherwise `account` (a cash account without statements) or `name`
   * (a new one), the day it starts and the cash at the start of that day. `withdrawals: false` only makes the account.
   */
  'POST cash/setup': ({ db, b }) => {
    if (b.off === true) {
      // Withdrawals would count as spending again, next to what was spent from the cash: the same money twice.
      const c = cashSetting(db);
      if (c && get(db, 'SELECT 1 FROM transactions WHERE account_id = ? AND entered = 1 AND date >= ?', c.account, c.since)) {
        throw new UserError(`Your cash account has entries from ${formatDate(c.since)} on. With them, withdrawals must keep moving into cash, or the same money would count twice. To stop, delete the cash account under Accounts.`);
      }
      return void changed(db, () => run(db, "DELETE FROM settings WHERE key IN ('cash_account','cash_since')"));
    }
    const since = date(b.since, 'Start date'), start = amountOf(b.start, 'Cash at the start');
    if (start < 0) throw new UserError('Cash cannot be less than nothing.');
    let id = 0;
    changed(db, () => {
      const account = b.account === undefined || b.account === null
        ? Number(run(db, "INSERT INTO accounts (name, type) VALUES (?, 'cash')", str(b.name, 'Name', 60)).lastInsertRowid)
        : int(b.account, 'Account');
      const { type, covered } = accountOf(db, account);
      if (type !== 'cash' || covered) throw new UserError('Choose a cash account without statements.');
      const old = cashSetting(db);
      if (b.withdrawals !== false) {
        if (old?.account === account) run(db, 'DELETE FROM balances WHERE account_id = ? AND date = ?', account, dayBefore(old.since));
        setSetting(db, 'cash_account', String(account));
        setSetting(db, 'cash_since', since);
      }
      // A known balance holds at the end of its day, so the cash at the start of `since` is the balance of the day before.
      run(db, 'INSERT INTO balances VALUES (?, ?, ?) ON CONFLICT (account_id, date) DO UPDATE SET balance = excluded.balance', account, dayBefore(since), start);
      id = account;
    });
    return { id };
  },

  /** What the user's bank app, wallet or purse says, next to what this app expects. Changes nothing. */
  'GET cash/check': ({ db, q }) => {
    const { expected, difference, covered, typed } = compare(db, int(q.get('account'), 'Account'), date(q.get('date'), 'Date'), amountOf(q.get('amount'), 'Balance'));
    return { expected, difference, typed, canAdd: !covered };
  },
  /** Adds the difference as one entry, so the balance is right again. Without `account` it is the cash account. */
  'POST cash/count': ({ db, b }) => {
    const c = cashSetting(db), account = b.account === undefined ? c?.account : int(b.account, 'Account');
    if (account === undefined) throw new UserError('Set up your cash account first.');
    const on = date(b.date, 'Date');
    const { type, covered, difference } = compare(db, account, on, amountOf(b.amount, 'Balance'));
    // No statement row would ever match such a sum, so it would count next to the payments it stands for.
    if (covered) throw new UserError('This account gets statements, so add the payments that are missing instead of the difference.');
    const cash = type === 'cash';
    // Both ways share one name, so money found later makes up for money missed earlier.
    if (difference) changed(db, () => run(db, INSERT, ...fields(db, { account, date: on, amount: difference, name: cash ? 'Cash count' : 'Balance check', category: cash ? 'cash' : null, note: difference < 0 ? (cash ? 'Spent without a note' : 'Less than expected') : 'More than expected' })));
    return { difference };
  },
};

/** Where money moves in payments. What gold, property or a loan is worth changes by itself, so there a new balance is entered. */
const CHECKED = new Set(['bank', 'savings', 'ewallet', 'cash', 'credit']);
function compare(db: Db, account: number, on: string, have: number) {
  const { type, covered } = accountOf(db, account), c = cashSetting(db);
  if (!CHECKED.has(type)) throw new UserError('Enter a new balance for this account under Net worth.');
  if (type === 'cash' && have < 0) throw new UserError('Cash cannot be less than nothing.');
  if (c?.account === account && on < c.since) throw new UserError(`Count on ${formatDate(c.since)} or later, when your cash account starts.`);
  // A balance typed for that very day would hide the entry.
  if (get(db, 'SELECT 1 FROM balances WHERE account_id = ? AND date = ?', account, on)) throw new UserError('You entered a balance for this day already. Choose another day.');
  const at = balancesAt(db, [on]).get(account)?.[0];
  if (!at || at.carriedBack) throw new UserError(`No balance is known on ${formatDate(on)}. Choose a later day, or enter an earlier balance under Net worth.`);
  return { type, covered, typed: at.typed, expected: at.balance, difference: have - at.balance };
}
