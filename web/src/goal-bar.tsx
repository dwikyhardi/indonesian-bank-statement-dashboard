// How far a goal is, for its page and for the Overview. Styled in overview.css, which is always loaded.
import type { Goal } from '../../shared/api.ts';
import { Bar } from './controls.tsx';
import { formatIDR } from './money.ts';
import { shareOf } from './sankey.tsx';

const WORD: Record<Goal['status'], [text: string, look: string]> = { reached: ['Reached', 'good'], ontrack: ['On track', 'good'], behind: ['Behind', 'todo'], late: ['Date has passed', 'todo'], open: ['', ''], unknown: ['Balance unknown', 'todo'] };

export const GoalBar = ({ g }: { g: Goal }) => (
  <>
    <Bar value={g.saved / g.target} color={g.status === 'behind' || g.status === 'late' ? 'var(--c-yellow)' : 'var(--in)'} label={`${shareOf(g.saved, g.target)} of ${formatIDR(g.target)}`} />
    <span className="goal-line"><small>{formatIDR(g.saved)} of {formatIDR(g.target)}</small>{WORD[g.status][0] && <span className={`tag ${WORD[g.status][1]}`}>{WORD[g.status][0]}</span>}</span>
  </>
);
