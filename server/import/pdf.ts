import { fork, type Serializable } from 'node:child_process';
import { once } from 'node:events';
import { markOf } from '../../shared/money.ts';
import { fromTsv, MAX_SCANS, ocrPage, track } from './ocr.ts';
import { ImportError, type Line, type Mapping, type PdfItem, type PdfText, type Row } from './types.ts';

const TIMEOUT_MS = 60_000;
const MESSAGES: Record<string, string> = {
  'needs-password': 'This PDF is locked. Type its password to open it.',
  'wrong-password': 'That password did not open the PDF.',
  'not-a-pdf': 'This file is not a readable PDF.',
  'too-large': 'This PDF is too large to read safely.',
  unreadable: 'This PDF could not be read.',
  timeout: 'Reading this PDF took too long, so it was stopped.',
  'no-ocr': 'This PDF is a scan: it holds pictures of pages, not text. Reading scans needs the program Tesseract, which is not installed on the computer that runs this app.',
  'no-text': 'This PDF is a scan, and no text could be read from its pictures.',
  'too-many-scans': `This PDF has more than ${MAX_SCANS} scanned pages. Split it into smaller files.`,
};

let queue: Promise<unknown> = Promise.resolve();

/**
 * One PDF at a time, each in a process of its own that ends afterwards. `complete` decides whether the pages
 * that do have text already make a full statement, so a picture-only cover page starts no OCR.
 */
export function readPdf(bytes: Uint8Array, password?: string, complete: (text: PdfText) => boolean = () => false): Promise<PdfText> {
  const job = queue.then(() => run(bytes, password, complete));
  queue = job.catch(() => {});
  return job;
}

type Message = { ok: true; text: PdfText; blank: number[] } | { ok: true; image: Uint8Array; scale: number } | { ok: false; code: string };

async function run(bytes: Uint8Array, password: string | undefined, complete: (text: PdfText) => boolean): Promise<PdfText> {
  const worker = track(fork(new URL('./pdf-worker.ts', import.meta.url), [], {
    serialization: 'advanced',
    stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
    execArgv: ['--max-old-space-size=256'],
    env: {},
  }));
  const gone = once(worker, 'exit').catch(() => {});
  const error = (code: string) => new ImportError(code, MESSAGES[code] ?? MESSAGES.unreadable!);
  // One set of listeners for the worker's whole life; each reply settles the question asked last.
  let settle: { resolve: (m: Message) => void; reject: (e: ImportError) => void } | null = null;
  worker.on('message', (m) => settle?.resolve(m as Message));
  worker.on('error', () => settle?.reject(error('unreadable')));
  worker.on('exit', () => settle?.reject(error('unreadable')));
  const reply = async (ask: Serializable) => {
    let timer: NodeJS.Timeout | undefined;
    try {
      return await new Promise<Message>((resolve, reject) => {
        settle = { resolve, reject };
        timer = setTimeout(() => reject(error('timeout')), TIMEOUT_MS);
        worker.send(ask, (e) => e && reject(error('unreadable')));
      });
    } finally {
      clearTimeout(timer);
      settle = null;
    }
  };
  try {
    const first = await reply({ bytes, password });
    if (!first.ok) throw error(first.code);
    if (!('text' in first)) throw error('unreadable');
    const { text, blank } = first;
    if (!blank.length) return text;
    if (text.items.length && complete(text)) return { ...text, unread: blank };
    if (blank.length > MAX_SCANS) throw error('too-many-scans');
    const scanned: number[] = [];
    for (const p of blank) {
      const drawn = await reply(p);
      if (!drawn.ok || !('image' in drawn)) throw error('unreadable');
      const { width, height } = text.pages[p - 1]!;
      try {
        const found = fromTsv(await ocrPage(drawn.image), p, drawn.scale, width, height);
        if (found.length) scanned.push(p);
        text.items.push(...found);
      } catch (e) {
        const code = (e as { code?: string }).code;
        if (code !== 'ENOENT') throw error(code === 'timeout' ? 'timeout' : 'unreadable');
        // Without Tesseract a partly scanned file still opens; its unread pages are named.
        if (!text.items.length) throw error('no-ocr');
        return { ...text, unread: blank };
      }
    }
    if (!text.items.length) throw error('no-text');
    text.items.sort((a, b) => a.p - b.p);
    // An empty page does not turn a text PDF into a scan; it is only named as not read.
    const unread = blank.filter((p) => !scanned.includes(p));
    return { ...text, ...(scanned.length && { scanned }), ...(unread.length && { unread }) };
  } finally {
    worker.kill('SIGKILL');
    await gone;
  }
}

