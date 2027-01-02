import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { all, openDb, run, setSetting, type Db } from '../server/db.ts';
import { isEmpty, seedDemo } from '../server/demo.ts';
import { buildFlow, flowTransactions, imbalances } from '../server/logic/flow.ts';
import { listAccounts } from '../server/logic/balances.ts';
import { matchTransfers } from '../server/logic/transfers.ts';
import { identify } from '../server/logic/merchants.ts';
import { addAccount, memory, put, statement } from './helpers.ts';

const MAY = { from: '2026-05-01', to: '2026-05-31' };
const link = (f: ReturnType<typeof buildFlow>, a: string, b: string) => (f.links.find((l) => l.source === a && l.target === b)?.value ?? 0) / 100;
const statuses = (db: Db) => all<{ status: string; kind: string; out_id: number | null; in_id: number | null }>(db, 'SELECT status, kind, out_id, in_id FROM transfers');

test('card spending counts once: at purchase, not again at payment', () => {
  const db = memory();
  const bank = addAccount(db, 'Bank'), card = addAccount(db, 'Card', 'credit');
  put(db, bank, statement([['2026-05-01', 'GAJI PT CONTOH', 1000], ['2026-05-10', 'PEMBAYARAN KARTU KREDIT', -300]]));
  put(db, card, statement([['2026-05-03', 'TOKOPEDIA', -400], ['2026-05-11', 'PAYMENT - TERIMA KASIH', 300]]));
  const f = buildFlow(db, MAY);
  assert.equal(f.totals.spending, 40000);
  assert.equal(f.totals.income, 100000);
  assert.equal(link(f, 'a:all', 'c:shopping'), 400);
  assert.equal(link(f, 'a:all', 'z:left'), 600);
  assert.equal(f.links.filter((l) => l.source.startsWith('a:') && l.target.startsWith('a:')).length, 0);
  assert.deepEqual(imbalances(f), []);
});

test('a card payment without its card entry is still not spending', () => {
  const db = memory();
  const bank = addAccount(db, 'Bank');
  put(db, bank, statement([['2026-05-01', 'GAJI', 1000], ['2026-05-10', 'PEMBAYARAN KARTU KREDIT', -300], ['2026-05-12', 'TOP UP GOPAY', -50]]));
  const f = buildFlow(db, MAY);
  assert.deepEqual([f.totals.spending, f.totals.movedOut, f.totals.left], [0, 35000, 65000]);
  assert.deepEqual(imbalances(f), []);
});

test('a missing leg is joined when the other account arrives, also over month-end', () => {
  const db = memory();
  const bank = addAccount(db, 'Bank'), card = addAccount(db, 'Card', 'credit');
  put(db, bank, statement([['2026-05-31', 'PEMBAYARAN KARTU KREDIT', -300]]));
  assert.equal(statuses(db)[0]!.in_id, null);
  put(db, card, statement([['2026-06-02', 'PEMBAYARAN DITERIMA', 300]]));
  assert.deepEqual(statuses(db).map((s) => [s.status, s.out_id !== null, s.in_id !== null]), [['auto', true, true]]);
  assert.deepEqual(buildFlow(db, MAY).links, []);
  assert.equal(link(buildFlow(db, { ...MAY, accounts: [bank] }), 'a:all', 'x:to'), 300);
  const june = buildFlow(db, { from: '2026-06-01', to: '2026-06-30' });
  assert.deepEqual([june.links.length, june.totals.income], [0, 0]);
});

test('strong pairs are applied, weak ones wait, and rejected ones stay rejected', () => {
  const db = memory();
  const a = addAccount(db, 'A'), b = addAccount(db, 'B');
  put(db, a, statement([['2026-05-02', 'TRANSFER KE BUDI REKAAN', -500], ['2026-05-09', 'TRANSFER KE SITI', -70]]));
  put(db, b, statement([['2026-05-02', 'DANA MASUK DARI BUDI REKAAN', 500], ['2026-05-10', 'DANA MASUK DARI JOKO', 70]]));
  assert.deepEqual(statuses(db).map((s) => s.status).sort(), ['auto', 'suggested']);
  let f = buildFlow(db, MAY);
  assert.deepEqual([f.totals.income, f.totals.spending], [7000, 7000]);
  run(db, "UPDATE transfers SET status = 'rejected' WHERE status = 'suggested'");
  matchTransfers(db);
  assert.deepEqual(statuses(db).map((s) => s.status).sort(), ['auto', 'rejected']);
  run(db, "UPDATE transfers SET status = 'rejected' WHERE status = 'auto'");
  matchTransfers(db);
  f = buildFlow(db, MAY);
  assert.deepEqual([f.totals.income, f.totals.spending], [57000, 57000]);
});

