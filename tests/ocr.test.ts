// Scans, read with the real Tesseract. Every statement here is made up.
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { makePdf, rightAt, samplePdf, type PdfTextAt } from '../server/demo-files.ts';
import { alignColumns, fromTsv } from '../server/import/ocr.ts';
import { openFile, parseStatement, type SourceFile } from '../server/import/parse.ts';
import { guessPdfMapping } from '../server/import/guess.ts';
import { scanState } from '../server/import/statement.ts';
import type { PdfItem } from '../server/import/types.ts';
import { toScan } from './scan.ts';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'money-ocr-'));
process.env.MONEY_DATA_DIR = path.join(dir, 'data');
const { api, closeAll, UserError } = await import('../server/api.ts');
const { ensureDataDir } = await import('../server/paths.ts');
ensureDataDir();
after(() => {
  closeAll();
  fs.rmSync(dir, { recursive: true, force: true });
});

const skip = spawnSync('tesseract', ['--version']).error ? 'Tesseract is not installed' : false;

/** Runs with another PATH: an empty one, or one with a stand-in that only leaves a marker. */
const marker = path.join(dir, 'started');
for (const d of ['empty', 'fake']) fs.mkdirSync(path.join(dir, d));
fs.writeFileSync(path.join(dir, 'fake/tesseract'), `#!/bin/sh\necho yes > '${marker}'\nexit 1\n`, { mode: 0o755 });
async function withPath<T>(name: 'empty' | 'fake', job: () => Promise<T>): Promise<T> {
  const old = process.env.PATH;
  process.env.PATH = path.join(dir, name);
  try {
    return await job();
  } finally {
    process.env.PATH = old;
  }
}

const SAMPLE = [-35_000_00, -35_000_00, 2_750_000_00, -200_000_00, -164_500_00, -59_900_00, -12_500_00, 3_412_37];
const read = (file: SourceFile) => parseStatement(file, file.format?.mapping ?? guessPdfMapping(file.lines, file.text!.pages[0]!.width), file.format);

/** A page in the BCA layout, with invented entries. */
function bcaPage(closing = true): PdfTextAt[] {
  const rows: [string, string, string, string, string][] = [
    ['02/05', 'TRSF E-BANKING CR', '1,250,000.00', '', '3,250,000.00'],
    ['09/05', 'TRANSAKSI DEBIT', '85,500.00', 'DB', '3,164,500.00'],
    ['21/05', 'BIAYA ADM', '14,000.00', 'DB', '3,150,500.00'],
  ];
  return [
    { x: 324, y: 87, text: 'NO. REKENING : 0000001234' }, { x: 324, y: 119, text: 'PERIODE : MEI 2026' },
    ...([[33, 'TANGGAL'], [164, 'KETERANGAN'], [308, 'CBG'], [382, 'MUTASI'], [502, 'SALDO']] as const).map(([x, text]) => ({ x, y: 245, text })),
    { x: 44, y: 266, text: '01/05' }, { x: 89, y: 266, text: 'SALDO AWAL' }, rightAt(560, 266, '2,000,000.00'),
    ...rows.flatMap(([d, text, amount, mark, balance], i) => {
      const y = 290 + i * 26;
      return [{ x: 44, y, text: d }, { x: 89, y, text }, rightAt(437, y, amount), ...(mark ? [{ x: 443, y, text: mark }] : []), rightAt(560, y, balance)];
    }),
    ...(closing ? [{ x: 89, y: 420, text: 'SALDO AWAL : 2,000,000.00' }, { x: 89, y: 434, text: 'SALDO AKHIR : 3,150,500.00' }] : []),
  ];
}

test('clean and tilted scans give the same rows as the printed page', { skip }, async () => {
  for (const opts of [{}, { tilt: 1.5 }, { tilt: -2.5 }, { dpi: 150 }]) {
    const file = await openFile(await toScan(samplePdf('2026-05'), opts));
    const s = read(file);
    assert.deepEqual(file.text!.scanned, [1], JSON.stringify(opts));
    assert.deepEqual(s.rows.map((r) => r.amount), SAMPLE, JSON.stringify(opts));
    assert.equal(s.rows[0]!.date, '2026-05-03');
    assert.deepEqual(scanState(s.reconciliation), { ready: true, reason: null });
  }
});

