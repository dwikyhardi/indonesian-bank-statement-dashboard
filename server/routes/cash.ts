// Cash and other entries typed by hand.
import { formatDate } from '../../shared/dates.ts';
import { all, get, getSetting, run, setSetting, type Db } from '../db.ts';
import { canonical, removeTransactions } from '../import/commit.ts';
import { balancesAt, dayBefore } from '../logic/balances.ts';
import { identify } from '../logic/merchants.ts';
import { amountOf, categoryOf, changed, date, int, str, UserError, type Body, type Routes } from '../input.ts';

/** A statement row would be matched with a typed entry as a duplicate, and its balance check would break. */
const NO_STATEMENTS = 'NOT EXISTS (SELECT 1 FROM imports i WHERE i.account_id = a.id)';
function takesEntries(db: Db, id: number) {
  const a = get<{ type: string }>(db, `SELECT type FROM accounts a WHERE id = ? AND ${NO_STATEMENTS}`, id);
  if (!a) throw new UserError('Entries can only go into an account without statements, such as cash.');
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

/** The columns an entry shares with an imported row; the name gets a merchant the way a statement line does. */
function fields(db: Db, b: Body) {
  const account = int(b.account, 'Account'), on = date(b.date, 'Date'), amount = amountOf(b.amount, 'Amount');
  if (!amount) throw new UserError('Enter an amount.');
  const name = str(b.name, 'Name'), category = categoryOf(db, b.category ?? null), note = noteOf(b.note);
  const who = identify(name, amount, takesEntries(db, account).type === 'credit', on);
  return [account, on, name, canonical(name), amount, who.key, who.name, who.category, who.hint, who.instalment?.no ?? null, who.instalment?.of ?? null, category, note];
}
const INSERT = `INSERT INTO transactions (account_id, date, description, canonical, amount, merchant_key, merchant, auto_category, hint, instalment_no, instalment_of, own_category, note, entered)
  VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,1)`;

export const cashRoutes: Routes = {
  'GET cash': ({ db }) => {
    const c = cashSetting(db);
    return {
      account: c?.account ?? null, since: c?.since ?? null,
      start: c ? (get<{ balance: number }>(db, 'SELECT balance FROM balances WHERE account_id = ? AND date = ?', c.account, dayBefore(c.since))?.balance ?? null) : null,
      accounts: all<{ id: number }>(db, `SELECT id FROM accounts a WHERE ${NO_STATEMENTS}`).map((a) => a.id),
    };
  },

  /** Adds an entry, or changes one with `id`. Only entries typed by the user can be changed. */
  'POST cash/entry': ({ db, b }) => {
    const values = fields(db, b);
    if (b.id === undefined || b.id === null) {
      let id = 0;
      changed(db, () => (id = Number(run(db, INSERT, ...values).lastInsertRowid)));
      return { id };
    }
    const id = int(b.id, 'Entry');
    changed(db, () => {
      const t = get<{ amount: number; split: number }>(db, 'SELECT amount, EXISTS (SELECT 1 FROM parts p WHERE p.transaction_id = t.id) AS split FROM transactions t WHERE id = ? AND entered = 1', id);
      if (!t) throw new UserError('Only entries you typed can be changed.', 404);
      if (t.split && t.amount !== values[4]) throw new UserError('This entry is split. Change its parts first, or take the split away.');
      run(db, `UPDATE transactions SET account_id = ?, date = ?, description = ?, canonical = ?, amount = ?, merchant_key = ?, merchant = ?, auto_category = ?, hint = ?,
        instalment_no = ?, instalment_of = ?, own_category = ?, note = ? WHERE id = ?`, ...values, id);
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
      if (takesEntries(db, account).type !== 'cash') throw new UserError('Choose a cash account.');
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

  /** The user counted their cash. The difference with what the app expects becomes an entry, so the cash stays right. */
  'POST cash/count': ({ db, b }) => {
    const c = cashSetting(db);
    if (!c) throw new UserError('Set up your cash account first.');
    const on = date(b.date, 'Date'), have = amountOf(b.amount, 'Cash you have');
    if (have < 0) throw new UserError('Cash cannot be less than nothing.');
    if (on < c.since) throw new UserError(`Count on ${formatDate(c.since)} or later, when your cash account starts.`);
    // A balance typed for that very day would hide the entry.
    if (get(db, 'SELECT 1 FROM balances WHERE account_id = ? AND date = ?', c.account, on)) throw new UserError('You entered a balance for this day already. Count on another day.');
    const at = balancesAt(db, [on]).get(c.account)?.[0];
    if (!at || at.carriedBack) throw new UserError('Enter the cash you had at the start first.');
    const difference = have - at.balance;
    // Both ways share one name, so cash found later makes up for cash missed earlier.
    if (difference) changed(db, () => run(db, INSERT, ...fields(db, { account: c.account, date: on, amount: difference, name: 'Cash count', category: 'cash', note: difference < 0 ? 'Spent without a note' : 'More than expected' })));
    return { difference };
  },
};