test('a refused wallet top-up counts as spending, also without its other half', () => {
  const db = memory();
  const a = addAccount(db, 'A'), w = addAccount(db, 'Wallet', 'ewallet');
  put(db, a, statement([['2026-05-02', 'TOP UP GOPAY', -101000]]));
  put(db, w, statement([['2026-05-02', 'ISI SALDO', 100000]]));
  run(db, "UPDATE transfers SET status = 'rejected'");
  matchTransfers(db);
  assert.deepEqual(statuses(db).map((s) => s.status), ['rejected']);
  const f = buildFlow(db, MAY);
  assert.deepEqual([f.totals.spending, f.totals.income], [10100000, 10000000]);
});

test('a transfer fee becomes a fee, not lost money', () => {
  const db = memory();
  const a = addAccount(db, 'A'), w = addAccount(db, 'Wallet', 'ewallet');
  put(db, a, statement([['2026-05-02', 'TOP UP GOPAY', -101000]]));
  put(db, w, statement([['2026-05-02', 'ISI SALDO', 100000]]));
  run(db, "UPDATE transfers SET status = 'confirmed' WHERE in_id IS NOT NULL");
  const f = buildFlow(db, MAY);
  assert.equal(f.totals.fees, 100000);
  assert.equal(link(f, 'a:all', 'c:bank_fees'), 1000);
  assert.equal(f.totals.left, -100000);
  assert.deepEqual(imbalances(f), []);
});

test('refunds offset the same merchant; a larger refund becomes its own source', () => {
  const db = memory();
  const a = addAccount(db, 'A');
  put(db, a, statement([['2026-05-02', 'UNIQLO', -300], ['2026-05-05', 'REFUND UNIQLO', 100], ['2026-05-06', 'REFUND SHOPEE', 50]]));
  const f = buildFlow(db, MAY);
  assert.deepEqual([f.totals.spending, f.totals.refunds, f.totals.left], [20000, 5000, -15000]);
  assert.equal(link(f, 's:refunds', 'a:all'), 50);
  assert.deepEqual(imbalances(f), []);
});

test('transfers between own accounts stay out of the chart, also when they run in a circle', () => {
  const db = memory();
  const [a, b, c] = ['A', 'B', 'C'].map((n) => addAccount(db, n)) as [number, number, number];
  const move = (from: number, to: number, amount: number, day: string) => {
    put(db, from, statement([[day, 'TRANSFER KE BUDI REKAAN', -amount]]));
    put(db, to, statement([[day, 'TRANSFER DARI BUDI REKAAN', amount]]));
  };
  move(a, b, 100, '2026-05-01'), move(b, c, 80, '2026-05-06'), move(c, a, 60, '2026-05-12'), move(b, a, 30, '2026-05-20');
  assert.deepEqual([buildFlow(db, MAY).links, buildFlow(db, MAY).totals.left], [[], 0]);
  // Seen from one account the others are outside.
  const f = buildFlow(db, { ...MAY, accounts: [a] });
  assert.deepEqual([link(f, 'x:from', 'a:all'), link(f, 'a:all', 'x:to'), f.totals.left], [90, 100, -1000]);
  assert.equal(f.nodes.find((n) => n.id === 'a:all')!.name, 'A');
});

test('a merchant in two categories stands at both, and only its own part', () => {
  const db = memory();
  put(db, addAccount(db, 'A'), statement([['2026-05-02', 'TOKOPEDIA', -300], ['2026-05-05', 'TOKOPEDIA', -100]]));
  run(db, "UPDATE transactions SET own_category = 'groceries' WHERE amount = -10000");
  const f = buildFlow(db, MAY);
  const bars = f.nodes.filter((n) => n.layer === 'merchant');
  assert.deepEqual(bars.map((n) => [n.id.split(':')[1], n.value]).sort(), [['groceries', 10000], ['shopping', 30000]]);
  assert.deepEqual(bars.map((n) => flowTransactions(db, MAY, n.id).length), [1, 1]);
});

