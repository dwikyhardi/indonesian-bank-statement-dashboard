// Saves a choice about one transaction right from its row, and says what it covers with a way back.
import type { LedgerRow } from '../../shared/api.ts';
import { useApp } from './app.tsx';

type Choice = { to: 'own' | 'alike' | 'counted' } | { to: 'category'; category: string | null; scope: 'once' | 'merchant' };

export function useChoose() {
  const { state, send, toast } = useApp();
  const debt = (id: string | null) => state.categories.some((c) => c.id === id && c.kind === 'debt');
  const loans = state.accounts.filter((a) => a.type === 'loan');
  return async function choose(row: LedgerRow, c: Choice): Promise<void> {
    // As in the side panel: a payment keeps its loan, and a new one belongs to the only loan there is.
    const loan = c.to !== 'category' || !debt(c.category) ? undefined : row.loan ?? (row.amount < 0 && !debt(row.category) && loans.length === 1 ? loans[0]!.id : undefined);
    try {
      const done = await send<{ undo: string; alike: number; also: number }>('choose', { id: row.id, loan, ...c });
      const back = () => send('choose/undo', { undo: done.undo });
      const undo = { name: 'Undo', run: () => void back().catch(() => { /* already shown */ }) };
      if (c.to === 'category') {
        const once = c.scope === 'once';
        const name = state.categories.find((x) => x.id === c.category)?.name;
        toast(name ? `${name}: ${once ? 'only this one' : `every ${row.merchant} transaction`}` : 'Your choice was removed', false, [
          { name: once ? `Every ${row.merchant}` : 'Only this one', run: () => void back().then(() => choose(row, { ...c, scope: once ? 'merchant' : 'once' }), () => { /* already shown */ }) }, undo]);
      } else if (c.to === 'counted') toast(`Counts as income or spending again${done.also ? `, with ${done.also} that matched it` : ''}`, false, [undo]);
      else toast(c.to === 'alike' ? `The others from ${row.merchant} are own transfers too` : done.also ? `Own transfer, with ${done.also} that ${done.also === 1 ? 'matches' : 'match'} it` : 'Own transfer: not income or spending', false, [
        ...(done.alike ? [{ name: `${done.alike} more from ${row.merchant}`, run: () => void choose(row, { to: 'alike' }) }] : []), undo]);
    } catch { /* already shown */ }
  };
}
