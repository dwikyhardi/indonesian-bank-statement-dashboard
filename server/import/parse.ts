import { parseDate } from '../../shared/dates.ts';
import { decode, detectDelimiter, detectEncoding, parseCsv, toRows } from './csv.ts';
import { amountAt, FORMATS, labelEnd, readBalance, type Format, type Summary } from './formats.ts';
import { alignColumns } from './ocr.ts';
import { lineText, readPdf, toLines, toRecords } from './pdf.ts';
import { markOddDates, readRows, reconcile } from './statement.ts';
import { ImportError, type Line, type Mapping, type PdfText, type SkippedLine, type Statement, type StatementRow } from './types.ts';

export const MAX_FILE_BYTES = 20 * 1024 * 1024;

/** A file that has been read once and is ready to be mapped as often as needed. */
export interface SourceFile {
  kind: 'csv' | 'pdf';
  bytes?: Uint8Array;
  text?: PdfText;
  lines: Line[];
  format: Format | null;
}

export async function openFile(bytes: Uint8Array, password?: string): Promise<SourceFile> {
  if (!bytes.length) throw new ImportError('empty', 'This file is empty.');
  if (bytes.length > MAX_FILE_BYTES) throw new ImportError('too-large', 'This file is larger than 20 MB.');
  const isPdf = new TextDecoder('latin1').decode(bytes.subarray(0, 1024)).includes('%PDF-');
  if (isPdf) {
    const text = await readPdf(bytes, password, (part) => {
      // Both balances known and nothing missing between them: the pictures hold no transaction.
      const file = pdfFile(part);
      return !!file.format && parseStatement(file, file.format.mapping, file.format).reconciliation.difference === 0;
    });
    return pdfFile(text);
  }
  const encoding = detectEncoding(bytes);
  // Zip containers (xlsx) and other binary files hold NUL bytes; UTF-16 text is the exception.
  if (encoding.startsWith('utf-8') || encoding === 'windows-1252')
    if (bytes.subarray(0, 8192).includes(0)) throw new ImportError('not-text', 'Only CSV and text-based PDF files can be imported.');
  const head = decode(bytes, encoding).slice(0, 20_000);
  return { kind: 'csv', bytes, lines: [], format: FORMATS.find((f) => f.mapping.kind === 'csv' && f.detect(head)) ?? null };
}

function pdfFile(text: PdfText): SourceFile {
  let lines = toLines(text);
  const all = lines.map(lineText).join('\n');
  const format = FORMATS.find((f) => f.mapping.kind === 'pdf' && f.detect(all)) ?? null;
  if (text.scanned && format?.headings) {
    alignColumns(text.items, text.scanned, format.headings);
    lines = toLines(text);
  }
  return { kind: 'pdf', text, lines, format };
}

export function csvGrid(file: SourceFile, csv: NonNullable<Mapping['csv']>): string[][] {
  return parseCsv(decode(file.bytes!, csv.encoding), csv.delimiter);
}

export const guessCsv = (bytes: Uint8Array) => {
  const encoding = detectEncoding(bytes);
  return { encoding, delimiter: detectDelimiter(decode(bytes, encoding)) };
};

export interface Overrides {
  opening?: number | null;
  closing?: number | null;
  periodEnd?: string | null;
  /** A card or loan: the statement prints what is owed as a positive number. */
  liability?: boolean;
  /** Rows of a scan after the user compared them with the paper. They replace what was read. */
  rows?: StatementRow[];
}

const OPENING = /saldo awal|opening balance|beginning balance|previous balance|last balance|saldo sebelumnya|tagihan (sebelumnya|bulan lalu)/i;
const CLOSING = /saldo akhir|closing balance|ending balance|new balance|tagihan (baru|bulan ini)|total tagihan/i;

/**
 * Opening and closing balance by their usual names, for layouts that are not built in. The text of a
 * transaction can hold the same words, so `lines` and the rows used here belong to none.
 */
function genericSummary(lines: Line[], grid: string[][], mapping: Mapping, liability: boolean): Summary {
  const at = (label: RegExp) => {
    if (mapping.kind === 'pdf') return amountAt(lines, label, mapping.decimal, liability);
    for (const r of grid) {
      if (parseDate(r[mapping.columns.date] ?? '', mapping.dateOrder, '2000-12-31')) continue;
      const i = r.findIndex((c) => c.length < 60 && labelEnd(c, label) !== null);
      if (i < 0) continue;
      for (const c of r.slice(i + 1)) {
        const v = readBalance(c, mapping.decimal, liability);
        if (v !== null) return v;
      }
    }
    return null;
  };
  const owed = (v: number | null) => (v && liability ? -v : v);
  return { periodStart: null, periodEnd: null, opening: owed(at(OPENING)), closing: owed(at(CLOSING)), last4: null };
}

export function parseStatement(file: SourceFile, mapping: Mapping, format: Format | null, over: Overrides = {}): Statement & { last4: string | null } {
  const grid = mapping.kind === 'csv' ? csvGrid(file, mapping.csv!) : [];
  const known = format?.summary({ lines: file.lines, grid });
  const end = over.periodEnd ?? known?.periodEnd ?? undefined;
  const c = mapping.columns;
  let table;
  let loose: Line[] = [];
  const skipped: SkippedLine[] = [];
  if (mapping.kind === 'csv') {
    table = toRows(grid).slice(mapping.csv!.headerRow + 1);
  } else {
    const amounts = [c.amount, c.debit, c.credit].filter((x) => x !== undefined);
    const numeric = [...amounts, c.type, c.balance].filter((x) => x !== undefined);
    const anyEnd = end ?? '2000-12-31';
    const cut = toRecords(file.lines, mapping.pdf!, { date: c.date, amounts, numeric }, (cell) => parseDate(cell, mapping.dateOrder, anyEnd) !== null);
    table = cut.rows;
    loose = cut.loose;
    // On a scan, a line with an amount but no readable date may well be a transaction.
    for (const l of loose) skipped.push({ src: `page ${l.p}`, text: lineText(l), notable: !!file.text!.scanned?.includes(l.p) && /\d[.,]\d{3}/.test(lineText(l)) });
  }
  const found = known ?? genericSummary(loose, grid, mapping, !!over.liability);
  const read = readRows(table, mapping, end);
  if (file.text?.scanned) {
    if (over.rows) {
      const same = (r: StatementRow) => [r.date, r.description, r.amount, r.balance].join('|');
      const doubtful = new Set(read.rows.filter((r) => r.unsure).map(same));
      read.rows = over.rows.map((r) => ({ ...r, ...(doubtful.has(same(r)) ? { unsure: true } : {}) }));
    }
    markOddDates(read.rows, found.periodStart, end ?? null);
  }
  const typed = (v?: number | null) => (v && over.liability ? -v : v);
  const opening = typed(over.opening) ?? found.opening ?? read.opening;
  const closing = typed(over.closing) ?? found.closing;
  const dates = read.rows.map((r) => r.date).sort();
  return {
    periodStart: found.periodStart ?? dates[0] ?? null,
    periodEnd: end ?? (dates.length ? dates.at(-1)! : null),
    rows: read.rows,
    skipped: [...read.skipped, ...skipped],
    reconciliation: reconcile(read.rows, opening, closing),
    last4: found.last4,
  };
}
