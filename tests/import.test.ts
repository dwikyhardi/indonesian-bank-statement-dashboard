// Every value here is invented. Only the geometry and wording follow the real layouts.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sampleCsv, samplePdf } from '../server/demo-files.ts';
import { all, run } from '../server/db.ts';
import { plan, undoImport } from '../server/import/commit.ts';
import { detectEncoding, parseCsv } from '../server/import/csv.ts';
import { FORMATS } from '../server/import/formats.ts';
import { guessCsvMapping, guessPdfMapping } from '../server/import/guess.ts';
import { openFile, parseStatement, type SourceFile } from '../server/import/parse.ts';
import { lineText } from '../server/import/pdf.ts';
import { describeLayout, maskText } from '../server/import/report.ts';
import type { PdfItem } from '../server/import/types.ts';
import { addAccount, linesOf, memory, page, put, statement } from './helpers.ts';

const text = (s: string) => new TextEncoder().encode(s);
const read = (items: PdfItem[]) => {
  const lines = linesOf(items);
  const all = lines.map(lineText).join('\n');
  const format = FORMATS.find((f) => f.mapping.kind === 'pdf' && f.detect(all)) ?? null;
  const file: SourceFile = { kind: 'pdf', lines, format, text: { pages: [{ width: 600, height: 840 }], items } };
  return { format: format?.id, ...parseStatement(file, format!.mapping, format) };
};

test('BCA layout: DB marks, wrapped text, page footer and year from the period', () => {
  const head = (p: number) => page(p, [
    [87, [324, 60, 'NO. REKENING'], [417, 2, ':'], [435, 49, '0000000001']], [119, [324, 36, 'PERIODE'], [417, 2, ':'], [435, 47, 'JANUARI 2026']],
    [245, [33, 40, 'TANGGAL'], [164, 56, 'KETERANGAN'], [308, 18, 'CBG'], [380, 32, 'MUTASI'], [501, 28, 'SALDO']],
  ]);
  const s = read([
    ...head(1), ...page(1, [
      [266, [44, 20, '01/01'], [89, 48, 'SALDO AWAL'], [535, 34, '50,000.00']],
      [280, [44, 20, '02/01'], [89, 71, 'TRSF E-BANKING CR'], [194, 80, '0201/FTSCY/WS00001'], [395, 42, '150,000.00'], [531, 38, '200,000.00']],
      [292, [194, 60, '150000.00']], [304, [194, 75, 'ORANG CONTOH']],
      [319, [44, 20, '02/01'], [89, 61, 'TRANSAKSI DEBIT'], [194, 39, 'TGL: 02/01'], [401, 36, '25,000.00'], [442, 10, 'DB']],
      [331, [194, 27, 'QR 014']], [343, [194, 85, '00000.00TOKO CONTOH']],
      [353, [400, 50, 'Bersambung ke'], [452, 20, 'Halaman'], [520, 30, 'berikut']],
    ]),
    ...head(2), ...page(2, [
      [266, [44, 20, '03/01'], [89, 40, 'BIAYA ADM'], [401, 36, '15,000.50'], [442, 10, 'DB'], [531, 38, '159,999.50']],
      [310, [209, 48, 'SALDO AWAL'], [265, 2, ':'], [334, 34, '50,000.00']], [322, [209, 38, 'MUTASI CR'], [265, 2, ':'], [319, 49, '150,000.00'], [409, 7, '1']],
      [346, [209, 48, 'SALDO AKHIR'], [265, 2, ':'], [329, 39, '159,999.50']],
    ]),
  ]);
  assert.equal(s.format, 'bca-pdf');
  assert.deepEqual(s.rows.map((r) => [r.date, r.amount]), [['2026-01-02', 15000000], ['2026-01-02', -2500000], ['2026-01-03', -1500050]]);
  assert.match(s.rows[1]!.description, /TOKO CONTOH$/);
  assert.doesNotMatch(s.rows[1]!.description, /Bersambung|berikut/);
  assert.deepEqual([s.reconciliation.status, s.reconciliation.difference, s.reconciliation.brokenAt.length], ['ok', 0, 0]);
  assert.equal(s.last4, '0001');
});