test('random ledgers always balance, for every filter and grouping', () => {
  let seed = 7;
  const rnd = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  const words = ['TRANSFER KE BUDI REKAAN', 'DANA MASUK DARI BUDI REKAAN', 'TOKOPEDIA', 'INDOMARET', 'GAJI', 'PEMBAYARAN KARTU KREDIT', 'PAYMENT TERIMA KASIH', 'TOP UP GOPAY', 'BIAYA ADMIN', 'ANGSURAN X', 'BIBIT', 'WARUNG A', 'SESUATU', 'REFUND TOKOPEDIA', 'BUNGA', 'TARIKAN ATM'];
  for (let round = 0; round < 25; round++) {
    const db = memory();
    const ids = ['bank', 'ewallet', 'credit', 'savings'].map((t, i) => addAccount(db, `N${i}`, t));
    for (const id of ids) put(db, id, statement(Array.from({ length: 40 }, () => [`2026-0${4 + rnd(3)}-${String(1 + rnd(28)).padStart(2, '0')}`, words[rnd(words.length)]!, (1 + rnd(40)) * 5000 * (rnd(2) ? 1 : -1)])));
    if (round % 3 === 0) {
      // Confirming a pair replaces what was assumed about one of its sides, as the app does.
      run(db, "DELETE FROM transfers WHERE status = 'auto' AND COALESCE(out_id, in_id) IN (SELECT out_id FROM transfers WHERE status = 'suggested' UNION SELECT in_id FROM transfers WHERE status = 'suggested')");
      run(db, "UPDATE transfers SET status = 'confirmed' WHERE status = 'suggested' AND out_id IS NOT NULL AND in_id IS NOT NULL");
    }
    for (const accounts of [undefined, [ids[0]!], [ids[0]!, ids[2]!]]) {
      const query = { ...MAY, accounts, maxCategories: 1 + rnd(6), maxMerchants: rnd(5) };
      const f = buildFlow(db, query);
      assert.deepEqual(imbalances(f), []);
      assert.ok(f.links.every((l) => l.value > 0 && Number.isSafeInteger(l.value)));
      assert.ok(f.balanced);
      // Nothing disappears: what came in minus what went out is what the accounts gained.
      const t = f.totals;
      const gained = t.income + t.refunds + t.movedIn - t.spending - t.fees - t.debt - t.invested - t.movedOut;
      assert.equal(gained, t.left);
      assert.equal(t.spent, t.spending + t.fees);
      // The last bar of the chart is the "Left over" of the page, and everything in it can be opened.
      const end = f.nodes.find((n) => n.id.startsWith('z:'));
      assert.deepEqual([end?.id, end?.value ?? 0], [t.left > 0 ? 'z:left' : t.left < 0 ? 'z:drawn' : undefined, Math.abs(t.left)]);
      const parents = new Map<string, number>();
      for (const l of f.links) if (l.target.startsWith('m:')) parents.set(l.target, (parents.get(l.target) ?? 0) + 1);
      assert.ok([...parents.values()].every((n) => n === 1), 'a merchant bar stands in one category');
      if (round < 5) for (const key of [...f.nodes.map((n) => n.id), ...f.links.map((l) => `${l.source}>${l.target}`)]) if (!key.includes('z:')) assert.ok(flowTransactions(db, query, key).length > 0, key);
    }
  }
});

test('a node and a link open exactly their transactions', () => {
  const db = memory();
  const a = addAccount(db, 'A');
  put(db, a, statement([['2026-05-02', 'INDOMARET', -300], ['2026-05-05', 'ALFAMART', -100], ['2026-05-06', 'TOKOPEDIA', -50], ['2026-06-06', 'INDOMARET', -50]]));
  assert.equal(flowTransactions(db, MAY, 'c:groceries').length, 2);
  assert.equal(flowTransactions(db, MAY, 'a:all>c:shopping').length, 1);
  assert.equal(flowTransactions(db, MAY, 'nothing').length, 0);
});

