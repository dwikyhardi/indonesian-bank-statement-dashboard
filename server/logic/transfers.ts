import { diffDays, toDays } from '../../shared/dates.ts';
import { all, get, getSetting, run, type Db } from '../db.ts';
import { identify, TOPUP } from './merchants.ts';

interface Leg {
  id: number; account_id: number; type: string; institution: string; date: string; time: string | null;
  description: string; amount: number; hint: string | null; merchant_key: string;
}

/** A transfer fee the sending bank may fold into the amount: at most Rp10.000. */
const MAX_FEE = 10_000_00;

const COMMON = new Set(
  `TRANSFER TRSF BIFAST FAST BANK DANA MASUK DARI KELUAR REMITTANCE PAYMENT PEMBAYARAN BILLPAYMENT TAGIHAN KARTU KREDIT DEBIT CREDIT CARD CCARD TANGGAL EBANKING BANKING SWITCHING
   BIAYA FTSCY FTFVA TOPUP WALLET REKENING INDONESIA DIGITAL CENTRAL ASIA NIAGA MANDIRI PERSERO TBK VIRTUAL ACCOUNT ONLINE MOBILE LAIN UANG KIRIM REFERENSI REFF CATATAN BERITA FACILITY MUHAMMAD MOHAMMAD MOHAMAD
   BAYAR MAKAN MINUM SIANG MALAM KOPI JAJAN BELANJA BELI TITIP GANTI PATUNGAN ARISAN PINJAM PINJAMAN HUTANG UTANG CICILAN ANGSURAN SEWA KOST LISTRIK PULSA BULANAN TABUNGAN NABUNG DARURAT UNTUK BUAT TERIMA KASIH`.split(/\s+/));

const words = (s: string) => new Set((s.toUpperCase().match(/[A-Z]{4,}/g) ?? []).filter((w) => !COMMON.has(w)));
/** Keys that name no one. */
const NOBODY = new Set(['TRANSFER', 'UNKNOWN', 'CASH DEPOSIT', 'CASH WITHDRAWAL']);
/** Whole words only, so ANI is not found in DANI. */
const phrase = (s: string) => ` ${s.toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim()} `;
const CAN_SEND = new Set(['transfer', 'card-payment', 'wallet', 'cash', null]);
const CAN_RECEIVE = new Set(['transfer', 'card-payment', 'cash', 'refund', null]);
/** Says by itself that it is a top-up, a card payment or a move to or from a pocket, so it never counts, with or without its other side. */
const recognised = (l: Leg) => l.hint === 'pocket' || l.hint === 'wallet' || l.hint === 'card-payment' || (l.type === 'ewallet' && l.amount > 0 && TOPUP.test(l.description));

/**
 * Rebuilds every pairing the user has not decided on. Confirmed and rejected pairs stay as they are.
 *
 * auto       strong evidence, already left out of income and spending; the user can undo it
 * suggested  plausible only, still counted normally until the user confirms it
 */
