// Eight months of made-up money. Everything goes through the real importer, so what demo mode
// shows is what the app does. No bank, person or account here exists.
import { addDays, addMonths, daysInMonth, monthEnd, type ISODate } from '../shared/dates.ts';
import { commitImport } from './import/commit.ts';
import { reconcile } from './import/statement.ts';
import type { StatementRow } from './import/types.ts';
import { remember } from './input.ts';
import { identify } from './logic/merchants.ts';
import { all, run, setSetting, tx, type Db } from './db.ts';

const RP = 100;
type Draft = [day: number, text: string, rupiah: number];

/** Small seeded generator: the same demo every time. */
function random(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function seedDemo(db: Db, today: ISODate): void {
  const rnd = random(20260101);
  const between = (a: number, b: number, round = 500) => Math.round((a + rnd() * (b - a)) / round) * round;
  const pick = <T>(list: T[]): T => list[Math.floor(rnd() * list.length)]!;
  const account = (name: string, institution: string, type: string, last4: string | null) =>
    Number(run(db, 'INSERT INTO accounts (name, institution, type, last4) VALUES (?, ?, ?, ?)', name, institution, type, last4).lastInsertRowid);

  const bank = account('Main account', 'Bank Contoh', 'bank', '0001');
  const savings = account('Rainy day savings', 'Bank Contoh', 'savings', '0002');
  const wallet = account('KoinKita wallet', 'KoinKita', 'ewallet', '0003');
  const card = account('Contoh credit card', 'Bank Contoh', 'credit', '0004');
  const loan = account('Motorbike loan', 'Kredit Contoh', 'loan', null);
  const gold = account('Gold savings', '', 'asset', null);

  const balance = new Map([[bank, 8_450_000 * RP], [savings, 21_000_000 * RP], [wallet, 185_000 * RP], [card, -3_100_000 * RP]]);
  const lastMonth = addMonths(`${today.slice(0, 7)}-01`, -1);
  const first = addMonths(lastMonth, -7);
  let cardBill = 3_100_000;

  for (let n = 0; n < 8; n++) {
    const start = addMonths(first, n);
    const days = daysInMonth(+start.slice(0, 4), +start.slice(5, 7));
    const rows = new Map<number, Draft[]>([[bank, []], [savings, []], [wallet, []], [card, []]]);
    const b = rows.get(bank)!, s = rows.get(savings)!, w = rows.get(wallet)!, c = rows.get(card)!;

    b.push([25, 'TRSF MASUK GAJI PT CONTOH MAJU', 14_500_000]);
    if (n === 3) b.push([12, 'TRSF MASUK THR PT CONTOH MAJU', 14_500_000]);
    if (n % 3 === 1) b.push([9, 'TRANSFER DARI STUDIO REKAAN PROYEK DESAIN', between(1_500_000, 3_500_000, 50_000)]);
    b.push([1, 'TRANSFER KE KOST MELATI CONTOH', -2_750_000], [5, 'ANGSURAN KREDIT CONTOH MOTOR', -985_000], [6, 'PLN TOKEN LISTRIK', -between(280_000, 420_000, 10_000)],
      [7, 'INDIHOME', -385_000], [8, 'BPJS KESEHATAN', -150_000], [10, 'BIBIT REKSA DANA', -1_000_000], [2, 'TRANSFER KE IBU CONTOH', -1_500_000], [days, 'BIAYA ADMIN BULANAN', -15_000], [days, 'PAJAK BUNGA', -1_120], [days, 'BUNGA TABUNGAN', 5_600]);
    const save = n === 5 ? 500_000 : 2_000_000;
    b.push([26, 'TRANSFER KE BUDI REKAAN TABUNGAN', -save]);
    s.push([26, 'TRANSFER DARI BUDI REKAAN', save], [days, 'BUNGA TABUNGAN', between(42_000, 61_000, 100)]);
    // Two entries that may belong together: the app asks instead of deciding.
    if (n >= 6) {
      b.push([21, 'TRANSFER KE REKENING CONTOH', -600_000]);
      s.push([21, 'TRANSFER DARI SARI REKAAN', 600_000]);
    }
    if (n === 5) {
      s.push([18, 'TRANSFER KE BUDI REKAAN SERVIS MOTOR', -3_000_000]);
      b.push([18, 'TRANSFER DARI BUDI REKAAN SERVIS MOTOR', 3_000_000], [19, 'BENGKEL REKAAN JAYA', -2_940_000]);
    }
    b.push([15, 'PEMBAYARAN KARTU KREDIT CONTOH', -cardBill]);
    c.push([15, 'PEMBAYARAN DITERIMA TERIMA KASIH', cardBill]);
    b.push([pick([11, 13, 20]), 'TARIKAN ATM', -between(200_000, 500_000, 100_000)]);
    for (const d of [3, 14, 23]) {
      const top = between(200_000, 400_000, 50_000);
      b.push([d, 'TOP UP DANA KOINKITA', -(top + 1_000)]);
      w.push([d, 'ISI SALDO DARI BANK CONTOH', top]);
    }
    for (let i = 0; i < 9; i++) b.push([1 + Math.floor(rnd() * days), `QRIS ${pick(['INDOMARET', 'ALFAMART', 'WARUNG REKAAN BU TINI', 'SUPERINDO', 'APOTEK CONTOH SEHAT', 'PASAR SEGAR CONTOH'])}`, -between(18_000, 210_000)]);
    let left = 185_000 + 550_000;
    for (let i = 0; i < 17; i++) {
      const spend = between(12_000, 58_000);
      if (left - spend < 20_000) break;
      left -= spend;
      w.push([2 + Math.floor((i / 17) * (days - 2)), pick(['GOJEK GORIDE', 'GRAB CAR', 'KOPI KENANGAN', 'WARTEG REKAAN BAHARI', 'MRT JAKARTA', 'PARKIR MAL CONTOH', 'KEDAI REKAAN SENJA']), -spend]);
    }

    const buys: Draft[] = [
      [4, 'NETFLIX.COM', n < 5 ? -153_000 : -186_000], [9, 'SPOTIFY PREMIUM', -59_900], [12, 'GOOGLE ONE', -26_900], [17, 'STUDIO KEBUGARAN REKAAN', -350_000], [21, 'PERTAMINA SPBU', -between(60_000, 140_000, 5_000)],
      [11, `CICILAN LAPTOP TOKO REKAAN ${n + 3}/12`, -892_000],
    ];
    if (n < 4) buys.push([19, 'VIDIO PREMIER', -49_000]);
    for (let i = 0; i < 8; i++) buys.push([1 + Math.floor(rnd() * days), pick(['TOKOPEDIA', 'SHOPEE', 'SUPERINDO', 'SOLARIA', 'CINEMA XXI', 'GRAMEDIA', 'UNIQLO', 'RESTORAN REKAAN LAUT', 'RUANG REKAAN KREATIF']), -between(55_000, 620_000, 1_000)]);
    if (n === 2) buys.push([13, 'TRAVELOKA', -2_340_000], [20, 'HOTEL REKAAN PANTAI', -1_450_000]);
    if (n === 4) buys.push([16, 'UNIQLO', -499_000], [22, 'REFUND UNIQLO', 499_000]);
    if (n === 6) buys.push([27, 'LATE CHARGE', -100_000]);
    // Two coffees for the same price on the same day are two coffees.
    buys.push([18, 'STARBUCKS', -58_000], [18, 'STARBUCKS', -58_000]);
    c.push(...buys);
    cardBill = n === 2 ? 3_000_000 : Math.round(-buys.reduce((t, x) => t + x[2], 0) / 1000) * 1000;

    for (const [id, list] of rows) {
      const opening = balance.get(id)!;
      let at = opening;
      const statement: StatementRow[] = list.map((r, i) => ({ r, i })).sort((x, y) => x.r[0] - y.r[0] || x.i - y.i).map(({ r: [day, text, rupiah] }, i) => {
        at += rupiah * RP;
        return { date: addDays(start, Math.min(day, days) - 1), time: null, description: text, amount: rupiah * RP, balance: at, src: `line ${i + 5}` };
      });
      balance.set(id, at);
      commitImport(db, {
        accountId: id, layout: 'Demo statement', kind: 'csv', fileHash: `demo-${id}-${n}`, choices: {},
        statement: { periodStart: start, periodEnd: monthEnd(start), rows: statement, skipped: [], reconciliation: reconcile(statement, opening, at) },
      });
    }
  }

  tx(db, () => {
    const end = monthEnd(lastMonth);
    for (let n = 0; n < 8; n++) run(db, 'INSERT INTO balances VALUES (?, ?, ?)', loan, monthEnd(addMonths(first, n)), -(16_200_000 - n * 820_000) * RP);
    run(db, 'INSERT INTO balances VALUES (?, ?, ?)', gold, addDays(first, -1), 9_800_000 * RP);
    run(db, 'INSERT INTO balances VALUES (?, ?, ?)', gold, end, 11_350_000 * RP);
    run(db, 'INSERT INTO debt_terms VALUES (?, 175, ?, 500, ?)', card, 'month', 50_000 * RP);
    run(db, 'INSERT INTO debt_terms VALUES (?, 1450, ?, 0, ?)', loan, 'year', 985_000 * RP);
    for (const [id, v] of [['food', 1_500_000], ['groceries', 1_200_000], ['shopping', 1_500_000], ['transport', 700_000], ['entertainment', 300_000]] as const) run(db, 'INSERT INTO budgets VALUES (?, ?)', id, v * RP);
    run(db, 'INSERT INTO planned (name, amount, cadence, next_date) VALUES (?, ?, ?, ?)', 'Vehicle tax', -420_000 * RP, 'once', addDays(end, 38));
    run(db, 'INSERT INTO goals VALUES (?, ?, ?, ?), (?, ?, ?, ?)', savings, 'Emergency fund', 50_000_000 * RP, monthEnd(addMonths(end, 13)), gold, 'House deposit', 40_000_000 * RP, monthEnd(addMonths(end, 25)));
    // Someone who has used the app for a while: what the rules cannot know is sorted, and two names are left to try it on.
    for (const [text, category] of [['TRANSFER KE KOST MELATI CONTOH', 'housing'], ['TRANSFER KE IBU CONTOH', 'family'], ['STUDIO KEBUGARAN REKAAN', 'care'], ['QRIS PASAR SEGAR CONTOH', 'groceries']] as const) remember(db, identify(text, -1).key, category);
    remember(db, identify('ANGSURAN KREDIT CONTOH MOTOR', -1).key, 'loan', loan);
    setSetting(db, 'demo', '1');
  });
}

export const isEmpty = (db: Db) => all(db, 'SELECT 1 FROM accounts LIMIT 1').length === 0;
