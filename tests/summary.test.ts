// Where the opening and closing balance come from. Every statement here is made up.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { makePdf, rightAt, type PdfTextAt } from '../server/demo-files.ts';
import { amountAt } from '../server/import/formats.ts';
import { guessCsvMapping, guessPdfMapping } from '../server/import/guess.ts';
import { openFile, parseStatement, type Overrides } from '../server/import/parse.ts';
import { linesOf, page } from './helpers.ts';

async function csv(text: string, over?: Overrides) {
  const file = await openFile(new TextEncoder().encode(text));
  return parseStatement(file, file.format?.mapping ?? guessCsvMapping(file.bytes!), file.format, over);
}

const TABLE = `Tanggal;Keterangan;Jumlah;Saldo
03/05/2026;SETORAN CONTOH;3.500.000,00;5.500.000,00
10/05/2026;BAYAR TOTAL TAGIHAN PLN;-1.000.000,00;4.500.000,00
12/05/2026;TOTAL TAGIHAN AIR;-500.000,00;4.000.000,00
`;

test('a transaction that mentions a bill total is not the closing balance', async () => {
  const s = await csv(TABLE);
  assert.equal(s.rows.length, 3);
  assert.deepEqual([s.reconciliation.closing, s.reconciliation.status], [null, 'ok']);
  const labelled = await csv(`${TABLE};;;\nSaldo Akhir;;;4.000.000,00\n`);
  assert.equal(labelled.reconciliation.closing, 4_000_000_00);
});

test('CR behind a balance is normal on a bank account and money in your favour on a card', async () => {
  const text = `${TABLE}Saldo Akhir;;;4.000.000,00 CR\n`;
  assert.equal((await csv(text)).reconciliation.closing, 4_000_000_00);
  assert.equal((await csv(text, { liability: true })).reconciliation.closing, 4_000_000_00);
  assert.equal((await csv(text.replace(' CR', ''), { liability: true })).reconciliation.closing, -4_000_000_00);
  assert.equal((await csv(text.replace(' CR', ' DB'))).reconciliation.closing, -4_000_000_00);

  const at = (mark: string, owed?: boolean) => amountAt(linesOf(page(1, [[50, [40, 60, 'Saldo Akhir'], [300, 80, `1.500.000,00${mark}`]]])), /saldo akhir/i, ',', owed);
  assert.deepEqual([at(' CR'), at(''), at(' DB')], [1_500_000_00, 1_500_000_00, -1_500_000_00]);
  assert.deepEqual([at(' CR', true), at('', true)], [-1_500_000_00, 1_500_000_00]);
});

test('in a PDF the label starts its own piece, on a line without a date', () => {
  const find = (...rows: Parameters<typeof page>[1]) => amountAt(linesOf(page(1, rows)), /saldo akhir|total tagihan/i, ',');
  const amount: [number, number, string] = [300, 80, '1.000.000,00'];
  assert.equal(find([50, [40, 50, '10/05/2026'], [120, 90, 'TOTAL TAGIHAN PLN'], amount]), null);
  assert.equal(find([50, [120, 130, 'BAYAR TOTAL TAGIHAN PLN'], amount]), null);
  // Scans and some PDFs hold each word on its own.
  assert.equal(find([50, [120, 30, 'BAYAR'], [153, 30, 'TOTAL'], [186, 40, 'TAGIHAN'], amount]), null);
  assert.equal(find([50, [40, 60, 'Saldo Awal'], [120, 50, '5,00'], [200, 30, 'Saldo'], [233, 30, 'Akhir'], amount]), 1_000_000_00);
  assert.equal(find([50, [200, 60, 'Saldo Akhir']], [62, [40, 40, '5,00'], [200, 80, '1.000.000,00']]), 1_000_000_00);
});

test('the second line of a transaction is not a balance either', async () => {
  const pdf: PdfTextAt[] = [{ x: 40, y: 100, text: 'Tanggal' }, { x: 120, y: 100, text: 'Keterangan' }, { x: 380, y: 100, text: 'Jumlah' }, { x: 500, y: 100, text: 'Saldo' }];
  [['03/05/2026', 'SETORAN CONTOH', '3.500.000,00', '5.500.000,00'], ['10/05/2026', 'BAYAR LISTRIK', '-1.000.000,00', '4.500.000,00'], ['12/05/2026', 'BAYAR AIR', '-500.000,00', '4.000.000,00']].forEach(([d, text, amount, balance], i) => {
    const y = 130 + i * 40;
    pdf.push({ x: 40, y, text: d! }, { x: 120, y, text: text! }, rightAt(420, y, amount!), rightAt(540, y, balance!), { x: 120, y: y + 10, text: 'TOTAL TAGIHAN 1.000.000,00' });
  });
  const file = await openFile(makePdf([[...pdf, { x: 40, y: 300, text: 'Saldo Akhir' }, rightAt(540, 300, '4.000.000,00 CR')]]));
  const s = parseStatement(file, { ...guessPdfMapping(file.lines, file.text!.pages[0]!.width), unsigned: 'in' }, file.format);
  assert.equal(s.rows.length, 3);
  assert.deepEqual([s.reconciliation.closing, s.reconciliation.status], [4_000_000_00, 'ok']);
});

test('a blu CSV over several months ends with its last month', async () => {
  const rows = [['02/06/2026', 'SETORAN', '1000000.00', '2000000.00'], ['15/07/2026', 'TOKO CONTOH', '-300000.00', '1700000.00'], ['20/08/2026', 'TOKO CONTOH', '-200000.00', '1500000.00']];
  const make = (list: string[][]) => `Rekening / Account,:,000000001234\nMata Uang / Currency,:,IDR\nSaldo Awal,:,1000000.00\n\nTanggal / Date, Keterangan / Remarks,Jumlah / Amount,,Sisa Saldo / Balance\n${list.map(([d, t, a, b]) => `${d},${t},${a},,${b}`).join('\n')}\nSaldo Akhir,:,1500000.00\n`;
  for (const list of [rows, rows.toReversed()]) {
    const s = await csv(make(list));
    assert.deepEqual([s.periodStart, s.periodEnd, s.reconciliation.status], ['2026-06-01', '2026-08-31', 'ok']);
  }
});