test('one correction covers past and future, and one-off changes stay one-off', () => {
  const db = memory();
  const a = addAccount(db, 'A');
  put(db, a, statement([['2026-05-02', 'QRIS TOKO REKAAN 001', -300], ['2026-05-09', 'QRIS TOKO REKAAN 002', -300]]));
  const key = all<{ k: string }>(db, 'SELECT DISTINCT merchant_key k FROM ledger');
  assert.equal(key.length, 1);
  run(db, 'INSERT INTO merchants (key, category_id) VALUES (?, ?)', key[0]!.k, 'health');
  put(db, a, statement([['2026-06-02', 'QRIS TOKO REKAAN 003', -300]]));
  assert.deepEqual(all<{ category: string }>(db, 'SELECT category FROM ledger').map((r) => r.category), ['health', 'health', 'health']);
  run(db, 'UPDATE transactions SET own_category = ? WHERE id = 1', 'food');
  assert.deepEqual(all<{ category: string }>(db, 'SELECT category FROM ledger ORDER BY id').map((r) => r.category), ['food', 'health', 'health']);
});

test('what kind of entry a description is', () => {
  const kind = (d: string, n = -1, card = false) => identify(d, n, card);
  assert.equal(kind('TRANSAKSI DEBIT TGL: 01/06 QR 014 00000.00INDOMARET CONTOH').key, 'INDOMARET');
  assert.equal(kind('Pembayaran QRIS | IDM_K123_CONTOH 10110 | 000111').key, 'INDOMARET');
  assert.equal(kind('BIAYA ADM').category, 'bank_fees');
  assert.equal(kind('TARIKAN ATM 01/06').category, 'cash');
  assert.equal(kind('LATE CHARGE', -1, true).category, 'card_interest');
  assert.equal(kind('Bunga', 1).category, 'interest');
  assert.equal(kind('PAYMENT TO FACILITY').category, 'loan');
  assert.equal(kind('GAJI JUNI CONTOH', 1).key, kind('GAJI JULI CONTOH', 1).key);
  assert.deepEqual(kind('CICILAN LAPTOP 03/12', -1, true).instalment, { no: 3, of: 12 });
  assert.equal(kind('TRANSAKSI DEBIT TGL: 03/12 TOKO').instalment, null);
  assert.equal(kind('Top Up E-Wallet | GOPAY | 1').hint, 'wallet');
});

test('the word dana and other top-ups are spending, only a real wallet top-up is not', () => {
  for (const d of ['Transfer Dana ke SITI CONTOH | BCA - 000', 'DANA KELUAR KE SITI CONTOH', 'TRSF E-BANKING DB SITI CONTOH DANA DARURAT', 'ISI ULANG PULSA TELKOMSEL 100000', 'TOP UP PULSA XL', 'TOP UP TOKEN LISTRIK PLN', 'TOP UP STEAM WALLET', 'TRANSFER KE SITI CONTOH TOP UP'])
    assert.notEqual(identify(d, -1).hint, 'wallet', d);
  for (const d of ['TOP UP DANA', 'Top Up E-Wallet | DANA | 1', 'TOP UP KE DANA 081200000000', 'TRANSFER KE DANA 081200000000', 'TRSF E-BANKING DB 0105/FTFVA/WS95000 39010/DANA', 'ISI ULANG E-WALLET', 'TOP UP GOPAY'])
    assert.equal(identify(d, -1).hint, 'wallet', d);
  assert.equal(identify('DANA KELUAR KE SITI CONTOH', -1).key, 'SITI CONTOH');
  const db = memory();
  put(db, addAccount(db, 'A'), statement([['2026-05-03', 'Transfer Dana ke SITI CONTOH | BCA - 000', -2000], ['2026-05-04', 'ISI ULANG PULSA TELKOMSEL', -100]]));
  const { spending, movedOut } = buildFlow(db, MAY).totals;
  assert.deepEqual([spending, movedOut], [210000, 0]);
});

