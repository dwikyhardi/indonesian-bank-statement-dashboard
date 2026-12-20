import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addMonths, isISO, parseDate, todayJakarta } from '../shared/dates.ts';
import { formatIDR, mulDiv, parseAmount, parseInput, sum } from '../shared/money.ts';

test('amounts parse exactly in both number styles', () => {
  const v = (t: string, d: '.' | ',') => parseAmount(t, d)?.value ?? null;
  assert.equal(v('1.234.567,89', ','), 123456789);
  assert.equal(v('1,234,567.89', '.'), 123456789);
  assert.equal(v('1234567.8', '.'), 123456780);
  assert.equal(v('Rp 1.500.000', ','), 150000000);
  assert.equal(v('- 50.000,00', ','), -5000000);
  assert.equal(v('\u2212Rp50.000', ','), -5000000);
  assert.equal(v('(1,000.00)', '.'), -100000);
  assert.equal(v('1,000.00-', '.'), -100000);
  assert.equal(v('0.07', '.'), 7);
  assert.deepEqual(parseAmount('250.000CR', ','), { value: 25000000, mark: 'in' });
  assert.deepEqual(parseAmount('250,000.00 DB', '.'), { value: 25000000, mark: 'out' });
});

test('a number that fits the other style is refused, not guessed', () => {
  assert.equal(parseAmount('999.999', '.'), null);
  assert.equal(parseAmount('1.234,56', '.'), null);
  assert.equal(parseAmount('1,23,456.00', '.'), null);
  assert.equal(parseAmount('12a4', '.'), null);
  assert.equal(parseAmount('', '.'), null);
  assert.equal(parseAmount('99999999999999999999', '.'), null);
  assert.equal(parseAmount('999.999', ',')?.value, 99999900);
});

test('formatting and typed input', () => {
  assert.equal(formatIDR(123456789), 'Rp1.234.567,89');
  assert.equal(formatIDR(-150000000), '\u2212Rp1.500.000');
  assert.equal(formatIDR(5), 'Rp0,05');
  assert.equal(formatIDR(100, { sign: true }), '+Rp1');
  assert.equal(parseInput('1.500.000,50'), 150000050);
  assert.equal(parseInput('abc'), null);
});

test('sums stay whole numbers and refuse unsafe sizes', () => {
  assert.equal(sum(Array(10).fill(10)), 100);
  assert.throws(() => sum([Number.MAX_SAFE_INTEGER, 1]));
  assert.throws(() => sum([0.1]));
  assert.equal(mulDiv(1_000_000_000_00, 175, 10_000), 1_750_000_000);
  assert.equal(mulDiv(3, 1, 2), 2);
  assert.equal(mulDiv(-3, 1, 2), -2);
  assert.equal(mulDiv(9_000_000_000_000_00, 175, 10_000), 15_750_000_000_000);
});

test('dates: Indonesian and English months, orders and bad days', () => {
  assert.equal(parseDate('17 Agu 2026', 'DMY')?.date, '2026-08-17');
  assert.equal(parseDate('17 AGUSTUS 2026 09:15', 'DMY')?.rest, '09:15');
  assert.equal(parseDate('01 Des 2025', 'DMY')?.date, '2025-12-01');
  assert.equal(parseDate('05/04/26', 'DMY')?.date, '2026-04-05');
  assert.equal(parseDate('05/04/2026', 'MDY')?.date, '2026-05-04');
  assert.equal(parseDate('20260405', 'YMD')?.date, '2026-04-05');
  assert.equal(parseDate('31/02/2026', 'DMY'), null);
  assert.equal(parseDate('12 Foo 2026', 'DMY'), null);
  assert.equal(parseDate('SALDO', 'DMY'), null);
});

test('dates without a year belong to the statement, also over New Year', () => {
  assert.equal(parseDate('28/12', 'DM', '2026-01-15')?.date, '2025-12-28');
  assert.equal(parseDate('03/01', 'DM', '2026-01-15')?.date, '2026-01-03');
  assert.equal(parseDate('28/12', 'DM', '2025-12-31')?.date, '2025-12-28');
  assert.equal(parseDate('28/12', 'DM'), null);
});

test('month steps clamp, and today follows Jakarta', () => {
  assert.equal(addMonths('2026-01-31', 1), '2026-02-28');
  assert.equal(addMonths('2026-02-28', 1, 31), '2026-03-31');
  assert.equal(addMonths('2026-01-15', -1), '2025-12-15');
  assert.equal(todayJakarta(new Date('2026-06-30T17:30:00Z')), '2026-07-01');
  assert.ok(isISO('2026-02-28') && !isISO('2026-02-29') && !isISO('x'));
});

test('a long run of spaces does not freeze the app', () => {
  const start = performance.now();
  assert.equal(parseAmount(`1${' '.repeat(300_000)}x`, ','), null);
  assert.ok(performance.now() - start < 1000);
  assert.deepEqual([parseAmount('1.234 CR', ',')!.mark, parseAmount('1.234,50DB', ',')!.mark], ['in', 'out']);
});
