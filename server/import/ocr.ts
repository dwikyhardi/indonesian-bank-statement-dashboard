// Reads pictures of pages with the system's own `tesseract` program. Nothing is written to disk,
// nothing is sent anywhere, and what it reads is never trusted without the balance check.
import { spawn, type ChildProcess } from 'node:child_process';
import type { PdfItem } from './types.ts';

/** Helper programs still at work. They never outlive the app. */
const running = new Set<ChildProcess>();
export function track<T extends ChildProcess>(child: T): T {
  running.add(child);
  child.once('close', () => running.delete(child));
  return child;
}
process.on('exit', () => running.forEach((c) => c.kill('SIGKILL')));

export const MAX_SCANS = 40;
const PAGE_TIMEOUT_MS = 60_000;
const MAX_TSV = 8 * 1024 * 1024;
/** Words below this confidence are marked for the user to check. */
const SURE = 80;
/** The second reading only counts where it is fairly sure. */
const ADD = 70;

/**
 * One page picture in, Tesseract's word tables out. Rejects with code "ENOENT" when it is not
 * installed. The page is read twice: as loose text (11), which finds print in boxes and headings,
 * and as one column (4), which finds single letters such as a D or K column and follows tilted lines.
 */
export async function ocrPage(picture: Uint8Array): Promise<string[]> {
  return [await ocr(picture, '11'), await ocr(picture, '4')];
}

function ocr(picture: Uint8Array, mode: string): Promise<string> {
  const args = ['stdin', 'stdout', '--dpi', '300', '--oem', '1', '--psm', mode, '-l', 'eng', '-c', 'tessedit_create_tsv=1'];
  return new Promise((resolve, reject) => {
    const { PATH, TESSDATA_PREFIX } = process.env;
    const child = track(spawn('tesseract', args, {
      stdio: ['pipe', 'pipe', 'ignore'],
      env: { PATH, OMP_THREAD_LIMIT: '1', LC_ALL: 'C', ...(TESSDATA_PREFIX ? { TESSDATA_PREFIX } : {}) },
    }));
    const parts: Buffer[] = [];
    let size = 0;
    const stop = (code: string) => {
      clearTimeout(timer);
      child.kill('SIGKILL');
      reject(Object.assign(new Error('OCR failed'), { code }));
    };
    const timer = setTimeout(() => stop('timeout'), PAGE_TIMEOUT_MS);
    child.once('error', (e: NodeJS.ErrnoException) => stop(e.code ?? 'failed'));
    child.stdout.on('data', (d: Buffer) => ((size += d.length) > MAX_TSV ? stop('failed') : parts.push(d)));
    child.once('close', (code) => {
      if (code !== 0) return stop('failed');
      clearTimeout(timer);
      resolve(Buffer.concat(parts).toString('utf8'));
    });
    child.stdin.on('error', () => {}); // the exit code tells the story
    child.stdin.end(picture);
  });
}

interface Word { x: number; y: number; w: number; h: number; s: string; conf: number; unsure?: boolean }

const digits = (list: Word[]) => list.map((w) => w.s).join('').replace(/\D/g, '');
const median = (list: number[]) => [...list].sort((a, b) => a - b)[list.length >> 1] ?? 0;

/**
 * Turns word boxes into the same positioned text pdf.js gives, in PDF points. A tilted page is
 * turned upright first, and every word of a printed line gets that line's height, so the normal
 * line grouping works without knowing about scans.
 */
export function fromTsv(readings: string[], p: number, scale: number, width: number, height: number): PdfItem[] {
  let words: Word[] = [];
  const lines = new Map<string, Word[]>();
  for (const [n, row] of readings.flatMap((tsv, i) => tsv.split('\n').slice(1).map((r) => [i, r] as const))) {
    const c = row.split('\t');
    const s = (c[11] ?? '').trim();
    if (c[0] !== '5' || !s) continue;
    const [x, top, w, h] = c.slice(6, 10).map((v) => Number(v) / scale) as [number, number, number, number];
    const text = s.replace(/^[\u2010-\u2015\u2212~](?=$|[\d\s])/, '-'); // dash look-alikes before a number
    // Table rules and specks. A lone colon stays: labels such as "PERIODE :" are matched with it.
    if (!/[\p{L}\p{N}]/u.test(text) && text !== '-' && text !== ':') continue;
    // Letters that reach below the line would pull the word's foot down.
    const foot = top + h - (/[gjpqy,;()]/.test(text) ? h * 0.18 : 0);
    const word: Word = { x, y: foot, w, h, s: text, conf: Number(c[10]) };
    const line = `${n}.${c.slice(2, 5).join('.')}`;
    lines.set(line, [...(lines.get(line) ?? []), word]);
    if (n === 0) {
      words.push(word);
      continue;
    }
    if (word.conf < ADD) continue;
    const under = words.filter((o) => Math.min(o.x + o.w, x + w) > Math.max(o.x, x) && Math.abs(o.y - foot) < Math.max(o.h, h) * 0.7).sort((a, b) => a.x - b.x);
    const differs = digits(under) !== digits([word]);
    if (!under.length) words.push(word);
    else if (word.conf > Math.min(...under.map((o) => o.conf)) && under.every((o) => o.x > x - 2 && o.x + o.w < x + w + 2)) {
      words = words.filter((o) => !under.includes(o));
      words.push({ ...word, unsure: differs });
    } else if (differs && under.length === 1 && Math.abs(under[0]!.x - x) < 2 && Math.abs(under[0]!.w - w) < 3) under[0]!.unsure = true;
  }
  if (!words.length) return [];
  const size = median(words.map((w) => w.h));
  // A minus sign floats at half height, so its own foot would put it on the line above.
  for (const w of words) if (w.s === '-') w.y += size * 0.35 - w.h / 2;

  // Tilt: the middle slope of all longer printed lines.
  const slopes: number[] = [];
  for (const l of lines.values()) {
    const a = l[0]!, b = l.at(-1)!;
    if (b.x - a.x > width * 0.25) slopes.push((b.y - a.y) / (b.x - a.x));
  }
  const tilt = slopes.length >= 3 ? Math.atan(median(slopes)) : 0;
  if (Math.abs(tilt) > 0.0008) {
    const [cos, sin, cx, cy] = [Math.cos(-tilt), Math.sin(-tilt), width / 2, height / 2];
    for (const w of words) {
      const [dx, dy] = [w.x - cx, w.y - cy];
      w.x = cx + dx * cos - dy * sin;
      w.y = cy + dx * sin + dy * cos;
    }
  }

  // A speck below a word stretches its box downward. Its neighbours with the same top show the line.
  for (const w of words.filter((w) => w.h > size * 1.4)) {
    const peer = words.find((o) => o.h < size * 1.3 && Math.abs(o.y - o.h - (w.y - w.h)) < size * 0.25);
    if (peer) w.y = peer.y;
  }

  words.sort((a, b) => a.y - b.y);
  const out: PdfItem[] = [];
  let row: Word[] = [];
  const flush = () => {
    const y = Number(median(row.map((w) => w.y)).toFixed(2));
    for (const w of row.sort((a, b) => a.x - b.x)) out.push({ p, x: Number(w.x.toFixed(2)), y, w: Number(w.w.toFixed(2)), s: w.s, ...(w.conf < SURE || w.unsure ? { unsure: true } : {}) });
    row = [];
  };
  for (const w of words) {
    if (row.length && w.y - median(row.map((r) => r.y)) > Math.max(1.8, size * 0.38)) flush();
    row.push(w);
  }
  flush();
  evenMarks(out);
  return out;
}