test('a shifted scan still fits a built-in layout', { skip }, async () => {
  // 26 points would push the amounts out of their column.
  const file = await openFile(await toScan(makePdf([bcaPage()]), { shift: 26 }));
  assert.equal(file.format?.id, 'bca-pdf');
  const s = read(file);
  assert.deepEqual(s.rows.map((r) => r.amount), [1_250_000_00, -85_500_00, -14_000_00]);
  assert.equal(scanState(s.reconciliation).ready, true);
});

test('a card scan shifted to the left keeps CR apart from the amount', { skip }, async () => {
  const rows = [['02/05', 'TOKO CONTOH', '150,000.00', ''], ['06/05', 'PAYMENT CONTOH', '400,000.00', 'CR'], ['11/05', 'KEDAI CONTOH', '75,500.00', '']] as const;
  const card: PdfTextAt[] = [
    { x: 40, y: 60, text: 'CIMB NIAGA CONTOH' }, { x: 286, y: 155, text: 'Tgl. Statement 20/05/26' },
    ...([[39, 'Tgl. Transaksi'], [103, 'Tgl. Pembukuan'], [216, 'Keterangan'], [508, 'Jumlah']] as const).map(([x, text]) => ({ x, y: 331, text })),
    { x: 167, y: 350, text: 'LAST BALANCE' }, rightAt(558, 350, '400,000.00'),
    ...rows.flatMap(([d, text, amount, mark], i) => {
      const y = 372 + i * 16;
      return [{ x: 51, y, text: d }, { x: 120, y, text: d }, { x: 167, y, text }, rightAt(558, y, amount), ...(mark ? [{ x: 565, y, text: mark }] : [])];
    }),
    { x: 167, y: 440, text: 'ENDING BALANCE' }, rightAt(558, 440, '225,500.00'),
  ];
  const file = await openFile(await toScan(makePdf([card]), { shift: -14 }));
  assert.equal(file.format?.id, 'cimb-card-pdf');
  const s = read(file);
  assert.deepEqual(s.rows.map((r) => r.amount), [-150_000_00, 400_000_00, -75_500_00]);
  assert.equal(scanState(s.reconciliation).ready, true);
});

test('headings line up the columns, and too few headings change nothing', () => {
  const at = (x: number, s: string): PdfItem => ({ p: 1, x, y: 10, w: 10, s });
  const heads: [RegExp, number][] = [[/^A$/, 100], [/^B$/, 200], [/^C$/, 300]];
  const items = [at(115, 'A'), at(217, 'B'), at(319, 'C'), at(421, 'x')];
  alignColumns(items, [1], heads);
  assert.deepEqual(items.map((i) => Math.round(i.x)), [100, 200, 300, 400]);
  const few = [at(115, 'A'), at(217, 'B'), at(319, 'x')];
  alignColumns(few, [1], heads);
  assert.deepEqual(few.map((i) => i.x), [115, 217, 319]);
});

test('an amount cut at its decimal mark is joined, two numbers are not', () => {
  const word = (x: number, w: number, s: string) => `5\t1\t1\t1\t1\t1\t${x}\t40\t${w}\t20\t95\t${s}`;
  const joined = (...w: string[]) => fromTsv([['head', ...w].join('\n')], 1, 1, 600, 800).map((i) => i.s);
  assert.deepEqual(joined(word(10, 40, '1,250,000'), word(53, 10, '00')), ['1,250,000.00']);
  assert.deepEqual(joined(word(10, 40, '1,250,000.'), word(53, 10, '00')), ['1,250,000.00']);
  assert.deepEqual(joined(word(10, 8, '1'), word(20, 14, '250'), word(36, 14, '000,'), word(53, 10, '00'), word(100, 40, '9,164,500.00')), ['1,250,000.00', '9,164,500.00']);
  assert.deepEqual(joined(word(10, 40, '1,250,000'), word(80, 10, '00')), ['1,250,000', '00']);
  assert.deepEqual(joined(word(10, 40, '1,250,000.00'), word(53, 10, '00'), word(70, 10, '500'), word(82, 8, '25')), ['1,250,000.00', '00', '500', '25']);
});