test('blu PDF layout: amount under the title, dot thousands, spaced minus', () => {
  const s = read(page(1, [
    [101, [30, 49, 'Nama / Name'], [195, 56, 'Periode / Period'], [462, 96, 'Saldo Awal / Initial Balance']], [114, [30, 60, 'Orang Contoh'], [195, 44, 'Juni 2026'], [461, 10, 'Rp'], [473, 41, '1.000.000,00']],
    [135, [462, 103, 'Saldo Akhir / Ending Balance']], [148, [461, 10, 'Rp'], [473, 41, '1.137.500,00']],
    [218, [27, 77, 'Tanggal & Waktu'], [141, 118, 'Keterangan / Remarks'], [430, 44, 'Nominal'], [512, 53, 'Sisa Saldo']], [232, [27, 50, 'Date & Time'], [141, 189, 'Detail Transaksi | Ref / Transaction Details | Ref']],
    [255, [26, 50, '01 Jun 2026'], [140, 76, 'Pembayaran QRIS']], [264, [423, 50, '- 12.500,00'], [511, 53, '987.500,00']], [268, [26, 17, '08:15']], [273, [140, 231, 'KEDAI CONTOH 001 | 0001']],
    [309, [26, 50, '02 Jun 2026'], [140, 160, 'Dana Masuk dari ORANG CONTOH']], [318, [423, 50, '150.000,00'], [511, 53, '1.137.500,00']], [322, [26, 17, '19:40']], [327, [140, 28, 'BCA - -']],
  ]));
  assert.equal(s.format, 'blu-pdf');
  assert.deepEqual(s.rows.map((r) => [r.date, r.time, r.amount, r.balance]), [['2026-06-01', '08:15', -1250000, 98750000], ['2026-06-02', '19:40', 15000000, 113750000]]);
  assert.equal(s.reconciliation.status, 'ok');
  assert.equal(s.periodEnd, '2026-06-30');
});

test('CIMB Niaga account layout: separate debit and credit columns', () => {
  const s = read(page(1, [
    [37, [338, 244, 'Laporan Rekening/Statement of Account']], [50, [422, 160, 'Periode: 01 Mar 2026 - 31 Mar 2026']], [152, [44, 67, 'No. Rekening'], [157, 4, ':'], [164, 76, '000000000002']],
    [235, [36, 40, 'Tanggal'], [174, 46, 'Deskripsi'], [329, 27, 'Debit'], [420, 30, 'Kredit'], [515, 27, 'Saldo']],
    [257, [28, 55, '04 Mar 2026'], [103, 114, 'REMITTANCE CR - BIFAST'], [405, 60, '2,000,000.00'], [499, 60, '2,500,000.00']], [268, [103, 169, '000REF']], [274, [35, 41, '10:20:30']],
    [305, [28, 55, '05 Mar 2026'], [103, 100, 'BILLPAYMENT TO CCARD'], [311, 63, '-1,250,000.00'], [499, 60, '1,250,000.00']],
    [477, [336, 50, 'Saldo Awal'], [435, 15, 'IDR'], [489, 61, '500,000.00']], [513, [336, 51, 'Saldo Akhir'], [435, 15, 'IDR'], [489, 61, '1,250,000.00']],
  ]));
  assert.equal(s.format, 'cimb-account-pdf');
  assert.deepEqual(s.rows.map((r) => [r.date, r.time, r.amount]), [['2026-03-04', '10:20', 200000000], ['2026-03-05', null, -125000000]]);
  assert.equal(s.reconciliation.status, 'ok');
});

