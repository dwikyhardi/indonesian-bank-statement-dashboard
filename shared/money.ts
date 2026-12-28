// Money is always an integer number of sen (1/100 rupiah). No floating point anywhere.
export type Sen = number;

export function assertSen(n: number): Sen {
  if (!Number.isSafeInteger(n)) throw new RangeError('Amount is not a safe whole number of sen');
  return n;
}

export interface ParsedAmount {
  value: Sen;
  /** CR/DB style marker printed next to the number, if any. */
  mark: 'in' | 'out' | null;
}

const OUT = /^(DB|DR|D|DEBIT|DEBET)$/i;
const IN = /^(CR|KR|K|C|KREDIT|CREDIT)$/i;

export function markOf(text: string): 'in' | 'out' | null {
  const t = text.trim().replace(/[.()]/g, '');
  return OUT.test(t) ? 'out' : IN.test(t) ? 'in' : null;
}

/**
 * Strict on purpose: "999.999" read with a decimal dot is rejected instead of guessed,
 * because the same text means a thousand times more in another bank's layout.
 */
export function parseAmount(text: string, decimal: '.' | ','): ParsedAmount | null {
  let t = text.replace(/[\u00a0\u202f]/g, ' ').replace(/\u2212/g, '-').trim();
  let mark: ParsedAmount['mark'] = null;
  const suffix = /(CR|DB|DR|KR|K|D|C)\.?$/i.exec(t);
  if (suffix && /\d/.test(t.slice(0, suffix.index))) {
    mark = markOf(suffix[1]!);
    t = t.slice(0, suffix.index).trim();
  }
  let negative = false;
  if (/^\(.*\)$/.test(t)) {
    negative = true;
    t = t.slice(1, -1).trim();
  }
  const strip = () => {
    const m = /^([+-])\s*/.exec(t);
    if (m) {
      if (m[1] === '-') negative = !negative;
      t = t.slice(m[0].length);
    }
  };
  strip();
  t = t.replace(/^(IDR|RP)\.?\s*/i, '');
  strip();
  if (/-$/.test(t)) {
    negative = !negative;
    t = t.slice(0, -1).trim();
  }
  const group = decimal === '.' ? ',' : '\\.';
  const dec = decimal === '.' ? '\\.' : ',';
  const m = new RegExp(`^(\\d{1,3}(?:${group}\\d{3})+|\\d+)(?:${dec}(\\d{1,2}))?$`).exec(t);
  if (!m) return null;
  const whole = m[1]!.replace(/[.,]/g, '');
  const value = Number(whole + (m[2] ?? '').padEnd(2, '0'));
  if (!Number.isSafeInteger(value)) return null;
  return { value: negative ? -value : value, mark };
}

/** a × b ÷ c on whole numbers, rounded half away from zero. */
export function mulDiv(a: number, b: number, c: number): number {
  const num = BigInt(a) * BigInt(b);
  const den = BigInt(c);
  const neg = num < 0n !== den < 0n;
  const n = num < 0n ? -num : num;
  const d = den < 0n ? -den : den;
  const q = (n * 2n + d) / (d * 2n);
  return assertSen(Number(neg ? -q : q));
}

export function sum(values: Iterable<number>): Sen {
  let t = 0;
  for (const v of values) t += v;
  return assertSen(t);
}

const group = (digits: string) => digits.replace(/\B(?=(\d{3})+(?!\d))/g, '.');

/** "Rp1.234.567,89"; sen are shown only when they are not zero. */
export function formatIDR(sen: Sen, opts: { sign?: boolean; symbol?: boolean; sen?: boolean } = {}): string {
  const abs = Math.abs(assertSen(sen)).toString().padStart(3, '0');
  const cents = abs.slice(-2);
  const body = (opts.symbol === false ? '' : 'Rp') + group(abs.slice(0, -2)) + (cents !== '00' || opts.sen ? `,${cents}` : '');
  return (sen < 0 ? '\u2212' : opts.sign && sen > 0 ? '+' : '') + body;
}

/** Short form for axes and tiles: 12,9 jt. Display only, never fed back into sums. */
export function formatShort(sen: Sen): string {
  const rp = Math.abs(sen) / 100;
  const sign = sen < 0 ? '\u2212' : '';
  const f = (n: number) => n.toLocaleString('id-ID', { maximumFractionDigits: n < 100 ? 1 : 0 });
  if (rp >= 1e9) return `${sign}Rp${f(rp / 1e9)} M`;
  if (rp >= 1e6) return `${sign}Rp${f(rp / 1e6)} jt`;
  if (rp >= 1e3) return `${sign}Rp${f(rp / 1e3)} rb`;
  return `${sign}Rp${f(rp)}`;
}

/** What a person types into a form: Indonesian style, "1.500.000" or "1500000,50". */
export function parseInput(text: string): Sen | null {
  return parseAmount(text, ',')?.value ?? null;
}

/**
 * Puts the dots in an amount while it is typed. `ours`: this edit brought no dot of its own, so the dots in `text` are
 * the ones put there before. A dot the user typed or pasted stays as it is: in "1500.50" it is a decimal point, and
 * moving it would make the amount a hundred times larger. `parseInput` refuses such a text.
 */
export function groupInput(text: string, before: string, ours: boolean): string {
  const m = /^([-\u2212]?)([\d.]*)(,\d*)?$/.exec(text);
  if (!m) return text;
  const placed = ours && /^[-\u2212]?(\d{1,3}(\.\d{3})*)?(,\d*)?$/.test(before);
  return m[2]!.includes('.') && !placed ? text : m[1]! + group(m[2]!.replaceAll('.', '')) + (m[3] ?? '');
}
