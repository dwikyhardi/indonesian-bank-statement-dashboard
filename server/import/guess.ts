// A starting point for the mapping step. The user always sees and can change it before anything is saved.
import { parseDate, type DateOrder } from '../../shared/dates.ts';
import { markOf, parseAmount } from '../../shared/money.ts';
import { guessCsv } from './parse.ts';
import { decode, parseCsv } from './csv.ts';
import { joinItems, lineText } from './pdf.ts';
import type { Line, Mapping } from './types.ts';

const HEAD = {
  date: /tanggal|\btgl\b|\bdate\b|waktu/i,
  description: /keterangan|deskripsi|uraian|description|detail|transaksi|remark|catatan|merchant|berita/i,
  debit: /debi?e?t|keluar|withdraw|pengeluaran/i,
  credit: /kredit|credit|masuk|deposit|pemasukan/i,
  balance: /saldo|balance/i,
  amount: /jumlah|nominal|amount|mutasi|nilai/i,
  type: /tipe|type|\bd\/?[ck]\b|\bdb\/?cr\b|jenis/i,
};
const roleCount = (cells: string[]) => Object.values(HEAD).filter((re) => cells.some((c) => c.length < 60 && re.test(c))).length;

const ORDERS: DateOrder[] = ['DMY', 'YMD', 'MDY', 'DM'];
function dateOrder(cells: string[]): { order: DateOrder; hits: number } {
  let best: { order: DateOrder; hits: number } = { order: 'DMY', hits: 0 };
  for (const order of ORDERS) {
    const hits = cells.filter((c) => parseDate(c, order, '2000-12-31')).length;
    if (hits > best.hits) best = { order, hits };
  }
  return best;
}

/** Looks for a value that only one reading allows; a dot followed by three digits proves nothing. */
export function guessDecimal(cells: string[]): '.' | ',' {
  let dot = 0, comma = 0;
  for (const raw of cells) {
    const c = raw.replace(/(CR|DB|DR|K|D)\.?$/i, '').trim();
    if (/\.\d{1,2}$/.test(c) || /\d,\d{3}(,|\.|$)/.test(c)) dot++;
    if (/,\d{1,2}$/.test(c) || /\d\.\d{3}(\.|,|$)/.test(c)) comma++;
  }
  return dot > comma ? '.' : ',';
}

interface Found { columns: Mapping['columns']; dateOrder: DateOrder; decimal: '.' | ',' }

function assign(head: string[], body: string[][]): Found {
  const width = Math.max(head.length, ...body.map((r) => r.length), 1);
  const col = (i: number) => body.map((r) => (r[i] ?? '').trim()).filter(Boolean);
  const named = (re: RegExp, not?: RegExp) => head.findIndex((h) => re.test(h) && !(not && not.test(h)));
  const score = Array.from({ length: width }, (_, i) => dateOrder(col(i)));
  let date = named(HEAD.date);
  if (date < 0 || !score[date]?.hits) date = score.reduce((b, s, i) => (s.hits > (score[b]?.hits ?? 0) ? i : b), 0);
  const money = Array.from({ length: width }, (_, i) => i).filter((i) => {
    const c = col(i);
    return i !== date && c.length > 0 && c.filter((x) => parseAmount(x, '.') || parseAmount(x, ',')).length * 10 >= c.length * 8;
  });
  const decimal = guessDecimal(money.flatMap(col));
  const columns: Mapping['columns'] = { date, description: [] };
  const debit = named(HEAD.debit, HEAD.credit), credit = named(HEAD.credit, HEAD.debit), balance = named(HEAD.balance), amount = named(HEAD.amount, HEAD.balance), type = named(HEAD.type);
  if (balance >= 0) columns.balance = balance;
  if (debit >= 0 && credit >= 0) Object.assign(columns, { debit, credit });
  else if (amount >= 0) columns.amount = amount;
  else {
    const rest = money.filter((i) => i !== columns.balance);
    if (rest.length) columns.amount = rest[0]!;
    if (columns.balance === undefined && rest.length > 1) columns.balance = rest.at(-1)!;
  }
  if (columns.amount !== undefined) {
    const marks = Array.from({ length: width }, (_, i) => i).find((i) => i !== date && col(i).length > 0 && col(i).every((x) => markOf(x)));
    if (marks !== undefined) columns.type = marks;
    else if (type >= 0 && col(type).some((x) => markOf(x))) columns.type = type;
  }
  const used = new Set(Object.values(columns).flat());
  const words = Array.from({ length: width }, (_, i) => i).filter((i) => !used.has(i) && col(i).some((x) => /[A-Za-z]{3}/.test(x)));
  const described = words.filter((i) => HEAD.description.test(head[i] ?? ''));
  columns.description = described.length ? described : words.sort((a, b) => col(b).join('').length - col(a).join('').length).slice(0, 1);
  return { columns, dateOrder: score[date]?.order ?? 'DMY', decimal };
}

