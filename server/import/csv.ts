import type { Encoding, Row } from './types.ts';

export const DELIMITERS = [',', ';', '\t', '|'];

export function detectEncoding(bytes: Uint8Array): Encoding {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return 'utf-16le';
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return 'utf-16be';
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return 'utf-8';
  } catch {
    return 'windows-1252';
  }
}

export const decode = (bytes: Uint8Array, encoding: Encoding) => new TextDecoder(encoding).decode(bytes);

export function parseCsv(text: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  let started = false;
  const endCell = () => (row.push(cell), (cell = ''), (started = false));
  const endRow = () => (endCell(), rows.push(row), (row = []));
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quoted) {
      if (ch !== '"') cell += ch;
      else if (text[i + 1] === '"') (cell += '"'), i++;
      else quoted = false;
    } else if (ch === '"' && !started) (quoted = true), (started = true);
    else if (ch === delimiter) endCell();
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      endRow();
    } else {
      cell += ch;
      if (ch !== ' ') started = true;
    }
  }
  if (cell || row.length) endRow();
  return rows;
}

/** The separator that gives the most rows with the same, largest column count. */
export function detectDelimiter(text: string): string {
  const head = text.split(/\r?\n/).slice(0, 60).join('\n');
  let best = ',';
  let score = 0;
  for (const d of DELIMITERS) {
    const tally = new Map<number, number>();
    for (const r of parseCsv(head, d)) if (r.length > 1) tally.set(r.length, (tally.get(r.length) ?? 0) + 1);
    for (const [cols, n] of tally) if (n * Math.min(cols, 8) > score) (score = n * Math.min(cols, 8)), (best = d);
  }
  return best;
}

export const toRows = (grid: string[][]): Row[] => grid.map((cells, i) => ({ cells, src: `line ${i + 1}` }));