/**
 * A dot and a comma look alike in small print, and wide gaps cut an amount at its marks. The way most
 * amounts on the page group their thousands settles the style. Digits never change.
 */
function evenMarks(items: PdfItem[]): void {
  const groups = items.map((i) => /^\D{0,4}\d{1,3}([.,])\d{3}(?!\d)/.exec(i.s)?.[1]);
  const commas = groups.filter((g) => g === ',').length, dots = groups.filter((g) => g === '.').length;
  if (commas === dots) return;
  const [group, decimal] = commas > dots ? [',', '.'] : ['.', ','];
  const amount = (parts: PdfItem[]): string | null => {
    const m = /^([^\d.,]{0,4})(\d[\d., ]*)(\D{0,3})$/.exec(parts.map((i) => i.s).join(' '));
    if (!m) return null;
    const g = m[2]!.split(/[., ]+/).filter(Boolean);
    const whole = /^(0|[1-9]\d{0,2})$/.test(g[0]!) && g.slice(1, -1).every((x) => x.length === 3) && g.at(-1)!.length === 2;
    // Without a group of three, two numbers side by side could be just that.
    const sure = g.length > 2 || (g.length === 2 && parts.length === 2 && /[.,] | [.,]/.test(m[2]!));
    return whole && sure ? m[1] + g.slice(0, -1).join(group) + decimal + g.at(-1) + m[3] : null;
  };
  for (let k = 0; k < items.length; k++) {
    const i = items[k]!;
    let n = 1;
    while (n < 5 && items[k + n]?.y === i.y && /^[\d.,]+$/.test(items[k + n]!.s) && items[k + n]!.x - items[k + n - 1]!.x - items[k + n - 1]!.w < 8) n++;
    for (; n > 0; n--) {
      const parts = items.slice(k, k + n), s = amount(parts);
      if (!s) continue;
      const last = parts.at(-1)!;
      if (parts.some((q) => q.unsure) || (n === 1 && s !== i.s)) i.unsure = true;
      i.s = s;
      i.w = Number((last.x + last.w - i.x).toFixed(2));
      items.splice(k + 1, n - 1);
      break;
    }
  }
}

/**
 * A scan is shifted and scaled a little, while built-in layouts cut columns at fixed places. The
 * heading words say where the columns really are. A page without a heading follows the page before.
 */
export function alignColumns(items: PdfItem[], scanned: number[], headings: [RegExp, number][]): void {
  let fit: { a: number; b: number } | null = null;
  for (const p of scanned) {
    const page = items.filter((i) => i.p === p);
    for (const y of new Set(page.map((i) => i.y))) {
      const line = page.filter((i) => i.y === y);
      const pairs = headings.flatMap(([re, x]) => line.filter((i) => re.test(i.s)).slice(0, 1).map((i) => [i.x, x] as const));
      if (pairs.length < 3) continue;
      const mx = pairs.reduce((t, q) => t + q[0], 0) / pairs.length, my = pairs.reduce((t, q) => t + q[1], 0) / pairs.length;
      const a = pairs.reduce((t, q) => t + (q[0] - mx) * (q[1] - my), 0) / pairs.reduce((t, q) => t + (q[0] - mx) ** 2, 0);
      const b = my - a * mx;
      if (a < 0.85 || a > 1.15 || pairs.some(([x, want]) => Math.abs(a * x + b - want) > 9)) continue;
      fit = { a, b };
      break;
    }
    if (fit) for (const i of page) (i.x = Number((fit.a * i.x + fit.b).toFixed(2))), (i.w = Number((fit.a * i.w).toFixed(2)));
  }
}