export function matchTransfers(db: Db): void {
  run(db, "DELETE FROM transfers WHERE status IN ('auto','suggested')");
  moveCash(db);
  // A pocket is inside its own account, so no other account can hold the other side. A pair confirmed before the app
  // knew that comes apart: the other side keeps the user's answer, and can still find the side it belongs to.
  for (const [pocket, other] of [['in_id', 'out_id'], ['out_id', 'in_id']])
    run(db, `UPDATE transfers SET ${pocket} = NULL, reason = 'You decided this; the other side was a move to or from a pocket'
      WHERE status = 'confirmed' AND ${other} IS NOT NULL AND ${pocket} IN (SELECT id FROM transactions WHERE hint = 'pocket')`);
  // A withdrawal and the cash it became are paired already, and with nothing else.
  const legs = all<Leg>(db,
    `SELECT t.id, t.account_id, a.type, a.institution, t.date, t.time, t.description, t.amount, t.hint, t.merchant_key
     FROM transactions t JOIN accounts a ON a.id = t.account_id
     WHERE NOT EXISTS (SELECT 1 FROM transfers x WHERE x.status = 'confirmed' AND (x.out_id = t.id OR x.in_id = t.id) AND x.out_id IS NOT NULL AND x.in_id IS NOT NULL)
       AND t.cash_from IS NULL AND NOT EXISTS (SELECT 1 FROM transactions m WHERE m.cash_from = t.id)
     ORDER BY t.date, t.id`);
  const half = new Map<number, number>(); // confirmed one-sided: leg id → transfer id
  for (const x of all<{ id: number; leg: number }>(db, "SELECT id, COALESCE(out_id, in_id) AS leg FROM transfers WHERE status = 'confirmed' AND (out_id IS NULL OR in_id IS NULL)")) half.set(x.leg, x.id);
  const refused = new Set(all<{ k: string }>(db, "SELECT COALESCE(out_id,'') || '>' || COALESCE(in_id,'') AS k FROM transfers WHERE status = 'rejected'").map((r) => r.k));

  const ins = legs.filter((l) => l.amount > 0 && CAN_RECEIVE.has(l.hint));
  const byAmount = new Map<number, Leg[]>();
  for (const l of ins) byAmount.set(l.amount, [...(byAmount.get(l.amount) ?? []), l]);
  const amounts = [...byAmount.keys()].sort((a, b) => a - b);
  const text = new Map(legs.map((l) => [l.id, words(l.description)]));
  const name = new Map(legs.map((l) => [l.id, [...words(l.merchant_key)][0] ?? '']));
  // The name comes first in what the bank prints about the other side. Words further on can be a note.
  const sameParty = (a: Leg, b: Leg) => text.get(b.id)!.has(name.get(a.id)!) || text.get(a.id)!.has(name.get(b.id)!);

  // Two people never share a name, so between them the user's own answer is the proof: a confirmed pair vouches for
  // later ones between the same accounts, in both directions, when each side names the same person again.
  const agreed = Map.groupBy(all<{ a: number; a_key: string; b: number; b_key: string }>(db,
    `WITH pair AS (SELECT o.account_id a, o.merchant_key a_key, i.account_id b, i.merchant_key b_key
       FROM transfers x JOIN transactions o ON o.id = x.out_id JOIN transactions i ON i.id = x.in_id WHERE x.status = 'confirmed' AND x.kind = 'own')
     SELECT * FROM pair UNION SELECT b, b_key, a, a_key FROM pair`)
    .filter((p) => [p.a_key, p.b_key].every((k) => words(k).size && !NOBODY.has(k))), (p) => `${p.a}>${p.b}`);
  // A note can stand before or after the name, so the name is looked for in the whole text.
  const says = (l: Leg, key: string) => phrase(`${l.description} ${l.merchant_key}`).includes(phrase(key));
  const vouched = (out: Leg, into: Leg) => !!agreed.get(`${out.account_id}>${into.account_id}`)?.some((p) => says(out, p.a_key) && says(into, p.b_key));

  interface Candidate { out: Leg; in: Leg; rank: number; distance: number; kind: 'own' | 'card' | 'wallet'; reason: string }
  const found: Candidate[] = [];
  for (const out of legs) {
    if (out.amount > 0 || !CAN_SEND.has(out.hint)) continue;
    const total = -out.amount;
    const options = [...(byAmount.get(total) ?? [])];
    for (const a of amounts) if (a < total && total - a <= MAX_FEE && a > MAX_FEE) options.push(...byAmount.get(a)!);
    for (const into of options) {
      if (into.account_id === out.account_id || refused.has(`${out.id}>${into.id}`)) continue;
      const days = diffDays(into.date, out.date);
      const exact = into.amount === total;
      const toCard = into.type === 'credit';
      if (days < (toCard ? -2 : -1) || days > (toCard ? 5 : 3)) continue;
      const named = sameParty(out, into);
      const both = out.hint !== null && into.hint !== null;
      const near = Math.abs(days) <= 1;
      let rank: number, reason: string;
      if (toCard) {
        if (into.hint !== 'card-payment') continue;
        rank = out.hint === 'card-payment' ? (exact ? 0 : 2) : exact ? 3 : 4;
        reason = 'Same amount paid to this card';
      } else if (out.hint === 'card-payment') continue;
      else if (out.hint === 'wallet') {
        if (into.type !== 'ewallet') continue;
        rank = exact && near ? 0 : recognised(into) ? 2 : 3;
        reason = 'Wallet top-up with the same amount';
      } else if (into.hint === 'refund' && !(named && exact)) continue;
      else if (named) {
        rank = exact && near && into.hint !== 'refund' ? 0 : 3;
        reason = 'Same amount, and both entries name the same person';
      } else if (exact && near && into.hint !== 'refund' && vouched(out, into)) {
        rank = 1;
        reason = 'Same amount, and you confirmed a transfer between these two before';
      } else {
        rank = both && exact ? 3 : 5;
        reason = 'Same amount around the same day';
        if (!exact && !both) continue;
      }
      if (!exact) reason += ', less a small fee';
      const clock = out.time && into.time && days === 0 ? Math.abs(minutes(out.time) - minutes(into.time)) / 1440 : 0.5;
      found.push({ out, in: into, rank, distance: Math.abs(days) + clock, kind: toCard ? 'card' : into.type === 'ewallet' && out.hint === 'wallet' ? 'wallet' : 'own', reason });
    }
  }
  found.sort((a, b) => a.rank - b.rank || a.distance - b.distance || a.out.id - b.out.id || a.in.id - b.in.id);

  const add = db.prepare('INSERT INTO transfers (out_id, in_id, status, kind, reason) VALUES (?, ?, ?, ?, ?)');
  let joined = false;
  const used = new Set<number>();
  const settled = new Set<number>(); // sides of a pair that is applied
  const ownNames = new Set(all<{ k: string }>(db,
    `SELECT DISTINCT t.merchant_key AS k FROM transfers x JOIN transactions t ON t.id IN (x.out_id, x.in_id) WHERE x.status = 'confirmed' AND x.kind = 'own'`).map((r) => r.k));
  for (const c of found) {
    if (used.has(c.out.id) || used.has(c.in.id)) continue;
    const known = half.get(c.out.id) ?? half.get(c.in.id);
    // The user already said that one side is an own transfer, so the other side needs less proof.
    const strong = c.rank <= (known === undefined ? 2 : 3);
    if (known !== undefined) {
      // The other side of a transfer the user already confirmed has now been imported.
      if (!strong || (half.has(c.out.id) && half.has(c.in.id))) continue;
      run(db, 'UPDATE transfers SET out_id = ?, in_id = ?, kind = ?, reason = ? WHERE id = ?', c.out.id, c.in.id, c.kind, c.reason, known);
      joined = true;
      half.delete(c.out.id);
      half.delete(c.in.id);
    } else add.run(c.out.id, c.in.id, strong ? 'auto' : 'suggested', c.kind, c.reason);
    used.add(c.out.id).add(c.in.id);
    if (strong) settled.add(c.out.id).add(c.in.id);
    if (strong && c.kind === 'own') for (const l of [c.out, c.in]) if (words(l.merchant_key).size) ownNames.add(l.merchant_key);
  }
  // A pair completed just now vouches for others too. It has both sides from here on, so this ends.
  if (joined) return matchTransfers(db);
  for (const k of NOBODY) ownNames.delete(k);

  // One-sided: the other account is not imported, but this is still not income or spending.
  // "Not a transfer" was said about both halves of a pair, so neither half comes back here alone. Only
  // when a card payment or top-up was offered with something unrelated does it keep its own meaning.
  const leg = new Map(legs.map((l) => [l.id, l]));
  const counted = new Set<number>();
  for (const x of all<{ out_id: number | null; in_id: number | null }>(db, "SELECT out_id, in_id FROM transfers WHERE status = 'rejected'")) {
    const sides = [x.out_id, x.in_id].flatMap((id) => (id !== null && leg.get(id)) || []);
    const clear = sides.filter(recognised);
    for (const l of sides) if (sides.length === 1 || clear.length !== 1 || l !== clear[0]) counted.add(l.id);
  }
  for (const l of legs) {
    if (settled.has(l.id) || half.has(l.id) || counted.has(l.id)) continue;
    const [o, i] = l.amount < 0 ? [l.id, null] : [null, l.id];
    if (l.hint === 'pocket') add.run(o, i, 'auto', 'own', l.amount < 0 ? 'Into a pocket of this account' : 'Out of a pocket of this account');
    else if (l.hint === 'wallet') add.run(o, i, 'auto', 'wallet', l.amount < 0 ? 'Wallet top-up; that wallet is not imported' : 'Wallet top-up that was returned');
    else if (l.hint === 'card-payment') add.run(o, i, 'auto', 'card', l.amount < 0 ? 'Card payment; the matching card entry is not imported' : l.type === 'credit' ? 'Card payment from an account that is not imported' : 'Card payment that was returned');
    else if (l.hint === 'transfer' && !used.has(l.id) && ownNames.has(l.merchant_key)) add.run(o, i, 'suggested', 'own', 'Names the same person as your other own transfers');
  }
}

