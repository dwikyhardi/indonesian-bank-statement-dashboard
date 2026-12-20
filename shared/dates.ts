// Dates are plain YYYY-MM-DD strings. They never pass through a local-time Date.
export type ISODate = string;
export type DateOrder = 'DMY' | 'MDY' | 'YMD' | 'DM';

const MONTHS: Record<string, number> = {};
[
  ['jan', 'january', 'januari'], ['feb', 'february', 'februari', 'peb', 'pebruari'], ['mar', 'march', 'maret', 'mrt'],
  ['apr', 'april'], ['may', 'mei'], ['jun', 'june', 'juni'], ['jul', 'july', 'juli'],
  ['aug', 'august', 'agu', 'agt', 'ags', 'agust', 'agustus'], ['sep', 'sept', 'september'],
  ['oct', 'october', 'okt', 'oktober'], ['nov', 'november', 'nop', 'nopember'], ['dec', 'december', 'des', 'desember'],
].forEach((names, i) => names.forEach((n) => (MONTHS[n] = i + 1)));

export const monthNumber = (word: string): number | null => MONTHS[word.toLowerCase().replace(/\.$/, '')] ?? null;

const pad = (n: number) => String(n).padStart(2, '0');
const leap = (y: number) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
export const daysInMonth = (y: number, m: number) => (m === 2 ? (leap(y) ? 29 : 28) : [4, 6, 9, 11].includes(m) ? 30 : 31);

export function iso(y: number, m: number, d: number): ISODate | null {
  if (y < 1990 || y > 2099 || m < 1 || m > 12 || d < 1 || d > daysInMonth(y, m)) return null;
  return `${y}-${pad(m)}-${pad(d)}`;
}

export const isISO = (s: unknown): s is ISODate => {
  const m = typeof s === 'string' ? /^(\d{4})-(\d\d)-(\d\d)$/.exec(s) : null;
  return !!m && iso(+m[1]!, +m[2]!, +m[3]!) !== null;
};

export interface DateMatch {
  date: ISODate;
  rest: string;
}

/**
 * Reads a date at the start of a cell. For day/month dates without a year, `end` (the
 * statement's last day) decides it: a later month belongs to the year before.
 */
export function parseDate(text: string, order: DateOrder, end?: ISODate): DateMatch | null {
  const t = text.trim();
  const sep = '[\\s/.\\-]';
  const num = '(\\d{1,2})';
  const mon = '(\\d{1,2}|[A-Za-z]{3,9}\\.?)';
  const year = '(\\d{4}|\\d{2})';
  const shape = {
    DMY: `^${num}${sep}+${mon}${sep}+${year}`,
    MDY: `^${mon}${sep}+${num}(?:,)?${sep}+${year}`,
    YMD: `^(\\d{4})${sep}?(\\d{2}|[A-Za-z]{3,9})${sep}?(\\d{2})`,
    DM: `^${num}${sep}+${mon}`,
  }[order];
  const m = new RegExp(`${shape}(?![\\d/])`).exec(t);
  if (!m) return null;
  const month = (s: string) => (/^\d/.test(s) ? Number(s) : monthNumber(s));
  const fullYear = (s: string) => (s.length === 2 ? 2000 + Number(s) : Number(s));
  let y: number, mo: number | null, d: number;
  if (order === 'DMY') [d, mo, y] = [Number(m[1]), month(m[2]!), fullYear(m[3]!)];
  else if (order === 'MDY') [mo, d, y] = [month(m[1]!), Number(m[2]), fullYear(m[3]!)];
  else if (order === 'YMD') [y, mo, d] = [Number(m[1]), month(m[2]!), Number(m[3])];
  else {
    if (!end) return null;
    [d, mo] = [Number(m[1]), month(m[2]!)];
    y = Number(end.slice(0, 4));
    if (mo !== null && mo > Number(end.slice(5, 7))) y -= 1;
  }
  const date = mo === null ? null : iso(y, mo, d);
  return date ? { date, rest: t.slice(m[0].length).trim() } : null;
}

export const toDays = (d: ISODate): number => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)) / 86400000;
export const fromDays = (n: number): ISODate => new Date(n * 86400000).toISOString().slice(0, 10);
export const addDays = (d: ISODate, n: number): ISODate => fromDays(toDays(d) + n);
export const diffDays = (a: ISODate, b: ISODate): number => toDays(a) - toDays(b);

/** Same day `n` months later, clamped to the month's last day. `day` keeps a 31st from drifting. */
export function addMonths(d: ISODate, n: number, day = Number(d.slice(8, 10))): ISODate {
  const total = Number(d.slice(0, 4)) * 12 + Number(d.slice(5, 7)) - 1 + n;
  const y = Math.floor(total / 12);
  const m = (total % 12) + 1;
  return `${y}-${pad(m)}-${pad(Math.min(day, daysInMonth(y, m)))}`;
}
export const monthStart = (d: ISODate): ISODate => `${d.slice(0, 7)}-01`;
export const monthEnd = (d: ISODate): ISODate => `${d.slice(0, 7)}-${pad(daysInMonth(+d.slice(0, 4), +d.slice(5, 7)))}`;

export const todayJakarta = (now = new Date()): ISODate =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);

const SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const formatDate = (d: ISODate) => `${Number(d.slice(8, 10))} ${SHORT[+d.slice(5, 7) - 1]} ${d.slice(0, 4)}`;
export const formatMonth = (d: string) => `${SHORT[+d.slice(5, 7) - 1]} ${d.slice(0, 4)}`;
