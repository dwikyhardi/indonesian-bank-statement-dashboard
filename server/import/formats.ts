// Layouts checked against real statements. Anything else goes through the mapping step.
import { iso, monthEnd, monthNumber, monthStart, parseDate, type ISODate } from '../../shared/dates.ts';
import { parseAmount, type Sen } from '../../shared/money.ts';
import { joinItems, lineText } from './pdf.ts';
import type { Line, Mapping, PdfItem } from './types.ts';

export type AccountType = 'bank' | 'savings' | 'ewallet' | 'cash' | 'credit' | 'loan' | 'investment' | 'asset';

export interface Summary {
  periodStart: ISODate | null;
  periodEnd: ISODate | null;
  opening: Sen | null;
  closing: Sen | null;
  last4: string | null;
}

export interface Format {
  id: string;
  label: string;
  institution: string;
  accountType: AccountType;
  mapping: Mapping;
  /** Heading words and where they start, in points. Only used to line up scans. */
  headings?: [RegExp, number][];
  detect(head: string): boolean;
  summary(doc: { lines: Line[]; grid: string[][] }): Summary;
}

const AMOUNT = /[-(]?\s?(?:Rp\.?\s*|IDR\s*)?\d[\d.,]*\)?(?:\s?(?:CR|DB)\b)?/gi;

/**
 * A printed balance. On a card or loan (`owed`) the number is what you owe, and CR means the bank owes
 * you. On any other account CR is the normal case, and DB or DR means overdrawn.
 */
export function readBalance(text: string, decimal: '.' | ',', owed = false): Sen | null {
  const a = parseAmount(text, decimal);
  return a && (a.mark === (owed ? 'in' : 'out') ? 0 - Math.abs(a.value) : a.value);
}

/** Where a label ends that starts this cell. Words before it make it part of a sentence, not a label. */
export function labelEnd(cell: string, label: RegExp): number | null {
  const m = label.exec(cell);
  return m && !/[\p{L}\p{N}]/u.test(cell.slice(0, m.index)) ? m.index + m[0].length : null;
}

/** Pieces of a line with a wide gap between them. Words of one text are closer together. */
function cellsOf(line: Line): PdfItem[][] {
  const cells: PdfItem[][] = [];
  let end = -Infinity;
  for (const it of line.items) {
    if (it.x - end > 8) cells.push([]);
    cells.at(-1)!.push(it);
    end = it.x + it.w;
  }
  return cells;
}

const isDated = (line: Line) => (['DMY', 'MDY', 'YMD', 'DM'] as const).some((order) => parseDate(lineText(line), order, '2000-12-31'));

/** The amount printed right of a label, or just below it. A dated line is a transaction, never a label. */
export function amountAt(lines: Line[], label: RegExp, decimal: '.' | ',', owed = false): Sen | null {
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (isDated(line)) continue;
    const cells = cellsOf(line);
    for (const [k, cell] of cells.entries()) {
      const end = labelEnd(joinItems(cell), label);
      if (end === null) continue;
      for (const t of joinItems(cells.slice(k).flat()).slice(end).match(AMOUNT) ?? []) {
        const v = readBalance(t, decimal, owed);
        if (v !== null) return v;
      }
      const { x } = cell[0]!;
      for (const below of lines.slice(i + 1, i + 3)) {
        if (below.p !== line.p || below.y - line.y > 22) break;
        const v = readBalance(joinItems(below.items.filter((it) => it.x + it.w > x - 5 && it.x < x + 110)), decimal, owed);
        if (v !== null) return v;
      }
    }
  }
  return null;
}

const find = (lines: Line[], re: RegExp): RegExpExecArray | null => {
  for (const l of lines) {
    const m = re.exec(lineText(l));
    if (m) return m;
  }
  return null;
};
const lastFour = (s?: string) => s?.replace(/\D/g, '').slice(-4) || null;
const neg = (v: Sen | null) => (v === null ? null : v === 0 ? 0 : -v);