test('CIMB Niaga card layout: charges, CR payments, subtotals and a December row in January', () => {
  const s = read(page(1, [
    [60, [30, 60, 'cimb.id']], [155, [286, 47, 'Tgl. Statement'], [385, 34, '15/01/26'], [449, 55, 'Tgl. Jatuh Tempo'], [530, 34, '04/02/26']],
    [331, [39, 44, 'Tgl. Transaksi'], [103, 52, 'Tgl. Pembukuan'], [216, 38, 'Keterangan'], [508, 23, 'Jumlah']], [353, [167, 190, '0000 00XX XXXX 0004 ORANG CONTOH']],
    [368, [167, 49, 'LAST BALANCE'], [516, 42, '1,000,000.00']],
    [382, [51, 19, '28/12'], [120, 18, '29/12'], [167, 75, 'CICILAN CONTOH'], [257, 44, 'Ke 03/ 12'], [526, 32, '50,000.00']],
    [393, [51, 19, '05/01'], [120, 18, '05/01'], [167, 78, 'PAYMENT - TERIMA KASIH'], [516, 42, '1,000,000.00'], [565, 8, 'CR']],
    [404, [167, 35, 'SUBTOTAL'], [516, 42, '50,000.00']], [420, [167, 59, 'ENDING BALANCE'], [516, 42, '50,000.00']],
  ]));
  assert.equal(s.format, 'cimb-card-pdf');
  assert.deepEqual(s.rows.map((r) => [r.date, r.amount]), [['2025-12-28', -5000000], ['2026-01-05', 100000000]]);
  assert.deepEqual([s.reconciliation.status, s.reconciliation.opening, s.reconciliation.closing], ['ok', -100000000, -5000000]);
});

test('BCA card layout: whole rupiah, a refund, a payment, subtotals and December rows in January', () => {
  const s = read(page(1, [
    [111, [390, 155, 'REKENING KARTU KREDIT']], [131, [59, 105, 'ORANG CONTOH'], [305, 70, 'NOMOR CUSTOMER'], [429, 2, ':'], [436, 32, '00000006']],
    [142, [305, 73, 'TANGGAL REKENING'], [429, 2, ':'], [436, 62, '05 JANUARI 2026']], [152, [305, 87, 'TANGGAL JATUH TEMPO'], [429, 2, ':'], [436, 59, '21 JANUARI 2026']],
    [163, [305, 53, 'TAGIHAN BARU'], [429, 2, ':'], [436, 40, 'RP 1.140.000']], [173, [305, 83, 'PEMBAYARAN MINIMUM'], [429, 2, ':'], [436, 37, 'RP 57.000']],
    [213, [103, 41, 'TANGGAL']], [220, [284, 57, 'KETERANGAN'], [460, 53, 'JUMLAH (RP)']], [228, [65, 47, 'TRANSAKSI'], [133, 52, 'PEMBUKUAN']],
    [268, [55, 216, '% SUKU BUNGA PEMBELANJAAN (bln/thn) 1,00/12,00']], [304, [55, 87, 'SALDO SEBELUMNYA'], [490, 30, '300.000']],
    [316, [75, 96, '0000-00XX-XXXX-0006'], [197, 105, 'ORANG CONTOH']],
    [328, [75, 31, '10-DES'], [142, 31, '11-DES'], [197, 60, 'TOKO CONTOH'], [267, 53, 'JAKARTA'], [327, 10, 'ID'], [477, 43, '1.100.000']],
    [340, [75, 31, '30-DES'], [142, 31, '02-JAN'], [197, 60, 'KEDAI CONTOH'], [267, 53, 'BANDUNG'], [327, 10, 'ID'], [491, 29, '65.000']],
    [352, [75, 30, '03-JAN'], [143, 30, '03-JAN'], [197, 60, 'TOKO CONTOH'], [267, 53, 'JAKARTA'], [327, 10, 'ID'], [491, 29, '25.000'], [527, 12, 'CR']],
    [369, [55, 93, 'SUBTOTAL TRANSAKSI'], [477, 43, '1.140.000']], [381, [75, 31, '12-DES'], [142, 31, '12-DES'], [197, 94, 'PEMBAYARAN - CONTOH'], [490, 30, '300.000'], [527, 12, 'CR']],
    [393, [55, 44, 'SUBTOTAL'], [477, 43, '1.140.000']], [417, [55, 27, 'TOTAL'], [477, 43, '1.140.000']],
    [689.7, [369, 55, 'BIAYA ADM &']], [694.7, [57, 90, 'TAGIHAN SEBELUMNYA'], [163, 75, 'PEMBAYARAN/CR'], [265, 68, 'PEMBELANJAAN'], [464, 63, 'TAGIHAN BARU']], [700.2, [382, 30, 'BUNGA']],
    [715.3, [89, 26, '300.000'], [188, 26, '325.000'], [281, 37, '1.165.000'], [395, 5, '0'], [477, 37, '1.140.000']],
  ]));
  assert.equal(s.format, 'bca-card-pdf');
  assert.deepEqual(s.rows.map((r) => [r.date, r.amount]), [['2025-12-10', -110000000], ['2025-12-30', -6500000], ['2026-01-03', 2500000], ['2025-12-12', 30000000]]);
  assert.equal(s.rows[0]!.description, 'TOKO CONTOH JAKARTA ID');
  assert.deepEqual([s.reconciliation.status, s.reconciliation.opening, s.reconciliation.closing], ['ok', -30000000, -114000000]);
  assert.deepEqual([s.periodEnd, s.last4], ['2026-01-05', '0006']);
});