export function guessCsvMapping(bytes: Uint8Array): Mapping {
  const csv = guessCsv(bytes);
  const grid = parseCsv(decode(bytes, csv.encoding), csv.delimiter);
  let headerRow = grid.slice(0, 40).findIndex((r) => roleCount(r) >= 3);
  if (headerRow < 0) headerRow = grid.slice(0, 40).findIndex((r) => r.some((c) => dateOrder([c]).hits)) - 1;
  headerRow = Math.max(-1, headerRow);
  const found = assign(headerRow >= 0 ? grid[headerRow]! : [], grid.slice(headerRow + 1, headerRow + 200));
  return { kind: 'csv', csv: { ...csv, headerRow }, unsigned: 'in', ...found };
}

export function guessPdfMapping(lines: Line[], pageWidth: number): Mapping {
  const isAmount = (s: string) => /\d[.,]\d{2,3}\b/.test(s) && (parseAmount(s, '.') !== null || parseAmount(s, ',') !== null);
  const dated = lines.filter((l) => dateOrder([lineText(l)]).hits && l.items.some((i) => isAmount(i.s)));
  const spans = (dated.length ? dated : lines).flatMap((l) => l.items.map((i) => [i.x, i.x + i.w] as [number, number])).sort((a, b) => a[0] - b[0]);
  const blocks: [number, number][] = [];
  for (const [a, b] of spans) {
    const last = blocks.at(-1);
    if (last && a - last[1] < 4) last[1] = Math.max(last[1], b);
    else blocks.push([a, b]);
  }
  blocks.length = Math.min(blocks.length, 30); // more is no table, and every column costs time on every line
  const edges = [0, ...blocks.slice(1).map((b, i) => Math.round((blocks[i]![1] + b[0]) / 2)), Math.ceil(pageWidth)];
  const cut = (l: Line) => edges.slice(1).map((e, k) => joinItems(l.items.filter((i) => i.x + i.w / 2 >= edges[k]! && i.x + i.w / 2 < e)));
  const head = lines.find((l) => roleCount(l.items.map((i) => i.s)) >= 3);
  const found = assign(head ? cut(head) : [], dated.slice(0, 200).map(cut));
  return { kind: 'pdf', pdf: { edges, merge: true, maxGap: 14 }, unsigned: found.columns.type !== undefined ? 'in' : 'out', ...found };
}

/** What makes a later file count as "the same layout": its heading row, without any data. */
export function signatureOf(mapping: Mapping, lines: Line[], grid: string[][]): string {
  const flat = (s: string) => s.toLowerCase().replace(/[^a-z]/g, '');
  if (mapping.kind === 'csv') return mapping.csv!.headerRow >= 0 ? flat((grid[mapping.csv!.headerRow] ?? []).join('')) : '';
  const head = lines.find((l) => roleCount(l.items.map((i) => i.s)) >= 3);
  return head ? flat(lineText(head)) : '';
}