function monthPeriod(word?: string, year?: string): { periodStart: ISODate | null; periodEnd: ISODate | null } {
  // Scans read a capital I as "!", "1", "l" or "|": ME! 2026.
  const m = word ? (monthNumber(word) ?? monthNumber(word.replace(/[!1l|]/g, 'I'))) : null;
  const start = m && year ? iso(Number(year), m, 1) : null;
  return { periodStart: start, periodEnd: start && monthEnd(start) };
}

export const FORMATS: Format[] = [
  {
    id: 'blu-csv',
    label: 'blu by BCA Digital, CSV',
    institution: 'blu by BCA Digital',
    accountType: 'bank',
    mapping: {
      kind: 'csv',
      csv: { encoding: 'utf-8', delimiter: ',', headerRow: 4 },
      columns: { date: 0, description: [1], amount: 2, balance: 4 },
      dateOrder: 'DMY',
      decimal: '.',
      unsigned: 'in',
    },
    detect: (t) => /Rekening \/ Account/.test(t) && /Tanggal \/ Date,\s*Keterangan/.test(t) && /Sisa Saldo/.test(t),
    summary({ grid }) {
      const value = (re: RegExp) => grid.find((r) => re.test((r[0] ?? '').replace(/^\uFEFF/, '')))?.[2];
      const amount = (re: RegExp) => parseAmount(value(re) ?? '', '.')?.value ?? null;
      const dates = grid.flatMap((r) => parseDate(r[0] ?? '', 'DMY')?.date ?? []).sort();
      return {
        periodStart: dates.length ? monthStart(dates[0]!) : null,
        periodEnd: dates.length ? monthEnd(dates.at(-1)!) : null,
        opening: amount(/^Saldo Awal/i),
        closing: amount(/^Saldo Akhir/i),
        last4: lastFour(value(/^Rekening/i)),
      };
    },
  },
  {
    id: 'blu-pdf',
    label: 'blu by BCA Digital, PDF',
    institution: 'blu by BCA Digital',
    accountType: 'bank',
    mapping: {
      kind: 'pdf',
      pdf: { edges: [0, 110, 405, 480, 600], merge: true, maxGap: 14 },
      columns: { date: 0, description: [1], amount: 2, balance: 3 },
      dateOrder: 'DMY',
      decimal: ',',
      unsigned: 'in',
    },
    headings: [[/^Date$/, 27], [/^Detail$/, 141], [/^Transaction$/, 231], [/^Amount$/, 441]],
    detect: (t) => /Detail Transaksi\W+Ref/.test(t) && /Transaction Details/.test(t),
    summary({ lines }) {
      // The period sits under its label: "Juni 2026".
      const head = lines.filter((l) => l.p === 1).slice(0, 12);
      const i = head.findIndex((l) => /Periode/.test(lineText(l)));
      const m = i < 0 ? null : /([A-Za-z]{3,9}) (20\d\d)/.exec(head.slice(i + 1, i + 3).map(lineText).join(' '));
      const acct = find(lines, /^\S+ - ([\d ]{10,})$/);
      return {
        ...monthPeriod(m?.[1], m?.[2]),
        opening: amountAt(lines, /Saldo Awal/i, ','),
        closing: amountAt(lines, /Saldo Akhir/i, ','),
        last4: lastFour(acct?.[1]),
      };
    },
  },
  {
    id: 'bca-pdf',
    label: 'BCA account statement, PDF',
    institution: 'BCA',
    accountType: 'bank',
    mapping: {
      kind: 'pdf',
      pdf: { edges: [0, 82, 190, 300, 345, 441, 480, 612], merge: true, maxGap: 14 },
      columns: { date: 0, description: [1, 2], amount: 4, type: 5, balance: 6 },
      dateOrder: 'DM',
      decimal: '.',
      unsigned: 'in',
    },
    headings: [[/^TANGGAL$/, 33], [/^KETERANGAN$/, 164], [/^CBG$/, 308], [/^MUTASI$/, 382], [/^SALDO$/, 502]],
    detect: (t) => /NO\. ?REKENING/.test(t) && /TANGGAL\s+KETERANGAN\s+CBG\s+(MUTASI\s+)?SALDO/.test(t),
    summary({ lines }) {
      const m = find(lines, /PERIODE\s*:?\s*([A-Z!1|]{3,9})\s+(20\d\d)/i);
      return {
        ...monthPeriod(m?.[1], m?.[2]),
        // Scans lose the small colon.
        opening: amountAt(lines, /SALDO AWAL\s*:/, '.') ?? amountAt(lines, /SALDO AWAL/, '.'),
        closing: amountAt(lines, /SALDO AKHIR\s*:?/, '.'),
        last4: lastFour(find(lines, /NO\. ?REKENING\s*:?\s*(\d+)/)?.[1]),
      };
    },
  },
  {
    id: 'bca-card-pdf',
    label: 'BCA credit card, PDF',
    institution: 'BCA',
    accountType: 'credit',
    mapping: {
      kind: 'pdf',
      pdf: { edges: [0, 125, 185, 460, 524, 595], merge: false, maxGap: 0 },
      columns: { date: 0, description: [2], amount: 3, type: 4 },
      dateOrder: 'DM',
      decimal: ',',
      unsigned: 'out',
    },
    detect: (t) => /REKENING KARTU KREDIT/.test(t) && /NOMOR CUSTOMER/.test(t) && /TAGIHAN SEBELUMNYA/.test(t),
    summary({ lines }) {
      return {
        periodStart: null,
        periodEnd: parseDate(find(lines, /TANGGAL REKENING\s*:?\s*(\d{1,2} [A-Z]{3,9} \d{4})/)?.[1] ?? '', 'DMY')?.date ?? null,
        // The box at the foot holds the totals of the whole statement, so it goes first.
        opening: neg(amountAt(lines, /TAGIHAN SEBELUMNYA/, ',', true) ?? amountAt(lines, /SALDO SEBELUMNYA/, ',', true)),
        closing: neg(amountAt(lines, /TAGIHAN BARU/, ',', true)),
        last4: lastFour(find(lines, /\b(\d{4}-\d{2}XX-XXXX-\d{4})\b/)?.[1]),
      };
    },
  },
  {
    id: 'cimb-account-pdf',
    label: 'CIMB Niaga account statement, PDF',
    institution: 'CIMB Niaga',
    accountType: 'bank',
    mapping: {
      kind: 'pdf',
      pdf: { edges: [0, 95, 295, 390, 480, 600], merge: true, maxGap: 14 },
      columns: { date: 0, description: [1], debit: 2, credit: 3, balance: 4 },
      dateOrder: 'DMY',
      decimal: '.',
      unsigned: 'in',
    },
    headings: [[/^Tanggal$/, 36], [/^Deskripsi$/, 174], [/^Debit$/, 329], [/^Kredit$/, 420], [/^Saldo$/, 515]],
    detect: (t) => /Laporan Rekening\/Statement of Account/.test(t) && /Tanggal\s+Deskripsi\s+Debit\s+Kredit\s+Saldo/.test(t),
    summary({ lines }) {
      const m = find(lines, /Periode:\s*(\d{1,2} \w{3,9} \d{4})\s*-\s*(\d{1,2} \w{3,9} \d{4})/);
      return {
        periodStart: parseDate(m?.[1] ?? '', 'DMY')?.date ?? null,
        periodEnd: parseDate(m?.[2] ?? '', 'DMY')?.date ?? null,
        opening: amountAt(lines, /Saldo Awal/, '.'),
        closing: amountAt(lines, /Saldo Akhir/, '.'),
        last4: lastFour(find(lines, /No\. Rekening\s*:?\s*(\d+)/)?.[1]),
      };
    },
  },
  {
    id: 'cimb-card-pdf',
    label: 'CIMB Niaga credit card, PDF',
    institution: 'CIMB Niaga',
    accountType: 'credit',
    mapping: {
      kind: 'pdf',
      pdf: { edges: [0, 95, 162, 500, 562, 600], merge: false, maxGap: 0 },
      columns: { date: 0, description: [2], amount: 3, type: 4 },
      dateOrder: 'DM',
      decimal: '.',
      unsigned: 'out',
    },
    headings: [[/^Tgl\.?$/, 39], [/^Keterangan$/, 216], [/^Jumlah$/, 508]],
    detect: (t) => /cimb/i.test(t) && /Tgl\. ?Transaksi/.test(t) && /Tgl\. ?Statement/.test(t),
    summary({ lines }) {
      const end = parseDate(find(lines, /Tgl\. ?Statement\s+(\d\d\/\d\d\/\d\d)/)?.[1] ?? '', 'DMY')?.date ?? null;
      return {
        periodStart: null,
        periodEnd: end,
        opening: neg(amountAt(lines, /LAST BALANCE/, '.', true)),
        closing: neg(amountAt(lines, /ENDING BALANCE/, '.', true)),
        last4: lastFour(find(lines, /\b(\d{4} \d{2}XX XXXX \d{4})\b/)?.[1]),
      };
    },
  },
  {
    id: 'bri-card-pdf',
    label: 'BRI credit card, PDF',
    institution: 'BRI',
    accountType: 'credit',
    mapping: {
      kind: 'pdf',
      pdf: { edges: [0, 110, 165, 305, 335, 370, 410, 480], merge: false, maxGap: 0 },
      columns: { date: 0, description: [2], amount: 6 },
      dateOrder: 'DMY',
      decimal: ',',
      unsigned: 'out',
    },
    detect: (t) => /\bBRI\b/.test(t) && /Kartu Kredit/i.test(t) && /Tagihan Bulan Lalu/i.test(t),
    summary({ lines }) {
      const dates = find(lines, /\d{4}-\d{2}XX\d{4}\s+(\d\d-\d\d-\d{4})/);
      return {
        periodStart: null,
        periodEnd: parseDate(dates?.[1] ?? '', 'DMY')?.date ?? null,
        opening: neg(amountAt(lines, /Tagihan Bulan Lalu/i, ',', true)),
        closing: neg(amountAt(lines, /Tagihan Bulan ini/i, ',', true)),
        last4: lastFour(find(lines, /(\d{4}-\d{2}XX\d{4})/)?.[1]),
      };
    },
  },
  {
    id: 'jenius-card-pdf',
    label: 'Jenius credit card, PDF',
    institution: 'Jenius',
    accountType: 'credit',
    mapping: {
      kind: 'pdf',
      pdf: { edges: [0, 142, 245, 500, 595], merge: true, maxGap: 8, lead: 8 },
      columns: { date: 0, description: [2], amount: 3 },
      dateOrder: 'DMY',
      decimal: '.',
      unsigned: 'out',
    },
    detect: (t) => /jenius/i.test(t) && /BILLING STATEMENT/.test(t) && /TANGGAL TRANSAKSI\s+TANGGAL PEMBUKUAN\s+DESKRIPSI\s+JUMLAH/.test(t),
    summary({ lines }) {
      // The card number, the total and the print date share one line, below their labels.
      const m = find(lines, /^(\d{4} \d{2}\*\* \*{4} \d{4})\b.*?(\d{1,2} [A-Za-z]{3,9} \d{4})$/);
      return {
        periodStart: null,
        periodEnd: parseDate(m?.[2] ?? '', 'DMY')?.date ?? null,
        opening: neg(amountAt(lines, /Tagihan Sebelumnya/, '.', true)),
        closing: neg(amountAt(lines, /Total Tagihan/, '.', true)),
        last4: lastFour(m?.[1]),
      };
    },
  },
];
