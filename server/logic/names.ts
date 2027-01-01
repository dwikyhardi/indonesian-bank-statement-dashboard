// One name for one shop, however a bank cuts or extends it. Only the name shown changes: the key, the printed text
// and every name the user gave stay as they are.
import { all, type Db } from '../db.ts';

const words = (s: string) => s.toUpperCase().split(' ').filter((w) => /[A-Z]{2}|\d/.test(w));
const startsWith = (long: string[], short: string[]) => short.length < long.length && short.every((w, i) => w === long[i]);

/** Runs after an import, after a rename and after the rules changed. People are left alone: two of them can differ in the last letters only. */
export function shareNames(db: Db): void {
  const shops = all<{ key: string; given: string | null; shown: string }>(db,
    `SELECT t.merchant_key AS key, m.name AS given, MIN(t.merchant) AS shown FROM transactions t LEFT JOIN merchants m ON m.key = t.merchant_key
     GROUP BY t.merchant_key HAVING MIN(COALESCE(t.hint, 'purchase') IN ('purchase','refund')) = 1 ORDER BY t.merchant_key`)
    .map((s) => ({ ...s, words: words(s.key) }));

  // The user shortened "KOPI CONTOH SUDIRMAN" to "Kopi Contoh", so other branches are Kopi Contoh too. One word says too little.
  const brands = shops.flatMap((s) => (s.given && words(s.given).length >= 2 && startsWith(s.words, words(s.given)) ? [{ name: s.given, words: words(s.given) }] : []))
    .sort((a, b) => a.words.length - b.words.length || (a.name < b.name ? -1 : 1));
  const brandOf = (w: string[]) => brands.find((b) => startsWith(w, b.words) || b.words.join(' ') === w.join(' '))?.name;

  // Words with another one after them were printed whole, so one of these at the end is not cut off. Nor is a unit number: 1A and 1AB are two places.
  const whole = new Set(shops.flatMap((s) => s.words.slice(0, -1)));
  const set = db.prepare('UPDATE transactions SET merchant = ? WHERE merchant_key = ? AND merchant <> ?');
  for (const s of shops) {
    if (s.given) continue;
    let name = brandOf(s.words);
    const end = s.words.at(-1) ?? '', before = s.words.slice(0, -1);
    if (!name && before.filter((w) => w.length >= 3).length >= 2 && !whole.has(end) && !/\d/.test(end)) {
      const longer = shops.filter((l) => l.words.length >= s.words.length && before.every((w, i) => w === l.words[i]) && l.words[before.length] !== end && l.words[before.length]!.startsWith(end))
        .sort((a, b) => b.key.length - a.key.length);
      // Two shops that both begin like this leave it open which one it is.
      const [full] = longer;
      if (full && longer.every((l) => full.key.startsWith(l.key))) name = full.given ?? brandOf(full.words) ?? full.shown;
    }
    if (name) set.run(name, s.key, name);
  }
}