test('BRI card layout: whole rupiah with dots, CR stuck to the number', () => {
  const s = read(page(3, [
    [144, [67, 57, '0000-00XX0005'], [156, 30, '20-03-2026'], [238, 30, '05-04-2026']], [210, [300, 60, 'BRI Kartu Kredit']], [342, [179, 64, 'Tagihan Bulan Lalu'], [416, 35, '400.000']],
    [371, [60, 35, '02-03-2026'], [122, 35, '02-03-2026'], [171, 126, 'PAYMENT_CONTOH_0001'], [313, 11, 'IDR'], [347, 14, '1.00'], [427, 31, '400.000CR']],
    [382, [60, 35, '10-03-2026'], [122, 35, '10-03-2026'], [171, 98, 'TOKO CONTOH : 05/12'], [313, 11, 'IDR'], [427, 24, '125.000']],
    [473, [179, 60, 'Tagihan Bulan ini'], [419, 35, '125.000']],
  ]));
  assert.equal(s.format, 'bri-card-pdf');
  assert.deepEqual(s.rows.map((r) => r.amount), [40000000, -12500000]);
  assert.equal(s.reconciliation.status, 'ok');
});

test('Jenius card layout: text centred on its row, CR after the amount, and a balance the bank owes', () => {
  const day = (d: string): [number, number, string][] => [[40, 34, d], [145, 34, d]];
  const s = read([...page(1, [
    [42, [449, 110, 'BILLING STATEMENT JANUARI 2026']], [126, [44, 77, 'Nomor Kartu Utama (d-Card)'], [317, 35, 'Total Tagihan'], [497, 61, 'Tanggal Cetak Tagihan']],
    [132, [44, 52, '0000 00** **** 0007'], [317, 46, 'Rp. 320,500.25'], [507, 51, '20 Januari 2026']], [160.5, [317, 60, 'Pembayaran Minimum'], [501, 57, 'Tanggal Jatuh Tempo']],
    [166.5, [317, 46, 'Rp. 50,000.00'], [515, 43, '09 Februari 2026']], [264.8, [42, 56, 'Tagihan Sebelumnya'], [238, 35, '+ 0.75 CR']], [344.3, [42, 35, 'Total Tagihan'], [227, 46, 'Rp. 320,500.25']],
    [792, [512, 46, 'www.jenius.com']],
  ]), ...page(2, [
    [89.3, [40, 65, 'TANGGAL TRANSAKSI'], [145, 69, 'TANGGAL PEMBUKUAN'], [250, 33, 'DESKRIPSI'], [523, 25, 'JUMLAH']], [117.8, [250, 56, 'Tagihan Sebelumnya'], [512, 46, '0.75 CR']],
    [149.3, ...day('24 Des 2025'), [250, 67, 'TOKO CONTOH'], [512, 35, '1,500,000.00']], [177.8, [250, 51, 'd-Card ORANG C']], [184.5, [250, 47, '000000******0007']],
    [212.3, ...day('27 Des 2025'), [250, 112, 'NEW RETAIL PAYMENT PLAN'], [512, 46, '1,500,000.00 CR']],
    [240.8, [250, 173, 'LANGGANAN CONTOH +10000000000 USCA (USD 20.00)']], [243.8, ...day('03 Jan 2026'), [517, 30, '320,001.00']], [247.5, [250, 67, '(USD 1 = IDR 16,000.05)']],
    [275.3, ...day('20 Jan 2026'), [250, 80, 'KEDAI CONTOH'], [521, 27, '500.00']], [297.8, [40, 13, 'Total'], [501, 46, 'Rp. 320,500.25']],
  ])]);
  assert.equal(s.format, 'jenius-card-pdf');
  assert.deepEqual(s.rows.map((r) => [r.date, r.amount]), [['2025-12-24', -150000000], ['2025-12-27', 150000000], ['2026-01-03', -32000100], ['2026-01-20', -50000]]);
  assert.equal(s.rows[2]!.description, 'LANGGANAN CONTOH +10000000000 USCA (USD 20.00) (USD 1 = IDR 16,000.05)');
  assert.equal(s.rows[3]!.description, 'KEDAI CONTOH');
  assert.deepEqual([s.reconciliation.status, s.reconciliation.opening, s.reconciliation.closing], ['ok', 75, -32050025]);
  assert.deepEqual([s.periodEnd, s.last4], ['2026-01-20', '0007']);
  assert.equal(s.skipped.some((x) => /LANGGANAN/.test(x.text)), false);
});

