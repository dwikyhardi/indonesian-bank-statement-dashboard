// Categories the user adds, renames, hides or removes.
import { randomBytes } from 'node:crypto';
import type { CategoryKind } from '../../shared/categories.ts';
import { all, categories, categoryMap, get, run, type Db } from '../db.ts';
import { changed, oneOf, UserError, type Body, type Routes } from '../input.ts';

const KINDS = ['income', 'expense', 'debt', 'savings', 'fees'] as const satisfies readonly CategoryKind[];

/** Categories something points to. The rules only ever give built-in ones, so `auto_category` is left out. */
const used = (db: Db) => new Set(all<{ id: string }>(db, `SELECT own_category id FROM transactions WHERE own_category IS NOT NULL
  UNION SELECT category_id FROM merchants WHERE category_id IS NOT NULL UNION SELECT category_id FROM parts UNION SELECT category_id FROM budgets`).map((r) => r.id));

const counts = (db: Db, sql: string) => new Map(all<{ id: string; n: number }>(db, sql).map((r) => [r.id, r.n]));

function existing(db: Db, v: unknown) {
  const c = typeof v === 'string' ? categoryMap(db).get(v) : undefined;
  if (!c) throw new UserError('That category does not exist.');
  return c;
}

function nameOf(db: Db, b: Body, id?: string) {
  const name = typeof b.name === 'string' ? b.name.trim() : '';
  if (!name || name.length > 40) throw new UserError('A name needs 1 to 40 characters.');
  if (categories(db).some((c) => c.id !== id && c.name.toLocaleLowerCase() === name.toLocaleLowerCase())) throw new UserError(`There is already a category called “${name}”.`);
  return name;
}

export const categoryRoutes: Routes = {
  'GET categories': ({ db }) => {
    const tx = counts(db, 'SELECT category id, COUNT(DISTINCT id) n FROM entries WHERE category IS NOT NULL GROUP BY category');
    const merchants = counts(db, 'SELECT category_id id, COUNT(*) n FROM merchants WHERE category_id IS NOT NULL GROUP BY category_id');
    const budgets = counts(db, 'SELECT category_id id, COUNT(*) n FROM budgets GROUP BY category_id');
    const inUse = used(db);
    return categories(db).map((c) => ({ ...c, transactions: tx.get(c.id) ?? 0, merchants: merchants.get(c.id) ?? 0, budgets: budgets.get(c.id) ?? 0, used: inUse.has(c.id) }));
  },

  'POST categories': ({ db, b }) => {
    if (b.id === undefined || b.id === null) {
      const kind = oneOf(b.kind ?? 'expense', KINDS, 'Kind'), name = nameOf(db, b);
      // Ids appear in addresses and in flow keys such as `a:1>c:<id>`, so they stay to letters, digits and _.
      let id: string;
      do id = `own_${randomBytes(4).toString('hex')}`;
      while (get(db, 'SELECT 1 FROM categories WHERE id = ?', id));
      run(db, 'INSERT INTO categories (id, name, kind, position, own) VALUES (?, ?, ?, (SELECT COALESCE(MAX(position), -1) + 1 FROM categories), 1)', id, name, kind);
      return { id };
    }
    const c = existing(db, b.id), name = nameOf(db, b, c.id);
    const kind = b.kind === undefined ? c.kind : oneOf(b.kind, KINDS, 'Kind');
    // The kind decides how a category is totalled, so it is fixed once anything uses it.
    if (kind !== c.kind && !c.own) throw new UserError('The kind of a built-in category cannot change.');
    if (kind !== c.kind && used(db).has(c.id)) throw new UserError('This category is in use, so its kind cannot change. Add a new category instead.');
    run(db, 'UPDATE categories SET name = ?, kind = ? WHERE id = ?', name, kind, c.id);
    return { id: c.id };
  },

  'POST categories/hide': ({ db, b }) => {
    const c = existing(db, b.id);
    if (typeof b.hidden !== 'boolean') throw new UserError('Hidden is not valid.');
    run(db, 'UPDATE categories SET hidden = ? WHERE id = ?', b.hidden ? 1 : 0, c.id);
    return {};
  },

  'POST categories/delete': ({ db, b }) => {
    const c = existing(db, b.id);
    if (!c.own) throw new UserError('A built-in category cannot be removed. You can hide it instead.');
    const to = b.to === undefined || b.to === null || b.to === '' ? null : existing(db, b.to);
    if (to && (to.id === c.id || to.kind !== c.kind)) throw new UserError('Choose another category of the same kind.');
    if (!to && used(db).has(c.id)) throw new UserError('This category is in use. Choose where its transactions should go.');
    changed(db, () => {
      if (to) {
        run(db, 'UPDATE transactions SET own_category = ? WHERE own_category = ?', to.id, c.id);
        run(db, 'UPDATE merchants SET category_id = ? WHERE category_id = ?', to.id, c.id);
        run(db, 'UPDATE parts SET category_id = ? WHERE category_id = ?', to.id, c.id);
        // A budget that `to` already has stays; this one goes.
        run(db, 'UPDATE OR IGNORE budgets SET category_id = ? WHERE category_id = ?', to.id, c.id);
        run(db, 'DELETE FROM budgets WHERE category_id = ?', c.id);
      }
      run(db, 'DELETE FROM categories WHERE id = ?', c.id);
    });
    return {};
  },
};