test('where two readings disagree on digits the row is flagged', () => {
  const read = (conf: number, ...w: [number, number, string][]) => ['head', ...w.map(([x, wide, s]) => `5\t1\t1\t1\t1\t1\t${x}\t40\t${wide}\t20\t${conf}\t${s}`)].join('\n');
  const both = (a: string, b: string) => fromTsv([a, b], 1, 1, 600, 800).map((i) => [i.s, !!i.unsure]);
  assert.deepEqual(both(read(90, [10, 50, '85,500.00']), read(80, [10, 50, '85,600.00'])), [['85,500.00', true]]);
  assert.deepEqual(both(read(90, [10, 50, '85,500.00']), read(80, [10, 50, '85,500.00'], [80, 8, 'D'])), [['85,500.00', false], ['D', false]]);
  assert.deepEqual(both(read(85, [10, 30, '85,500'], [43, 10, '00']), read(95, [10, 43, '85,500.00'])), [['85,500.00', false]]);
  assert.deepEqual(both(read(90, [10, 50, '85,500.00']), read(40, [80, 8, 'D'])), [['85,500.00', false]], 'weak extra words are left out');
});

test('marks follow the style of the page, digits never change', () => {
  const word = (n: number, x: number, s: string, conf = 95) => `5\t1\t1\t1\t${n}\t1\t${x}\t${n * 40}\t80\t20\t${conf}\t${s}`;
  const tsv = ['head', word(1, 100, '1,250,000.00'), word(2, 100, '85,500.00'), word(3, 100, '9,164,500,00'), word(4, 100, '8S,500.00'), word(5, 100, '12,500.00', 40)].join('\n');
  const items = fromTsv([tsv], 1, 1, 600, 800);
  assert.deepEqual(items.map((i) => i.s), ['1,250,000.00', '85,500.00', '9,164,500.00', '8S,500.00', '12,500.00']);
  assert.deepEqual(items.map((i) => !!i.unsure), [false, false, true, false, true]);
});

const none = new URLSearchParams();
const post = (route: string, body: Record<string, unknown>) => api('POST', `real/${route}`, none, body) as Promise<any>;

test('a misread digit blocks saving until the row is corrected', { skip }, async () => {
  // The same page with one digit off, as a misread would leave it: the printed balances disagree.
  const wrong = Buffer.from(Buffer.from(samplePdf('2026-05')).toString('latin1').replace('2.750.000,00', '2.150.000,00'), 'latin1');
  const opened = await post('import/open', { data: Buffer.from(await toScan(new Uint8Array(wrong))).toString('base64') });
  assert.equal(opened.scanned, true);
  assert.deepEqual(opened.unread, []);
  const ask = { id: opened.id, mapping: opened.mapping, accountId: null, newAccount: { name: 'Bank Contoh', type: 'bank' } };
  const seen = await post('import/preview', ask);
  assert.equal(seen.scan.ready, false);
  assert.equal(seen.reconciliation.difference, 600_000_00);
  assert.equal(seen.reconciliation.brokenAt.length, 1);
  assert.equal(seen.rows[2].amount, 2_150_000_00, 'the misread amount is shown as it was read');
  await assert.rejects(post('import/commit', ask), { code: 'scan-unchecked' });
  assert.equal((await api('GET', 'real/imports', none, {}) as any).imports.length, 0);

  const plain = (r: any) => ({ date: r.date, description: r.description, amount: r.amount, balance: r.balance });
  const rows = seen.rows.map((r: any, i: number) => ({ ...plain(r), amount: i === 2 ? 2_750_000_00 : r.amount }));
  for (const bad of [{ ...rows[0], amount: 1.5 }, { ...rows[0], amount: 0 }, { ...rows[0], date: '2026-02-30' }, { ...rows[0], description: '' }, null]) {
    await assert.rejects(post('import/preview', { ...ask, rows: [bad] }), (e) => e instanceof UserError);
  }
  assert.equal((await post('import/preview', { ...ask, rows })).scan.ready, true);
  // Rows sent along cannot hide a problem either.
  await assert.rejects(post('import/commit', { ...ask, rows: rows.slice(1) }), { code: 'scan-unchecked' });
  assert.equal((await post('import/commit', { ...ask, rows })).status, 'ok');
  assert.equal((await api('GET', 'real/imports', none, {}) as any).imports[0].kind, 'scan');
});