const BLU = (rows: string) => `\ufeffRekening / Account,:,xx - 000000000003,,\r\nNama / Name,:,Orang Contoh,,\r\nMata Uang / Currency,:,IDR (Rp),,\r\n,,,,\r\nTanggal / Date,Keterangan / Remarks,Nominal / Amount,Tipe / Type,Sisa Saldo / Remaining Balance\r\n${rows}Saldo Awal / Initial Balance,:,1000000.00,,\r\nTotal Pemasukan / Total Income,:,150000.00,,\r\nSaldo Akhir / Ending Balance,:,1137500.00,,\r\n""\r\n`;

test('blu CSV, and the same month as PDF wording, do not double up', async () => {
  const f = await openFile(text(BLU('01/06/2026,Pembayaran QRIS | KEDAI CONTOH 001 | 0001,-12500,Pengeluaran,987500.00\r\n02/06/2026,"Dana Masuk dari ORANG CONTOH | BCA - -",150000,Pemasukan,1137500.00\r\n')));
  assert.equal(f.format?.id, 'blu-csv');
  const s = parseStatement(f, f.format!.mapping, f.format);
  assert.deepEqual([s.rows.length, s.reconciliation.status, s.periodEnd, s.last4], [2, 'ok', '2026-06-30', '0003']);
  const db = memory();
  const a = addAccount(db, 'blu');
  put(db, a, s);
  const pdf = statement([['2026-06-01', 'Pembayaran QRIS KEDAI CONTOH 001 | 0001', -12500, 987500], ['2026-06-02', 'Dana Masuk dari ORANG CONTOH BCA - -', 150000, 1137500]], 1000000, 1137500);
  assert.deepEqual(plan(db, a, pdf).map((r) => r.status), ['known', 'known']);
});

test('CSV parsing: quotes, separators, line ends and encodings', () => {
  assert.deepEqual(parseCsv('a;"b;""c"\r\n\n"x\ny";z', ';'), [['a', 'b;"c'], [''], ['x\ny', 'z']]);
  assert.equal(detectEncoding(new Uint8Array([0x63, 0x61, 0x66, 0xe9])), 'windows-1252');
  assert.equal(detectEncoding(new Uint8Array([0xff, 0xfe, 0x61, 0])), 'utf-16le');
});

test('an unknown CSV gets a usable first guess', async () => {
  const f = await openFile(sampleCsv('2026-05'));
  assert.equal(f.format, null);
  const m = guessCsvMapping(f.bytes!);
  assert.deepEqual([m.csv!.delimiter, m.csv!.headerRow, m.decimal, m.dateOrder], [';', 3, ',', 'DMY']);
  const s = parseStatement(f, m, null);
  assert.deepEqual([s.rows.length, s.reconciliation.status, s.reconciliation.difference], [8, 'ok', 0]);
});

test('US-style CSV with signed amounts', async () => {
  const f = await openFile(text('Date,Description,Amount\n05/31/2026,Coffee,-3.50\n06/01/2026,Pay,"1,200.00"\n'));
  const s = parseStatement(f, guessCsvMapping(f.bytes!), null);
  assert.deepEqual(s.rows.map((r) => [r.date, r.amount]), [['2026-05-31', -350], ['2026-06-01', 120000]]);
});

