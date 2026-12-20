// Turns a PDF with text into one that only holds pictures of its pages, like a scanner does.
// Everything stays in memory.
import { createRequire } from 'node:module';
import path from 'node:path';
import { createCanvas } from '@napi-rs/canvas';

const root = path.dirname(createRequire(import.meta.url).resolve('pdfjs-dist/package.json'));

export async function toScan(bytes: Uint8Array, opts: { tilt?: number; dpi?: number; shift?: number; password?: string; pages?: number } = {}): Promise<Uint8Array> {
  const warn = console.warn;
  console.warn = () => {};
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = pdfjs.getDocument({
    data: bytes.slice(), password: opts.password, verbosity: 0, disableFontFace: true, useSystemFonts: false, cMapUrl: path.join(root, 'cmaps') + '/', cMapPacked: true,
    standardFontDataUrl: path.join(root, 'standard_fonts') + '/', wasmUrl: path.join(root, 'wasm') + '/',
  } as never);
  const doc = await task.promise;
  const pages: { w: number; h: number; pw: number; ph: number; jpeg: Buffer }[] = [];
  for (let p = 1; p <= Math.min(doc.numPages, opts.pages ?? 999); p++) {
    const page = await doc.getPage(p);
    const size = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: (opts.dpi ?? 200) / 72 });
    const flat = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
    await page.render({ canvas: null, canvasContext: flat.getContext('2d') as never, viewport, background: 'white' }).promise;
    const out = createCanvas(flat.width, flat.height);
    const c = out.getContext('2d');
    c.fillStyle = 'white';
    c.fillRect(0, 0, out.width, out.height);
    c.translate(out.width / 2 + (opts.shift ?? 0) * (viewport.width / size.width), out.height / 2);
    c.rotate(((opts.tilt ?? 0) * Math.PI) / 180);
    c.drawImage(flat, -out.width / 2, -out.height / 2);
    pages.push({ w: out.width, h: out.height, pw: size.width, ph: size.height, jpeg: await out.encode('jpeg', 85) });
  }
  await task.destroy();
  console.warn = warn;
  return picturePdf(pages);
}

function picturePdf(pages: { w: number; h: number; pw: number; ph: number; jpeg: Buffer }[]): Uint8Array {
  const objects: Buffer[] = [];
  const add = (s: string, data?: Buffer) => objects.push(data ? Buffer.concat([Buffer.from(`${s}\nstream\n`), data, Buffer.from('\nendstream')]) : Buffer.from(s));
  add('<< /Type /Catalog /Pages 2 0 R >>');
  add(`<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${3 + i * 3} 0 R`).join(' ')}] >>`);
  pages.forEach((g, i) => {
    const n = 3 + i * 3;
    add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${g.pw} ${g.ph}] /Resources << /XObject << /I ${n + 2} 0 R >> >> /Contents ${n + 1} 0 R >>`);
    const draw = Buffer.from(`q ${g.pw} 0 0 ${g.ph} 0 0 cm /I Do Q`);
    add(`<< /Length ${draw.length} >>`, draw);
    add(`<< /Type /XObject /Subtype /Image /Width ${g.w} /Height ${g.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${g.jpeg.length} >>`, g.jpeg);
  });
  const parts = [Buffer.from('%PDF-1.4\n')];
  let at = parts[0]!.length;
  const offsets = objects.map((o, i) => {
    const b = Buffer.concat([Buffer.from(`${i + 1} 0 obj\n`), o, Buffer.from('\nendobj\n')]);
    parts.push(b);
    at += b.length;
    return at - b.length;
  });
  parts.push(Buffer.from(`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${at}\n%%EOF\n`));
  return new Uint8Array(Buffer.concat(parts));
}