test('a refund lands on its merchant, also when the merchant is unknown', () => {
  const db = memory();
  put(db, addAccount(db, 'A'), statement([['2026-05-02', 'SINAR REKAAN', -300], ['2026-05-08', 'REFUND SINAR REKAAN', 300], ['2026-05-02', 'TOKO REKAAN JAYA', -500], ['2026-05-05', 'REFUND TOKO REKAAN JAYA', 500],
    ['2026-05-02', 'QRIS KEDAI REKAAN', -100], ['2026-05-02', 'REVERSAL QRIS KEDAI REKAAN', 40], ['2026-05-09', 'TOP UP GOPAY', -70], ['2026-05-09', 'REVERSAL TOP UP GOPAY', 70], ['2026-05-10', 'BIAYA ADM', -5], ['2026-05-11', 'REVERSAL BIAYA ADM', 5]]));
  let f = buildFlow(db, MAY);
  assert.deepEqual([f.totals.spending, f.totals.income, f.totals.refunds, f.totals.fees, f.totals.movedOut, f.totals.movedIn], [6000, 0, 0, 0, 7000, 7000]);
  assert.deepEqual(imbalances(f), []);
  // More came back than was paid in this period: that is a refund, not income.
  const card = memory();
  put(card, addAccount(card, 'Card', 'credit'), statement([['2026-05-08', 'SINAR REKAAN', 300]]));
  f = buildFlow(card, MAY);
  assert.deepEqual([f.totals.income, f.totals.refunds], [0, 30000]);
});

test('importing the second side of a payment with a fee does not turn it into income and spending', () => {
  const db = memory();
  const bank = addAccount(db, 'Bank'), card = addAccount(db, 'Card', 'credit'), wallet = addAccount(db, 'Wallet', 'ewallet');
  put(db, bank, statement([['2026-05-10', 'PEMBAYARAN KARTU KREDIT', -2005000], ['2026-05-12', 'TOP UP GOPAY', -101000]]));
  put(db, card, statement([['2026-05-03', 'TOKOPEDIA', -2000000], ['2026-05-11', 'PAYMENT - TERIMA KASIH', 2000000]]));
  put(db, wallet, statement([['2026-05-14', 'ISI SALDO', 100000], ['2026-05-15', 'KOPI KENANGAN', -100000]]));
  const f = buildFlow(db, MAY);
  assert.deepEqual([f.totals.income, f.totals.spending, f.totals.fees, f.totals.movedOut], [0, 210000000, 600000, 0]);
  assert.deepEqual(statuses(db).map((s) => s.status), ['auto', 'auto']);
});

test('weak evidence is only suggested, and a card payment keeps its own meaning meanwhile', () => {
  const notes = memory();
  put(notes, addAccount(notes, 'A'), statement([['2026-05-10', 'TRANSFER KE SITI CONTOH BAYAR MAKAN', -100]]));
  put(notes, addAccount(notes, 'B'), statement([['2026-05-11', 'TRANSFER DARI JOKO REKAAN BAYAR MAKAN', 100]]));
  assert.deepEqual(statuses(notes).map((s) => s.status), ['suggested']);
  assert.equal(buildFlow(notes, MAY).totals.spending, 10000);

  const db = memory();
  const a = addAccount(db, 'A'), c = addAccount(db, 'Card', 'credit');
  put(db, a, statement([['2026-05-10', 'TRANSFER KE SITI CONTOH', -1000]]));
  put(db, c, statement([['2026-05-14', 'PAYMENT - TERIMA KASIH', 1000]]));
  const now = () => [statuses(db).map((s) => `${s.status} ${s.out_id ?? '-'}>${s.in_id ?? '-'}`).sort(), buildFlow(db, MAY).totals.spending, buildFlow(db, MAY).totals.income];
  assert.deepEqual(now(), [['auto ->2', 'suggested 1>2'], 100000, 0]);
  // Refusing the pair says nothing about the card payment itself.
  run(db, "UPDATE transfers SET status = 'rejected' WHERE status = 'suggested'");
  matchTransfers(db);
  assert.deepEqual(now(), [['auto ->2', 'rejected 1>2'], 100000, 0]);
});

