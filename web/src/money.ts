// Every amount a page shows goes through here, so hiding amounts hides all of them, also in charts and labels.
import * as full from '../../shared/money.ts';
import { prefs } from './prefs.ts';

/** Without the symbol it is text for a box to type in, which stays readable. */
export const formatIDR: typeof full.formatIDR = (sen, opts = {}) =>
  prefs().hidden && opts.symbol !== false ? `${sen < 0 ? '\u2212' : opts.sign && sen > 0 ? '+' : ''}Rp\u2022\u2022\u2022\u2022` : full.formatIDR(sen, opts);
export const formatShort: typeof full.formatShort = (sen) => (prefs().hidden ? 'Rp\u2022\u2022' : full.formatShort(sen));
/** Text of a statement as it was printed, without its figures while amounts are hidden. */
export const asPrinted = (text: string | undefined) => (prefs().hidden ? text?.replace(/\d/g, '\u2022') : text);
