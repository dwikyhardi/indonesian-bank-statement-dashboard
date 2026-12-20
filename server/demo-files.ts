// Made-up sample statements, built in memory. Also used by the tests.
import { createHash } from 'node:crypto';

export interface PdfTextAt { x: number; y: number; text: string }

const esc = (s: string) => s.replace(/[\\()]/g, '\\$&');

function rc4(key: Uint8Array, data: Uint8Array): Buffer {
  const s = Uint8Array.from({ length: 256 }, (_, i) => i);
  for (let i = 0, j = 0; i < 256; i++) {
    j = (j + s[i]! + key[i % key.length]!) & 255;
    [s[i], s[j]] = [s[j]!, s[i]!];
  }
  const out = Buffer.alloc(data.length);
  for (let n = 0, i = 0, j = 0; n < data.length; n++) {
    i = (i + 1) & 255;
    j = (j + s[i]!) & 255;
    [s[i], s[j]] = [s[j]!, s[i]!];
    out[n] = data[n]! ^ s[(s[i]! + s[j]!) & 255]!;
  }
  return out;
}

const PAD = Buffer.from('28BF4E5E4E758A4164004E56FFFA01082E2E00B6D0683E802F0CA9FE6453697A', 'hex');
const md5 = (...parts: Uint8Array[]) => parts.reduce((h, p) => h.update(p), createHash('md5')).digest();

/** A small PDF with text at given positions (points from the top left), optionally locked. */
export function makePdf(pages: PdfTextAt[][], password?: string): Uint8Array {
  const [W, H] = [595, 842];
  const id = Buffer.from('0123456789abcdef0123456789abcdef', 'hex');
  const padded = (p: string) => Buffer.concat([Buffer.from(p, 'latin1'), PAD]).subarray(0, 32);
  let key: Buffer | null = null, O: Buffer = Buffer.alloc(0), U: Buffer = Buffer.alloc(0);
  if (password) {
    // The oldest standard scheme (40-bit): weak, but enough to exercise the password path.
    O = rc4(md5(padded(password)).subarray(0, 5), padded(password));
    key = md5(padded(password), O, Buffer.from([0xfc, 0xff, 0xff, 0xff]), id).subarray(0, 5);
    U = rc4(key, PAD);
  }
  const objects: Buffer[] = [];
  const add = (body: string | Buffer) => objects.push(Buffer.isBuffer(body) ? body : Buffer.from(body, 'latin1'));
  const pageIds = pages.map((_, i) => 4 + i * 2);
  add('<< /Type /Catalog /Pages 2 0 R >>');
  add(`<< /Type /Pages /Count ${pages.length} /Kids [${pageIds.map((i) => `${i} 0 R`).join(' ')}] >>`);
  add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  pages.forEach((items, i) => {
    add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /Font << /F1 3 0 R >> >> /Contents ${pageIds[i]! + 1} 0 R >>`);
    let data: Buffer = Buffer.from(items.map((t) => `BT /F1 8 Tf ${t.x} ${H - t.y} Td (${esc(t.text)}) Tj ET`).join('\n'), 'latin1');
    if (key) data = rc4(md5(key, Buffer.from([pageIds[i]! + 1, 0, 0, 0, 0])).subarray(0, 10), data);
    add(Buffer.concat([Buffer.from(`<< /Length ${data.length} >>\nstream\n`), data, Buffer.from('\nendstream')]));
  });
  if (key) add(`<< /Filter /Standard /V 1 /R 2 /P -4 /O <${O.toString('hex')}> /U <${U.toString('hex')}> >>`);
  const parts = [Buffer.from('%PDF-1.4\n')];
  let at = parts[0]!.length;
  const offsets = objects.map((o, i) => {
    const b = Buffer.concat([Buffer.from(`${i + 1} 0 obj\n`), o, Buffer.from('\nendobj\n')]);
    parts.push(b);
    at += b.length;
    return at - b.length;
  });
  parts.push(Buffer.from(
    `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /ID [<${id.toString('hex')}> <${id.toString('hex')}>]${key ? ` /Encrypt ${objects.length} 0 R` : ''} >>\nstartxref\n${at}\n%%EOF\n`));
  return new Uint8Array(Buffer.concat(parts));
}

/** Helvetica at 8pt: close enough to right-align numbers. */
const widthOf = (s: string) => [...s].reduce((t, c) => t + (/[.,: ]/.test(c) ? 2.22 : /[\d]/.test(c) ? 4.45 : 4.9), 0);
export const rightAt = (x: number, y: number, text: string): PdfTextAt => ({ x: Number((x - widthOf(text)).toFixed(1)), y, text });

const idr = (n: number) => `${String(Math.floor(n / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, '.')},${String(n % 100).padStart(2, '0')}`;

const SAMPLE: [string, string, number][] = [
  ['03', 'QRIS WARUNG CONTOH SATU', -35_000_00], ['03', 'QRIS WARUNG CONTOH SATU', -35_000_00], ['05', 'TRANSFER MASUK PROYEK CONTOH', 2_750_000_00],
  ['08', 'PLN TOKEN LISTRIK', -200_000_00], ['11', 'TOKO BUKU CONTOH', -164_500_00], ['17', 'SPOTIFY PREMIUM', -59_900_00], ['24', 'BIAYA ADMIN BULANAN', -12_500_00], ['28', 'BUNGA TABUNGAN', 3_412_37],
];
const SAMPLE_OPENING = 4_120_000_00;

export function sampleCsv(month: string): Uint8Array {
  let balance = SAMPLE_OPENING;
  const [y, m] = month.split('-');
  const lines = ['Bank Contoh;Rekening Koran', `Saldo Awal;${idr(balance)}`, '', 'Tanggal;Keterangan;Debet;Kredit;Saldo'];
  for (const [d, text, amount] of SAMPLE) {
    balance += amount;
    lines.push(`${d}/${m}/${y};${text};${amount < 0 ? idr(-amount) : ''};${amount > 0 ? idr(amount) : ''};${idr(balance)}`);
  }
  lines.push('', `Saldo Akhir;${idr(balance)}`);
  return new TextEncoder().encode(lines.join('\r\n'));
}

export function samplePdf(month: string, password?: string): Uint8Array {
  let balance = SAMPLE_OPENING, y = 180;
  const [yr, m] = month.split('-');
  const page: PdfTextAt[] = [
    { x: 40, y: 50, text: 'Bank Contoh - Rekening Koran' }, { x: 40, y: 80, text: 'Saldo Awal' }, rightAt(540, 80, idr(balance)),
    { x: 40, y: 150, text: 'Tanggal' }, { x: 120, y: 150, text: 'Keterangan' }, { x: 370, y: 150, text: 'Jumlah' }, { x: 440, y: 150, text: 'D/K' }, { x: 510, y: 150, text: 'Saldo' },
  ];
  for (const [d, text, amount] of SAMPLE) {
    balance += amount;
    page.push({ x: 40, y, text: `${d}/${m}/${yr}` }, { x: 120, y, text }, rightAt(420, y, idr(Math.abs(amount))), { x: 446, y, text: amount < 0 ? 'D' : 'K' }, rightAt(540, y, idr(balance)));
    page.push({ x: 120, y: y + 10, text: 'Ref contoh' });
    y += 28;
  }
  page.push({ x: 40, y: y + 40, text: 'Saldo Akhir' }, rightAt(540, y + 40, idr(balance)));
  return makePdf([page], password);
}