test('an unknown PDF, plain and locked, goes through the real reader', async () => {
  const f = await openFile(samplePdf('2026-05'));
  const s = parseStatement(f, guessPdfMapping(f.lines, 595), null);
  assert.deepEqual([s.rows.length, s.reconciliation.status, s.reconciliation.difference], [8, 'ok', 0]);
  const locked = samplePdf('2026-05', 'contoh');
  await assert.rejects(openFile(locked), { code: 'needs-password' });
  await assert.rejects(openFile(locked, 'salah'), { code: 'wrong-password' });
  assert.equal((await openFile(locked, 'contoh')).lines.length, f.lines.length);
  // A password typed for a file that needs none is simply not used.
  assert.equal((await openFile(samplePdf('2026-05'), 'contoh')).lines.length, f.lines.length);
});

test('files that are not statements are refused', async () => {
  await assert.rejects(openFile(new Uint8Array()), { code: 'empty' });
  await assert.rejects(openFile(new Uint8Array([0x50, 0x4b, 3, 4, 0, 0, 0, 0])), { code: 'not-text' });
  await assert.rejects(openFile(text('%PDF-1.4 broken')), { name: 'ImportError' });
});

test('a mismatch and a broken running balance are both reported', () => {
  const s = statement([['2026-05-01', 'A', -10, 90], ['2026-05-02', 'B', -10, 70]], 100, 70);
  assert.equal(s.reconciliation.status, 'mismatch');
  assert.equal(s.reconciliation.difference, -1000);
  assert.deepEqual(s.reconciliation.brokenAt, ['line 2, 2026-05-02']);
  assert.equal(statement([['2026-05-01', 'A', -10]]).reconciliation.status, 'unknown');
  // Newest first is an order, not an error.
  assert.equal(statement([['2026-05-02', 'B', -10, 80], ['2026-05-01', 'A', -10, 90]], 100, 80).reconciliation.brokenAt.length, 0);
});

test('re-importing and overlapping statements add nothing twice; twins survive', () => {
  const db = memory();
  const a = addAccount(db, 'Main');
  const twin = ['2026-05-03', 'KOPI CONTOH', -25000] as [string, string, number];
  const may = statement([['2026-05-01', 'GAJI', 1000000], twin, twin, ['2026-05-20', 'TOKO', -50000]]);
  assert.equal(put(db, a, may).added, 4);
  assert.deepEqual([put(db, a, may).added, all(db, 'SELECT 1 FROM transactions').length], [0, 4]);
  const r = put(db, a, statement([twin, twin, twin, ['2026-05-20', 'TOKO', -50000], ['2026-06-01', 'BARU', -1]]));
  assert.deepEqual([r.added, r.known], [2, 3]);
});

test('identical purchases on both sides of a card cut-off are both kept', () => {
  const db = memory();
  const a = addAccount(db, 'Card', 'credit');
  put(db, a, statement([['2026-05-02', 'X', -10000], ['2026-05-15', 'TOL CONTOH', -5000]], 0, -15000, '2026-05-15'));
  const next = statement([['2026-05-15', 'TOL CONTOH', -5000], ['2026-05-20', 'Y', -1000]], -15000, -21000, '2026-06-15');
  assert.deepEqual(plan(db, a, next).map((r) => r.status), ['new', 'new']);
  put(db, a, next);
  assert.deepEqual(plan(db, a, next).map((r) => r.status), ['known', 'known']);
});

test('equal balances do not hide an overlap, in either order', () => {
  const may = statement([['2026-05-02', 'ISI SALDO', 1000], ['2026-05-03', 'KOPI CONTOH', -1000], ['2026-05-20', 'ISI SALDO', 2000], ['2026-05-21', 'TOKO CONTOH', -2000]], 0, 0, '2026-05-31');
  const june = statement([['2026-05-20', 'ISI SALDO', 2000], ['2026-05-21', 'TOKO CONTOH', -2000], ['2026-06-02', 'ISI SALDO', 500]], 0, 500, '2026-06-10');
  for (const [first, second, expected] of [[may, june, ['known', 'known', 'new']], [june, may, ['new', 'new', 'known', 'known']]] as const) {
    const db = memory();
    const a = addAccount(db, 'Wallet', 'ewallet');
    put(db, a, first);
    assert.deepEqual(plan(db, a, second).map((r) => r.status), expected);
  }
});

