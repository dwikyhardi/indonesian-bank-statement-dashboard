// Runs as its own process and ends after one file: drawing pages takes hundreds of megabytes, and
// only a process that ends gives all of it back.
import { createRequire } from 'node:module';
import path from 'node:path';
import { on } from 'node:events';
import type { PdfItem, PdfText } from './types.ts';

const MAX_PAGES = 200;
const MAX_ITEMS = 200_000;
/** Tesseract reads best at about 300 dots per inch; very large pages get fewer. */
const DPI = 300;
const MAX_PIXELS = 12_000_000;
const MAX_SIDE = 10_000;

// pdf.js warns about optional canvas support when it loads. Nothing here draws.
console.warn = () => {};
console.log = () => {};

process.once('disconnect', () => process.exit());
const inbox = on(process, 'message');
const ask = async <T>() => ((await inbox.next()).value as [T])[0];
const answer = (message: unknown) => void process.send!(message);

const { bytes, password } = await ask<{ bytes: Uint8Array; password?: string }>();
const root = path.dirname(createRequire(import.meta.url).resolve('pdfjs-dist/package.json'));

try {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  // `password` is only passed on when the file asks for one: some files carry an encryption
  // dictionary, open without a password, and fail if given one.
  const open = (pw?: string) =>
    pdfjs.getDocument({
      data: new Uint8Array(bytes),
      password: pw,
      verbosity: 0,
      isEvalSupported: false,
      useSystemFonts: false,
      disableFontFace: true,
      useWorkerFetch: false,
      enableXfa: false,
      maxImageSize: 40_000_000, // a small file can hold a picture that unpacks to gigabytes
      stopAtErrors: false,
      cMapUrl: path.join(root, 'cmaps') + path.sep,
      cMapPacked: true,
      standardFontDataUrl: path.join(root, 'standard_fonts') + path.sep,
      wasmUrl: path.join(root, 'wasm') + path.sep, // decoders for scan formats such as JBIG2
    } as Parameters<typeof pdfjs.getDocument>[0]).promise;

  const doc = await open().catch((e: { name?: string; code?: number }) => {
    if (e?.name === 'PasswordException' && password) return open(password);
    throw e;
  });
  if (doc.numPages > MAX_PAGES) throw Object.assign(new Error(), { name: 'TooManyPages' });
  const pages: PdfText['pages'] = [];
  const items: PdfItem[] = [];
  const blank: number[] = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const view = page.getViewport({ scale: 1 });
    pages.push({ width: view.width, height: view.height });
    let text = false;
    for (const it of (await page.getTextContent()).items) {
      if (!('str' in it) || !it.str.trim()) continue;
      text = true;
      const [, b, , , x, y] = it.transform as number[];
      if (Math.abs(b!) > 0.01) continue; // rotated text: watermarks and barcodes
      const [vx, vy] = view.convertToViewportPoint(x!, y!);
      items.push({ p, x: round(vx!), y: round(vy!), w: round(it.width), s: it.str });
      if (items.length > MAX_ITEMS) throw Object.assign(new Error(), { name: 'TooMuchText' });
    }
    if (!text) blank.push(p);
    page.cleanup();
  }
  answer({ ok: true, text: { pages, items } satisfies PdfText, blank });

  // Pages without text are drawn one at a time, only when asked for.
  while (blank.length) {
    const next = await ask<number>();
    const page = await doc.getPage(next);
    const { width, height } = pages[next - 1]!;
    const scale = Math.min(DPI / 72, Math.sqrt(MAX_PIXELS / (width * height)), MAX_SIDE / Math.max(width, height));
    const viewport = page.getViewport({ scale });
    const { createCanvas } = createRequire(import.meta.url)('@napi-rs/canvas') as typeof import('@napi-rs/canvas');
    const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
    const ctx = canvas.getContext('2d');
    await page.render({ canvas: null, canvasContext: ctx as never, viewport, background: 'white' }).promise;
    const picture = ctx.getImageData(0, 0, canvas.width, canvas.height);
    evenPaper(picture.data, canvas.width, canvas.height);
    ctx.putImageData(picture, 0, 0);
    const png = await canvas.encode('png');
    page.cleanup();
    answer({ ok: true, image: png, scale });
  }
} catch (e) {
  const err = e as { name?: string; code?: number };
  const code =
    err?.name === 'PasswordException' ? (err.code === 2 ? 'wrong-password' : 'needs-password')
    : err?.name === 'InvalidPDFException' ? 'not-a-pdf'
    : err?.name === 'TooManyPages' || err?.name === 'TooMuchText' ? 'too-large'
    : 'unreadable';
  // Only the code crosses over: pdf.js messages can quote file contents.
  answer({ ok: false, code });
}

/**
 * Tinted boxes, heading bars and shadows confuse a black-or-white reading of the page. The last even
 * tone before a pixel on its row is taken as paper, and whatever differs from it, darker or lighter,
 * is drawn as dark print on white. The extra contrast keeps pale grey print.
 */
function evenPaper(d: Uint8ClampedArray, w: number, h: number) {
  const grey = new Uint8Array(w * h);
  for (let i = 0; i < grey.length; i++) grey[i] = (d[i * 4]! * 77 + d[i * 4 + 1]! * 150 + d[i * 4 + 2]! * 29) >> 8;
  const R = 3, up = R * w;
  for (let y = R; y < h - R; y++) {
    let paper = 255;
    for (let x = R; x < w - R; x++) {
      const i = y * w + x, l = grey[i]!;
      const near = (j: number) => Math.abs(grey[j]! - l) <= 10;
      // Anything darker may be the inside of a bold letter. Tesseract reads light print on black by itself.
      if (l >= 96 && near(i - R) && near(i + R) && near(i - up) && near(i + up)) paper = l;
      d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = 255 - Math.abs(1 - l / paper) * 255 * 1.5;
    }
  }
}

function round(n: number) {
  return Math.round(n * 100) / 100;
}