export function toLines(text: PdfText): Line[] {
  const lines: Line[] = [];
  const items = [...text.items].sort((a, b) => a.p - b.p || a.y - b.y || a.x - b.x);
  for (const it of items) {
    const last = lines.at(-1);
    if (last && last.p === it.p && it.y - last.y <= 2.5) last.items.push(it);
    else lines.push({ p: it.p, y: it.y, items: [it] });
  }
  for (const l of lines) l.items.sort((a, b) => a.x - b.x);
  return lines;
}

/** Joins pieces, adding a space only where the page shows one. */
export function joinItems(items: PdfItem[]): string {
  let out = '';
  let end = 0;
  for (const it of items) {
    if (out && it.x - end > 0.8 && !out.endsWith(' ')) out += ' ';
    out += it.s;
    end = it.x + it.w;
  }
  return out.replace(/\s+/g, ' ').trim();
}

export const lineText = (l: Line) => joinItems(l.items);

/** Page furniture that can sit right under the last transaction on a page. */
const FURNITURE = /bersambung ke|halaman berikut|continued (on|to|overleaf)|^(halaman|page)\s*:?\s*\d/i;

/**
 * Cuts lines into columns by position, then folds continuation lines into the dated line above.
 * Lines that belong to no transaction come back separately, so nothing is dropped unseen.
 */
export function toRecords(
  lines: Line[],
  layout: NonNullable<Mapping['pdf']>,
  columns: { date: number; amounts: number[]; numeric: number[] },
  isDate: (cell: string) => boolean,
): { rows: Row[]; loose: Line[] } {
  const { edges, merge, maxGap, lead = 0 } = layout;
  const count = edges.length - 1;
  const split = (l: Line): PdfItem[][] => {
    const cells: PdfItem[][] = Array.from({ length: count }, () => []);
    for (const it of l.items) {
      const mid = it.x + it.w / 2;
      const i = edges.findIndex((e, k) => k < count && mid >= e && mid < edges[k + 1]!);
      if (i >= 0) cells[i]!.push(it);
    }
    return cells;
  };
  const rows: Row[] = [];
  const loose: Line[] = [];
  let open: { row: Row; p: number; y: number; filled: boolean } | null = null;
  let above: { line: Line; cells: string[] } | null = null;
  for (const l of lines) {
    const parts = split(l);
    const cells = parts.map(joinItems);
    const unsure = [columns.date, ...columns.numeric].some((c) => parts[c]?.some((i) => i.unsure));
    const furniture = FURNITURE.test(lineText(l));
    // Words under a number column are a heading or a note, never part of a transaction.
    const words = columns.numeric.some((c) => cells[c] && !/\d/.test(cells[c]!) && !markOf(cells[c]!));
    const hasAmount = columns.amounts.some((c) => /\d/.test(cells[c] ?? ''));
    const first = above;
    above = null;
    if (isDate(cells[columns.date] ?? '')) {
      if (first && first.line.p === l.p && l.y - first.line.y <= lead) {
        loose.pop();
        first.cells.forEach((c, i) => (cells[i] = `${c} ${cells[i]}`.trim()));
      }
      const row: Row = { cells, src: `page ${l.p}`, ...(unsure ? { unsure } : {}) };
      rows.push(row);
      open = { row, p: l.p, y: l.y, filled: hasAmount };
    } else if (furniture || words) {
      loose.push(l);
    } else if (merge && open && l.p === open.p && l.y - open.y <= maxGap && !(open.filled && hasAmount)) {
      cells.forEach((c, i) => {
        if (c) open!.row.cells[i] = open!.row.cells[i] ? `${open!.row.cells[i]} ${c}` : c;
      });
      if (unsure) open.row.unsure = true;
      open.y = l.y;
      open.filled ||= hasAmount;
    } else {
      // A page break can split a transaction, so only a same-page stray closes it.
      if (open && l.p === open.p) open = null;
      loose.push(l);
      if (!hasAmount) above = { line: l, cells };
    }
  }
  return { rows, loose };
}