test('the same amount and day in other words needs a decision', () => {
  const db = memory();
  const a = addAccount(db, 'Main');
  put(db, a, statement([['2026-05-03', 'PEMBAYARAN A', -25000]]));
  const s = statement([['2026-05-03', 'TOKO B', -25000]]);
  assert.equal(plan(db, a, s)[0]!.status, 'possible');
  assert.throws(() => put(db, a, s), { code: 'undecided' });
  assert.equal(put(db, a, s, { 0: 'skip' }).added, 0);
  assert.equal(put(db, a, s, { 0: 'add' }).added, 1);
});

test('undoing an import keeps what another import also contains', () => {
  const db = memory();
  const a = addAccount(db, 'Main');
  const first = put(db, a, statement([['2026-05-01', 'A', -1], ['2026-05-02', 'B', -2]]));
  put(db, a, statement([['2026-05-02', 'B', -2], ['2026-05-03', 'C', -3]]));
  assert.equal(undoImport(db, first.importId), 1);
  assert.deepEqual(all<{ description: string }>(db, 'SELECT description FROM transactions ORDER BY date').map((r) => r.description), ['B', 'C']);
});

test('undoing one side of a transfer keeps what the user said about the other', () => {
  const db = memory();
  const a = addAccount(db, 'A'), b = addAccount(db, 'B');
  put(db, a, statement([['2026-05-10', 'TRANSFER KE BUDI REKAAN', -1000]]));
  run(db, "INSERT INTO transfers (out_id, in_id, status, kind, reason) VALUES (1, NULL, 'confirmed', 'own', 'You marked this')");
  const other = statement([['2026-05-12', 'SETORAN', 1000]]);
  const state = () => all<{ s: string }>(db, "SELECT status || ' ' || (in_id IS NOT NULL) AS s FROM transfers").map((r) => r.s);
  const later = statement([['2026-05-10', 'TRANSFER DARI BUDI REKAAN', 1000]]);
  const r = put(db, b, later);
  assert.deepEqual(state(), ['confirmed 1']);
  undoImport(db, r.importId);
  assert.deepEqual(state(), ['confirmed 0']);
  put(db, b, later);
  assert.deepEqual(state(), ['confirmed 1']);
  undoImport(db, all<{ id: number }>(db, 'SELECT MAX(id) id FROM imports')[0]!.id);
  // Less proof is enough once the user has said that one side is an own transfer.
  put(db, b, other);
  assert.deepEqual(state(), ['confirmed 1']);
});

test('the layout report hides text that is stored as codes, signs or rare letters', async () => {
  // Fonts without a letter table: "1" arrives as a control character, or as any other sign.
  assert.equal(maskText('\x14\x15\x16'), '?');
  assert.equal(maskText('$%&('), '?');
  assert.equal(maskText('\u{1F171}\u{1F172}'), '?');
  assert.equal(maskText('No Ke'), 'Xxxx Xxxx');
  assert.equal(maskText('-----'), '-----');
  const file = await openFile(samplePdf('2026-05'));
  file.text!.items.push({ ...file.text!.items[0]!, s: '\x14\x15' });
  assert.match(describeLayout(file), /only positions are shown/);
  assert.doesNotMatch(describeLayout(file).split('\n').slice(6).join('\n'), /Saldo|XXXX|9\.999/);
});

test('the layout report holds no digits and no personal words', async () => {
  assert.equal(maskText('Saldo 1.234.567,89 BUDI Rekaan 12 Juni 2026'), 'Saldo 9.999.999,99 XXXX Xxxx 99 MMM 9999');
  assert.equal(maskText('Bunga Contoh 0812345678901'), 'Xxxx Xxxx 999999+');
  for (const bytes of [sampleCsv('2026-05'), samplePdf('2026-05')]) {
    const report = describeLayout(await openFile(bytes));
    // What may hold real digits is only counted or measured by us: row numbers, sizes, positions.
    const body = report.split('\n').slice(2).filter((l) => !/^(Rows|Pages|Page|Encoding)\b/.test(l)).join('\n').replace(/^line \d+( \(x\d+\))?:/gm, '');
    assert.doesNotMatch(body, /WARUNG|SPOTIFY|Contoh|PROYEK|PLN/i);
    assert.doesNotMatch(body.replace(/\[\d+(-\d+)?\]/g, '').replace(/^\d+:/gm, ''), /[0-8]/);
  }
});