test('corrected rows are ignored for a file that is not a scan', async () => {
  const opened = await post('import/open', { data: Buffer.from(samplePdf('2026-04')).toString('base64') });
  assert.equal(opened.scanned, false);
  const seen = await post('import/preview', { id: opened.id, mapping: opened.mapping, accountId: null, rows: [] });
  assert.equal(seen.scan, null);
  assert.equal(seen.rows.length, 8);
});

test('without Tesseract a scan says so, and a partly scanned file still opens', async () => {
  const scan = await toScan(samplePdf('2026-05'));
  await withPath('empty', async () => {
    await assert.rejects(openFile(scan), { code: 'no-ocr', message: /is a scan.*not installed/s });
    const mixed = await openFile(makePdf([bcaPage(false), []]));
    assert.deepEqual(mixed.text!.unread, [2]);
    assert.equal(read(mixed).rows.length, 3);
  });
});

test('an empty page does not turn a text PDF into a scan', { skip }, async () => {
  const file = await openFile(makePdf([bcaPage(false), []]));
  assert.equal(file.text!.scanned, undefined);
  assert.deepEqual(file.text!.unread, [2]);
});

test('Tesseract only starts when a page needs it', async () => {
  const started = async (pages: PdfTextAt[][]) => {
    fs.rmSync(marker, { force: true });
    const file = await withPath('fake', () => openFile(makePdf(pages)).catch(() => null));
    return { file, ran: fs.existsSync(marker) };
  };
  assert.equal((await started([bcaPage()])).ran, false, 'a normal PDF');
  const full = await started([bcaPage(), []]);
  assert.equal(full.ran, false, 'the text pages already reconcile');
  assert.deepEqual(full.file!.text!.unread, [2]);
  assert.equal(full.file!.text!.scanned, undefined);
  assert.equal((await started([bcaPage(false), []])).ran, true, 'the closing balance may be on the picture');
});

test('reading a scan needs no temporary file and leaves nothing running', { skip }, async () => {
  const locked = path.join(dir, 'locked');
  fs.mkdirSync(locked, { mode: 0o500 });
  const old = process.env.TMPDIR;
  process.env.TMPDIR = locked;
  try {
    assert.equal(read(await openFile(await toScan(samplePdf('2026-05')))).rows.length, 8);
  } finally {
    if (old === undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR = old;
  }
  assert.deepEqual(fs.readdirSync(locked), []);
  const children = execFileSync('ps', ['-A', '-o', 'ppid=,comm='], { encoding: 'utf8' }).split('\n').filter((l) => Number(l.trim().split(/\s+/)[0]) === process.pid);
  assert.deepEqual(children.filter((l) => /tesseract|node/.test(l)), []);
  const left = () => process.getActiveResourcesInfo().filter((r) => /Process|Worker|MessagePort/.test(r));
  for (let i = 0; i < 10 && left().length; i++) await new Promise(setImmediate); // Node closes the handle a moment later
  assert.deepEqual(left(), []);
});

test('a helper program that hangs ends together with the app', async () => {
  const pid = path.join(dir, 'pid'), bin = path.join(dir, 'hang');
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, 'tesseract'), `#!/bin/sh\necho $$ > '${pid}.new'\n/bin/mv '${pid}.new' '${pid}'\nexec /bin/sleep 100\n`, { mode: 0o755 });
  const code = `import { openFile } from ${JSON.stringify(new URL('../server/import/parse.ts', import.meta.url).href)};
    import { makePdf } from ${JSON.stringify(new URL('../server/demo-files.ts', import.meta.url).href)};
    process.once('SIGTERM', () => process.exit(0));
    await openFile(makePdf([[]]));`;
  const app = spawn(process.execPath, ['--input-type=module', '-e', code], { env: { PATH: bin }, stdio: 'ignore' });
  const ended = new Promise((done) => app.once('exit', done));
  const until = async (ready: () => boolean) => {
    for (let i = 0; i < 400 && !ready(); i++) await new Promise((r) => setTimeout(r, 25));
    return ready();
  };
  assert.ok(await until(() => fs.existsSync(pid)), 'the stand-in started');
  const helper = Number(fs.readFileSync(pid, 'utf8'));
  app.kill('SIGTERM');
  await ended;
  const gone = () => { try { process.kill(helper, 0); return false; } catch { return true; } };
  const stopped = await until(gone);
  if (!stopped) process.kill(helper, 'SIGKILL');
  assert.ok(stopped);
});