test('a confirmed transfer between two people vouches for later ones between the same accounts and names', () => {
  const db = memory();
  const his = addAccount(db, 'His'), hers = addAccount(db, 'Hers'), other = addAccount(db, 'Other');
  const pay = (day: string, from: number, to: number, out: string, into: string, sent = 100, got = sent, later = day) => {
    put(db, from, statement([[`2026-05-${day}`, `TRANSFER KE ${out}`, -sent]]));
    put(db, to, statement([[`2026-05-${later}`, `TRANSFER DARI ${into}`, got]]));
  };
  const seen = () => all<{ s: string }>(db, `SELECT substr(o.date, 9) || ' ' || x.status s FROM transfers x JOIN transactions o ON o.id = x.out_id WHERE x.in_id IS NOT NULL ORDER BY o.date`).map((r) => r.s);
  pay('01', his, hers, 'SITI CONTOH', 'JOKO REKAAN');
  pay('04', his, hers, 'SITI CONTOH', 'JOKO REKAAN', 200);
  assert.deepEqual(seen(), ['01 suggested', '04 suggested']);
  run(db, "UPDATE transfers SET status = 'confirmed' WHERE out_id = 1");
  matchTransfers(db);
  assert.deepEqual(seen(), ['01 confirmed', '04 auto']);
  assert.equal(buildFlow(db, MAY).totals.spending, 0);

  pay('07', hers, his, 'JOKO REKAAN', 'SITI CONTOH', 300); // the other way
  pay('10', his, hers, 'UANG BULANAN SITI CONTOH', 'JOKO REKAAN BAYAR MAKAN', 400); // with notes
  pay('13', his, hers, 'SITI CONTOHAN', 'JOKO REKAAN', 500); // another name
  pay('16', his, other, 'SITI CONTOH', 'JOKO REKAAN', 600); // another account
  pay('19', his, hers, 'SITI CONTOH', 'JOKO REKAAN', 700, 700, '22'); // days apart
  pay('25', his, hers, 'SITI CONTOH', 'JOKO REKAAN', 50_000, 47_500); // another amount
  const rest = ['13 suggested', '16 suggested', '19 suggested', '25 suggested'];
  assert.deepEqual(seen(), ['01 confirmed', '04 auto', '07 auto', '10 auto', ...rest]);

  // Refusing one holds for that one. Taking the confirmation back ends it for all.
  run(db, "UPDATE transfers SET status = 'rejected' WHERE out_id = (SELECT id FROM transactions WHERE amount = -20000)");
  matchTransfers(db);
  assert.deepEqual(seen(), ['01 confirmed', '04 rejected', '07 auto', '10 auto', ...rest]);
  run(db, "DELETE FROM transfers WHERE status = 'confirmed'");
  matchTransfers(db);
  assert.deepEqual(seen(), ['01 suggested', '04 rejected', '07 suggested', '10 suggested', ...rest]);
});

test('a side confirmed alone vouches as soon as its other side is found', () => {
  const db = memory();
  const his = addAccount(db, 'His'), hers = addAccount(db, 'Hers');
  put(db, his, statement([['2026-05-01', 'TRANSFER KE SITI CONTOH', -100], ['2026-05-04', 'TRANSFER KE SITI CONTOH', -200]]));
  run(db, 'DELETE FROM transfers');
  run(db, "INSERT INTO transfers (out_id, in_id, status, kind, reason) VALUES (1, NULL, 'confirmed', 'own', 'You marked this as your own transfer')");
  put(db, hers, statement([['2026-05-01', 'TRANSFER DARI JOKO REKAAN', 100], ['2026-05-04', 'TRANSFER DARI JOKO REKAAN', 200]]));
  const first = statuses(db);
  assert.deepEqual(first.map((s) => [s.out_id, s.in_id, s.status]), [[1, 3, 'confirmed'], [2, 4, 'auto']]);
  matchTransfers(db);
  assert.deepEqual(statuses(db), first);
});

test('a confirmed transfer without names vouches for nothing', () => {
  const db = memory();
  const a = addAccount(db, 'A'), b = addAccount(db, 'B');
  for (const [day, amount] of [['01', 100], ['04', 200]] as const) {
    put(db, a, statement([[`2026-05-${day}`, 'TRSF E-BANKING DB', -amount]]));
    put(db, b, statement([[`2026-05-${day}`, 'TRSF E-BANKING CR', amount]]));
  }
  run(db, "UPDATE transfers SET status = 'confirmed' WHERE out_id = 1");
  matchTransfers(db);
  assert.deepEqual(statuses(db).map((s) => s.status).sort(), ['confirmed', 'suggested']);
});

