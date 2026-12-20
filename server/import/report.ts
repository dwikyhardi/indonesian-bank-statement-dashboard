// "Describe this file's layout": structure only, safe to share after the user has read it.
import { monthNumber } from '../../shared/dates.ts';
import { decode, detectDelimiter, detectEncoding, parseCsv } from './csv.ts';
import type { SourceFile } from './parse.ts';
import type { PdfItem } from './types.ts';

// Statement wording only. Words that are also names (Bunga, Mei, April, Ke, No) are kept out.
const KNOWN = new Set(
  `saldo awal akhir tanggal tgl keterangan uraian deskripsi debit debet kredit mutasi jumlah total nominal transaksi transaction transactions date posting pembukuan description detail details amount
   balance opening closing beginning ending initial previous statement account rekening nomor number nama name alamat address periode period halaman dari mata uang currency idr rp rupiah
   cr db dr kartu card credit limit tagihan pembayaran minimum due jatuh tempo interest biaya admin adm fee pajak tax transfer masuk keluar cabang branch cbg kode code tipe type catatan note
   bersambung berikut sebelumnya poin ringkasan summary waktu time referensi ref sisa pengeluaran pemasukan pembelian cicilan setoran tarikan atm tunai qris bank`.split(/\s+/));

/** Some fonts carry no letter table: their text arrives as control characters that can be turned back. */
const garbled = (text: string) => /[^\P{C}\t\n\r\u00ad\u200b-\u200f\ufeff]/u.test(text);

/** Every digit becomes 9 and every word that is not statement wording becomes a fixed-length stand-in. */
export function maskText(text: string): string {
  if (garbled(text)) return '?';
  return text
    .normalize('NFKC')
    .replace(/\p{L}[\p{L}\p{M}'’]*/gu, (w) => {
      if (KNOWN.has(w.toLowerCase())) return w;
      if (monthNumber(w)) return w.length <= 4 ? 'MMM' : 'MMMM';
      return w === w.toUpperCase() ? 'XXXX' : w[0] === w[0]!.toUpperCase() ? 'Xxxx' : 'xxxx';
    })
    .replace(/\p{N}/gu, '9')
    .replace(/9{7,}/g, '999999+')
    .replace(/[^\x20-\x7e]+/g, '?')
    // Signs on their own can be letters or digits in disguise too; a rule such as ----- is fine.
    .replace(/(?<!\S)(?!(.)\1*(?!\S))[^\sA-Za-z0-9]{2,}(?!\S)/g, '?');
}

export function describeLayout(file: SourceFile): string {
  const out: string[] = ['Layout report. Every digit is shown as 9. Every word that is not standard statement wording is shown as XXXX.', ''];
  if (file.kind === 'csv') {
    const encoding = detectEncoding(file.bytes!);
    const text = decode(file.bytes!, encoding);
    const delimiter = detectDelimiter(text);
    const grid = parseCsv(text, delimiter);
    out.push('Kind: CSV', `Encoding: ${encoding}`, `Separator: ${delimiter === '\t' ? 'tab' : delimiter}`, `Rows: ${grid.length}`, '');
    const seen = new Map<string, { n: number; first: number }>();
    grid.forEach((r, i) => {
      const shape = r.map(maskText).map((c) => (c ? `[${c}]` : '[]')).join(' ');
      const s = seen.get(shape);
      if (s) s.n++;
      else seen.set(shape, { n: 1, first: i + 1 });
    });
    out.push('Row shapes, in order of first appearance:');
    for (const [shape, s] of [...seen].slice(0, 60)) out.push(`line ${s.first}${s.n > 1 ? ` (x${s.n})` : ''}: ${shape}`);
    if (seen.size > 60) out.push(`... and ${seen.size - 60} more shapes`);
  } else {
    const t = file.text!;
    out.push('Kind: PDF with text', `Pages: ${t.pages.length}`, `Page size: ${t.pages[0]!.width.toFixed(0)} x ${t.pages[0]!.height.toFixed(0)} points`, `Built-in layout: ${file.format?.label ?? 'none'}`, '');
    const hide = t.items.some((i) => garbled(i.s));
    if (hide) out.push('The text of this PDF is stored as codes instead of letters, so only positions are shown.', '');
    // The right edge helps with columns of numbers. For a hidden word it would give away its length.
    const item = (i: PdfItem) => {
      const text = hide ? '?' : maskText(i.s);
      return `[${i.x.toFixed(0)}${/[A-Za-z?]/.test(text) ? '' : `-${(i.x + i.w).toFixed(0)}`}] ${text}`;
    };
    const pages = [...new Set([1, 2, t.pages.length])].filter((p) => p <= t.pages.length);
    for (const p of pages) {
      const lines = file.lines.filter((l) => l.p === p);
      out.push(`Page ${p}, ${lines.length} lines: height from top, then [left] text or [left-right] number`);
      for (const l of lines.slice(0, 70)) out.push(`${l.y.toFixed(0)}: ${l.items.map(item).join(' ')}`);
      if (lines.length > 70) out.push(`... and ${lines.length - 70} more lines`);
      out.push('');
    }
  }
  return out.join('\n');
}
