import type { DateOrder, ISODate } from '../../shared/dates.ts';
import type { Sen } from '../../shared/money.ts';

export interface PdfItem {
  p: number; x: number; y: number; w: number; s: string;
  /** Read from a picture with low confidence. Never set for normal PDF text. */
  unsure?: boolean;
}
export interface PdfText {
  pages: { width: number; height: number }[];
  items: PdfItem[];
  /** Pages read with OCR. */
  scanned?: number[];
  /** Pages without text that were not read. */
  unread?: number[];
}

/** One printed line: text pieces at the same height, left to right. */
export interface Line { p: number; y: number; items: PdfItem[] }

/** A table row, whatever the file was. `src` says where it came from, e.g. "page 2" or "line 14". */
export interface Row { cells: string[]; src: string; unsure?: boolean }

export interface Mapping {
  kind: 'csv' | 'pdf';
  csv?: { encoding: Encoding; delimiter: string; headerRow: number };
  pdf?: {
    /** Column borders in points from the left, ascending, including both outer edges. */
    edges: number[];
    /** Lines without a date continue the transaction above them. */
    merge: boolean;
    /** Largest vertical gap in points a continuation line may have. */
    maxGap: number;
    /** For text centred on its row: how far above the dated line its first line may be. */
    lead?: number;
  };
  columns: {
    date: number;
    description: number[];
    amount?: number;
    debit?: number;
    credit?: number;
    /** A separate DB/CR column. */
    type?: number;
    balance?: number;
  };
  dateOrder: DateOrder;
  decimal: '.' | ',';
  /** What an amount without any sign or CR/DB mark means. */
  unsigned: 'in' | 'out';
}

export type Encoding = 'utf-8' | 'windows-1252' | 'utf-16le' | 'utf-16be';

export interface StatementRow {
  date: ISODate;
  time: string | null;
  description: string;
  /** Account perspective: money in is positive, money out is negative. */
  amount: Sen;
  balance: Sen | null;
  src: string;
  /** From a scan, and worth a second look: hard to read, or its date is out of order. */
  unsure?: boolean;
}

export interface SkippedLine {
  src: string;
  text: string;
  /** True when the line holds a date or an amount, so a person should glance at it. */
  notable: boolean;
  /** What could be read of it, so a row from a scan can be completed by hand. */
  draft?: { date: ISODate; description: string };
}

export interface Reconciliation {
  status: 'ok' | 'mismatch' | 'unknown';
  opening: Sen | null;
  closing: Sen | null;
  movement: Sen;
  /** closing − (opening + movement) */
  difference: Sen | null;
  /** Rows whose printed running balance does not follow from the row before. */
  brokenAt: string[];
  checkedBalances: number;
}

export interface Statement {
  periodStart: ISODate | null;
  periodEnd: ISODate | null;
  rows: StatementRow[];
  skipped: SkippedLine[];
  reconciliation: Reconciliation;
}

export class ImportError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'ImportError';
    this.code = code;
  }
}

/** An entry the user typed that a statement has an answer for. Shown before saving. */
export interface TypedEntry {
  id: number; date: ISODate; description: string; amount: Sen; split: boolean;
  /** Index of the statement row that is clearly the same payment; null when the user has to say. */
  row: number | null;
  /** False when the statement is complete without it, so keeping it would count money that never moved. */
  canWait: boolean;
}
/** The row that takes the place of a typed entry, or what happens to the entry without one. */
export type TypedChoice = number | 'delete' | 'wait';