test('a fee in a transfer note is not a bank fee', () => {
  assert.equal(identify('TRANSFER DARI PT REKAAN FEE DESAIN', 5).category, null);
  assert.equal(identify('TRANSFER KE JOKO REKAAN FEE DESAIN', -5).category, null);
  for (const d of ['BIAYA ADM', 'ADMIN FEE', 'TRANSFER FEE', 'ANNUAL FEE', 'FEE BI-FAST', 'E-STATEMENT FEE', "REKAAN FEE MEI'2026"]) assert.equal(identify(d, -5).category, 'bank_fees', d);
  // A card gives a waived fee back as a fee. Turning a purchase into instalments undoes it; that is no payment.
  assert.deepEqual([identify('WAIVER OF ACCOUNT FEE', 5, true).category, identify('NEW RETAIL PAYMENT PLAN', 5, true).hint, identify('PAYMENT - THANK YOU', 5, true).hint], ['bank_fees', 'refund', 'card-payment']);
});

test('the month a payment is for is not an instalment number', () => {
  const of = (d: string, date: string, card = false) => identify(d, -1, card, date).instalment?.of ?? null;
  assert.deepEqual([of('ANGSURAN KPR 05/26', '2026-05-11'), of('ANGSURAN KPR 04/26', '2026-05-02'), of('BELANJA TOKO REKAAN TGL 05/12', '2026-12-05', true)], [null, null, null]);
  assert.deepEqual([of('ANGSURAN MOTOR 05/36', '2026-05-11'), of('CICILAN LAPTOP 05/26', '2026-05-11'), of('ANGSURAN KE 5/26', '2026-05-11'), of('LAPTOP REKAAN 05/24', '2024-05-11', true)], [36, 26, 26, 24]);
});

test('corrections follow a merchant whose key changes with the rules', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'money-rules-')), 'a.db');
  let db = openDb(file);
  put(db, addAccount(db, 'A'), statement([['2026-05-10', 'QRIS SINAR REKAAN', -100], ['2026-05-11', 'QRIS SINAR REKAAN', -100], ['2026-05-12', 'QRIS BULAN REKAAN', -100]]));
  // An older set of rules gave other keys, two of them for what is one merchant now.
  run(db, "UPDATE transactions SET merchant_key = 'OLD SINAR' WHERE id < 3");
  run(db, "UPDATE transactions SET merchant_key = 'OLD BULAN' WHERE id = 3");
  run(db, "INSERT INTO merchants (key, name, category_id) VALUES ('OLD SINAR', 'Sinar', 'health'), ('OLD BULAN', NULL, 'food'), ('BULAN REKAAN', NULL, 'travel')");
  run(db, "INSERT INTO recurring_marks VALUES ('OLD SINAR', 'out', 'yes')");
  setSetting(db, 'rules', '0');
  db.close();
  db = openDb(file);
  assert.deepEqual(all<{ v: string }>(db, "SELECT merchant || ' ' || category AS v FROM ledger ORDER BY id").map((r) => r.v), ['Sinar health', 'Sinar health', 'Bulan Rekaan travel']);
  assert.equal(all(db, "SELECT 1 FROM recurring_marks WHERE merchant_key = 'SINAR REKAAN' AND verdict = 'yes'").length, 1);
  db.close();
  fs.rmSync(path.dirname(file), { recursive: true });
});

test('demo data fills every account and balances for every month', () => {
  const db = memory();
  assert.ok(isEmpty(db));
  seedDemo(db, '2026-06-15');
  assert.equal(listAccounts(db).length, 6);
  for (let m = 10; m <= 17; m++) {
    const month = `${2025 + Math.floor((m - 1) / 12)}-${String(((m - 1) % 12) + 1).padStart(2, '0')}`;
    const f = buildFlow(db, { from: `${month}-01`, to: `${month}-31` });
    assert.ok(f.links.length > 10 && f.balanced, month);
    assert.ok(f.totals.income > 0 && f.totals.spending > 0);
  }
  assert.equal(all(db, "SELECT 1 FROM imports WHERE status <> 'ok'").length, 0);
  // The demo is what a new user sees first: nearly everything has a category, and a little is left to try.
  const { spending, uncategorised } = buildFlow(db, { from: '2025-10-01', to: '2026-05-31' }).totals;
  assert.ok(uncategorised > 0 && uncategorised * 10 < spending, `${uncategorised} of ${spending}`);
});
