// Savings goals.
import { get, run } from '../db.ts';
import { amountOf, date, int, str, UserError, type Routes } from '../input.ts';
import { goals } from '../logic/goals.ts';

export const goalRoutes: Routes = {
  'GET goals': ({ db }) => goals(db),
  /** An account has one goal, so saving another one for it replaces the first. */
  'POST goals': ({ db, b }) => {
    const account = int(b.account, 'Account'), name = str(b.name, 'Name', 60), target = amountOf(b.target, 'Target');
    const due = b.due === null || b.due === '' ? null : date(b.due, 'Date');
    if (target <= 0) throw new UserError('The target must be more than zero.');
    const type = get<{ type: string }>(db, 'SELECT type FROM accounts WHERE id = ?', account)?.type;
    if (!type) throw new UserError('That account does not exist.');
    if (type === 'credit' || type === 'loan') throw new UserError('Save in an account you own, not on a card or loan.');
    run(db, 'INSERT INTO goals (account_id, name, target, due) VALUES (?, ?, ?, ?) ON CONFLICT (account_id) DO UPDATE SET name = excluded.name, target = excluded.target, due = excluded.due', account, name, target, due);
  },
  'POST goals/delete': ({ db, b }) => void run(db, 'DELETE FROM goals WHERE account_id = ?', int(b.account, 'Account')),
};