/**
 * From `cash_since` on, money taken out at an ATM goes into the cash account (`cash_account`), and a cash
 * deposit comes out of it. It counts as spending once it is spent there, not when it is taken out.
 */
const NOT_CASH = 'You said this is not cash in your cash account';
function moveCash(db: Db) {
  const setting = getSetting(db, 'cash_account'), since = getSetting(db, 'cash_since');
  const cash = setting && since ? get<{ id: number }>(db, 'SELECT id FROM accounts a WHERE id = ? AND NOT EXISTS (SELECT 1 FROM imports i WHERE i.account_id = a.id)', Number(setting)) : undefined;
  // A new account could get the number of the one that is gone.
  if (setting && !cash) run(db, "DELETE FROM settings WHERE key IN ('cash_account','cash_since')");
  const mirror = 'SELECT id FROM transactions WHERE cash_from IS NOT NULL';
  // "Not a transfer" about such cash: the withdrawal stays alone, counts as spending and gets no cash again.
  for (const side of ['out_id', 'in_id']) run(db, `UPDATE transfers SET ${side} = NULL, reason = ? WHERE status = 'rejected' AND ${side} IN (${mirror})`, NOT_CASH);
  run(db, `DELETE FROM transfers WHERE (out_id IS NULL OR in_id IS NULL) AND COALESCE(out_id, in_id) IN (${mirror})`);
  // Not when the user gave the withdrawal a category or split it, paired it with another account, or said that it is spending.
  const wanted = cash ? all<{ id: number; date: string; time: string | null; amount: number; name: string }>(db,
    `SELECT t.id, t.date, t.time, t.amount, a.name FROM transactions t JOIN accounts a ON a.id = t.account_id
     WHERE t.hint = 'cash' AND t.cash_from IS NULL AND t.account_id <> ? AND t.date >= ?
       AND t.own_category IS NULL AND NOT EXISTS (SELECT 1 FROM parts p WHERE p.transaction_id = t.id)
       AND NOT EXISTS (SELECT 1 FROM transfers x LEFT JOIN transactions o ON o.id = IIF(x.out_id = t.id, x.in_id, x.out_id)
         WHERE t.id IN (x.out_id, x.in_id) AND (x.status = 'rejected' AND x.reason = ? OR x.status = 'confirmed' AND o.id IS NOT NULL AND o.cash_from IS NULL))`, cash.id, since!, NOT_CASH) : [];
  const keep = new Map(wanted.map((w) => [w.id, w]));
  const have = new Map<number, number>();
  const gone: number[] = [];
  for (const m of all<{ id: number; cash_from: number; account_id: number; amount: number }>(db, 'SELECT id, cash_from, account_id, amount FROM transactions WHERE cash_from IS NOT NULL')) {
    const w = keep.get(m.cash_from);
    if (w && m.account_id === cash?.id && w.amount < 0 === m.amount > 0) {
      have.set(w.id, m.id);
      // A typed withdrawal can change, and a statement can give it another day or amount.
      run(db, 'UPDATE transactions SET date = ?, time = ?, amount = ? WHERE id = ?', w.date, w.time, -w.amount, m.id);
    } else gone.push(m.id);
  }
  // What the user confirmed stays with the withdrawal; deleting the cash first would take the decision along.
  for (const side of ['out_id', 'in_id']) run(db, `UPDATE transfers SET ${side} = NULL WHERE ${side} IN (SELECT value FROM json_each(?))`, JSON.stringify(gone));
  run(db, 'DELETE FROM transactions WHERE id IN (SELECT value FROM json_each(?))', JSON.stringify(gone));
  for (const w of wanted) {
    let m = have.get(w.id);
    if (m === undefined) {
      const text = `Cash ${w.amount < 0 ? 'from' : 'to'} ${w.name}`, who = identify(text, -w.amount);
      m = Number(run(db, 'INSERT INTO transactions (account_id, date, time, description, canonical, amount, merchant_key, merchant, auto_category, hint, cash_from) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
        cash!.id, w.date, w.time, text, text.toLowerCase().replace(/[^a-z0-9]/g, ''), -w.amount, who.key, who.name, who.category, who.hint, w.id).lastInsertRowid);
    }
    const [o, i] = w.amount < 0 ? [w.id, m] : [m, w.id];
    if (get(db, "SELECT 1 FROM transfers WHERE status = 'confirmed' AND out_id = ? AND in_id = ?", o, i)) continue;
    // "It is my own transfer" said about the withdrawal alone: this cash is its other side.
    if (!run(db, "UPDATE transfers SET out_id = ?, in_id = ? WHERE status = 'confirmed' AND COALESCE(out_id, in_id) = ? AND (out_id IS NULL OR in_id IS NULL)", o, i, w.id).changes)
      run(db, "INSERT INTO transfers (out_id, in_id, status, kind, reason) VALUES (?, ?, 'auto', 'own', ?)", o, i, w.amount < 0 ? 'Cash into your cash account' : 'Cash from your cash account');
  }
}

const minutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
export const transferSpan = (a: string, b: string) => toDays(b) - toDays(a);
