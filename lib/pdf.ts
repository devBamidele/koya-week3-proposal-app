// The client's copy as a PDF, drawn from the approved text only. Runs on the server.
// Fonts are embedded (lib/fonts, SIL Open Font License). Any character the main fonts lack, such as
// ₦ or ₵ in a price, falls back to Noto Sans, so a price never prints as an empty box.
import fontkit from '@pdf-lib/fontkit';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PDFDocument, degrees, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import type { StoredSection } from './db.js';
import { SECTION_TITLES, type Intake } from './types.js';

// Fontkit is used directly only to ask "does this font have this character?".
const fk = fontkit as unknown as { create(b: Buffer): { hasGlyphForCodePoint(cp: number): boolean } };

const FONT_DIR = join(process.cwd(), 'lib', 'fonts');
const files = {
  sans: 'archivo-latin-400-normal.ttf',
  sansSemi: 'archivo-latin-600-normal.ttf',
  sansBold: 'archivo-latin-700-normal.ttf',
  serif: 'noto-serif-latin-400-normal.ttf',
  serifBold: 'noto-serif-latin-700-normal.ttf',
  typed: 'courier-prime-latin-400-normal.ttf',
  typedBold: 'courier-prime-latin-700-normal.ttf',
  fallback: 'noto-sans-latin-ext-400-normal.ttf',
  fallbackBold: 'noto-sans-latin-ext-700-normal.ttf',
} as const;
type FontKey = keyof typeof files;

const INK = rgb(0x1c / 255, 0x22 / 255, 0x30 / 255);
const SLATE = rgb(0x4a / 255, 0x55 / 255, 0x68 / 255);
const RULE = rgb(0xb9 / 255, 0xc1 / 255, 0xcc / 255);
/** The app's "approved" paper stock and rubber-stamp ink: the client's copy is the approved carbon. */
const APPROVED_STOCK = rgb(0xbf / 255, 0xe2 / 255, 0xc9 / 255);
const STAMP = rgb(0x5b / 255, 0x3f / 255, 0xa8 / 255);
const WHITE = rgb(1, 1, 1);

const A4 = { w: 595.28, h: 841.89 };
const M = { x: 56, top: 64, bottom: 64 };
const WIDTH = A4.w - M.x * 2;

interface Fonts {
  pdf: Record<FontKey, PDFFont>;
  has: Record<FontKey, (cp: number) => boolean>;
}

let cache: Record<FontKey, Buffer> | null = null;
function fontBytes(): Record<FontKey, Buffer> {
  cache ??= Object.fromEntries(Object.entries(files).map(([k, f]) => [k, readFileSync(join(FONT_DIR, f))])) as Record<FontKey, Buffer>;
  return cache;
}

/** Split text into runs: main font where it has the glyph, the fallback where it doesn't, "?" where neither does. */
function runs(text: string, main: FontKey, f: Fonts): { text: string; font: FontKey }[] {
  const fb: FontKey = main.endsWith('Bold') || main === 'sansSemi' ? 'fallbackBold' : 'fallback';
  const out: { text: string; font: FontKey }[] = [];
  for (const ch of text) {
    const cp = ch.codePointAt(0)!;
    const font = f.has[main](cp) ? main : f.has[fb](cp) ? fb : main;
    const c = font === main && !f.has[main](cp) ? '?' : ch;
    const last = out[out.length - 1];
    if (last && last.font === font) last.text += c;
    else out.push({ text: c, font });
  }
  return out;
}

function width(text: string, font: FontKey, size: number, f: Fonts): number {
  return runs(text, font, f).reduce((w, r) => w + f.pdf[r.font].widthOfTextAtSize(r.text, size), 0);
}

function wrap(text: string, font: FontKey, size: number, max: number, f: Fonts): string[] {
  const lines: string[] = [];
  for (const para of text.split('\n')) {
    let line = '';
    for (const word of para.split(/\s+/).filter(Boolean)) {
      const next = line ? `${line} ${word}` : word;
      if (width(next, font, size, f) <= max || !line) line = next;
      else {
        lines.push(line);
        line = word;
      }
    }
    lines.push(line);
  }
  return lines;
}

class Writer {
  page!: PDFPage;
  y = 0;
  pages: PDFPage[] = [];
  constructor(private doc: PDFDocument, private f: Fonts) {
    this.newPage();
  }
  newPage() {
    this.page = this.doc.addPage([A4.w, A4.h]);
    this.pages.push(this.page);
    this.y = A4.h - M.top;
  }
  ensure(h: number) {
    if (this.y - h < M.bottom) this.newPage();
  }
  text(s: string, x: number, size: number, font: FontKey, color = INK) {
    let cx = x;
    for (const r of runs(s, font, this.f)) {
      this.page.drawText(r.text, { x: cx, y: this.y, size, font: this.f.pdf[r.font], color });
      cx += this.f.pdf[r.font].widthOfTextAtSize(r.text, size);
    }
  }
  rule(x1: number, x2: number, thickness = 0.6, color = RULE) {
    this.page.drawLine({ start: { x: x1, y: this.y }, end: { x: x2, y: this.y }, thickness, color });
  }
  paragraph(s: string, opts: { size: number; lead: number; font: FontKey; indent?: number; hang?: string; color?: ReturnType<typeof rgb> }) {
    const indent = opts.indent ?? 0;
    const lines = wrap(s, opts.font, opts.size, WIDTH - indent, this.f);
    lines.forEach((line, i) => {
      this.ensure(opts.lead);
      this.y -= opts.lead;
      if (i === 0 && opts.hang) this.text(opts.hang, M.x + indent - 12, opts.size, opts.font, SLATE);
      this.text(line, M.x + indent, opts.size, opts.font, opts.color);
    });
  }
}

function fmtDate(iso: string): string {
  const d = new Date(iso.length === 10 ? `${iso}T00:00:00Z` : iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
}

/** Capitalise the first letter, for a description split off after "Name:". */
const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

/** "28 Dec 2026" for the stamp. */
function fmtShort(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
}

/** The app's rubber stamp: double violet border, tilted up 4 degrees, centred on y, right edge at `right`. */
function stamp(page: PDFPage, f: Fonts, date: string, right: number, y: number) {
  const label = 'APPROVED FOR ISSUE';
  const ls = 7.5;
  const tracking = 0.9; // letter spacing, like the CSS 0.1em
  const labelW = f.pdf.sansBold.widthOfTextAtSize(label, ls) + tracking * (label.length - 1);
  const dateW = f.pdf.typed.widthOfTextAtSize(date, ls);
  const w = labelW + 6 + dateW + 14;
  const h = 17;
  const rot = 4; // PDF angles turn the other way to CSS, so +4 here matches the app's rotate(-4deg)
  const rad = (rot * Math.PI) / 180;
  const ox = right - w;
  const oy = y - h / 2;
  // A point (dx, dy) in the stamp's own frame, turned with it about its bottom-left corner.
  const at = (dx: number, dy: number) => ({ x: ox + dx * Math.cos(rad) - dy * Math.sin(rad), y: oy + dx * Math.sin(rad) + dy * Math.cos(rad) });
  page.drawRectangle({ ...at(-3, -3), width: w + 6, height: h + 6, rotate: degrees(rot), color: WHITE, borderColor: STAMP, borderWidth: 0.6 });
  page.drawRectangle({ ...at(0, 0), width: w, height: h, rotate: degrees(rot), borderColor: STAMP, borderWidth: 1.4 });
  let dx = 7;
  for (const ch of label) {
    page.drawText(ch, { ...at(dx, 5.8), size: ls, font: f.pdf.sansBold, color: STAMP, rotate: degrees(rot) });
    dx += f.pdf.sansBold.widthOfTextAtSize(ch, ls) + tracking;
  }
  page.drawText(date, { ...at(dx + 6 - tracking, 5.8), size: ls, font: f.pdf.typed, color: STAMP, rotate: degrees(rot) });
}

export async function renderPdf(input: { ref: string; intake: Intake; sections: StoredSection[]; approvedBy: string; approvedAt: string; hash: string }): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  const bytes = fontBytes();
  const pdf = {} as Record<FontKey, PDFFont>;
  const has = {} as Fonts['has'];
  for (const k of Object.keys(files) as FontKey[]) {
    pdf[k] = await doc.embedFont(bytes[k], { subset: true });
    const fkFont = fk.create(bytes[k]);
    has[k] = (cp) => fkFont.hasGlyphForCodePoint(cp);
  }
  const f: Fonts = { pdf, has };
  const { intake, sections, ref } = input;
  doc.setTitle(`${ref} Proposal for ${intake.company_name}`);
  doc.setAuthor(`${intake.salesperson_name}, Koya Talent`);
  doc.setCreator('Koya Talent proposals');

  const w = new Writer(doc, f);

  // Masthead: company left, reference right.
  w.text('KOYA TALENT', M.x, 9, 'sansBold');
  const refSize = 13;
  w.text(ref, A4.w - M.x - width(ref, 'typedBold', refSize, f), refSize, 'typedBold');
  w.y -= 10;
  w.rule(M.x, A4.w - M.x, 1.2, INK);

  w.y -= 34;
  w.text(`Proposal for ${intake.company_name}`, M.x, 21, 'sansBold');

  // Ruled form fields: who, by whom, when.
  w.y -= 26;
  const cols = [
    ['PREPARED FOR', intake.client_name],
    ['PREPARED BY', intake.salesperson_name],
    ['DATE OF CALL', intake.date_of_call ? fmtDate(intake.date_of_call) : 'Not recorded'],
    ['ISSUED', fmtDate(input.approvedAt)],
  ];
  const colW = WIDTH / cols.length;
  w.rule(M.x, A4.w - M.x);
  w.y -= 13;
  cols.forEach(([label, _], i) => w.text(label, M.x + i * colW, 6.8, 'sansSemi', SLATE));
  w.y -= 14;
  cols.forEach(([_, value], i) => {
    const v = wrap(value, 'typed', 9.5, colW - 8, f)[0];
    w.text(v, M.x + i * colW, 9.5, 'typed');
  });
  w.y -= 9;
  w.rule(M.x, A4.w - M.x);

  // Commitments first: what it costs and how long it takes, before any prose. A ruled box on the
  // approved stock, like the app's commitments band, with the approval stamp on its bottom edge.
  // Straight from the intake (the sections copy it word for word), never shortened: a commitment is shown in full.
  const price = intake.estimated_pricing.replace(/\s+/g, ' ').trim();
  const time = intake.proposed_timeline.replace(/\s+/g, ' ').trim();
  const pad = 14;
  const half = WIDTH / 2;
  // 13 pt when both fit in 3 lines, else step down to 10 pt and show every line.
  const fit = (size: number) => [wrap(price, 'typedBold', size, half - pad * 2, f), wrap(time, 'typedBold', size, half - pad * 2, f)];
  let size = 13;
  let [priceLines, timeLines] = fit(size);
  if (Math.max(priceLines.length, timeLines.length) > 3) { size = 10; [priceLines, timeLines] = fit(size); }
  const lead = size + 4;
  const rows = Math.max(priceLines.length, timeLines.length);
  const boxTop = w.y - 22;
  const firstFig = boxTop - pad - 7 - 17;
  // Extra room at the bottom so the stamp on the bottom edge never covers a line of the figures.
  const boxBottom = firstFig - (rows - 1) * lead - pad - 18;
  w.page.drawRectangle({ x: M.x, y: boxBottom, width: WIDTH, height: boxTop - boxBottom, color: APPROVED_STOCK, borderColor: INK, borderWidth: 0.8 });
  w.page.drawLine({ start: { x: M.x + half, y: boxTop }, end: { x: M.x + half, y: boxBottom }, thickness: 0.8, color: INK });
  w.y = boxTop - pad - 7;
  w.text('ESTIMATED PRICE', M.x + pad, 6.8, 'sansSemi');
  w.text('TIMELINE', M.x + half + pad, 6.8, 'sansSemi');
  priceLines.forEach((l, i) => { w.y = firstFig - i * lead; w.text(l, M.x + pad, size, 'typedBold'); });
  timeLines.forEach((l, i) => { w.y = firstFig - i * lead; w.text(l, M.x + half + pad, size, 'typedBold'); });
  stamp(w.page, f, `${fmtShort(input.approvedAt)}`, A4.w - M.x - 12, boxBottom);
  w.y = boxBottom - 8;

  // The six sections, in the template's order and numbering.
  for (const s of [...sections].sort((a, b) => a.position - b.position)) {
    w.ensure(70);
    w.y -= 30;
    w.text(`${s.position}`, M.x, 11, 'typedBold', SLATE);
    w.text(SECTION_TITLES[s.key], M.x + 22, 13, 'sansBold');
    w.y -= 4;
    for (const block of s.body.split(/\n{2,}/)) {
      const lines = block.split('\n');
      w.y -= 6;
      for (const line of lines) {
        if (line.startsWith('### ')) {
          w.ensure(30);
          w.y -= 18;
          w.text(line.slice(4).toUpperCase(), M.x + 22, 7.5, 'sansSemi', SLATE);
          w.y -= 2;
        } else if (/^- /.test(line)) {
          const item = line.slice(2);
          const m = /^([^:]{2,60}):\s(.+)$/.exec(item); // "Name: description" (deliverables)
          if (m) {
            w.paragraph(m[1], { size: 10, lead: 15, font: 'serifBold', indent: 34, hang: '–' });
            w.paragraph(cap(m[2]), { size: 10, lead: 14.5, font: 'serif', indent: 34 });
            w.y -= 3;
          } else {
            w.paragraph(item, { size: 10, lead: 14.5, font: 'serif', indent: 34, hang: '–' });
          }
        } else if (line.trim()) {
          w.paragraph(line, { size: 10, lead: 15, font: 'serif', indent: 22 });
        }
      }
    }
  }

  // Sign-off.
  w.ensure(60);
  w.y -= 34;
  w.text('Warm regards,', M.x + 22, 10, 'serif');
  w.y -= 16;
  w.text(intake.salesperson_name, M.x + 22, 10, 'serifBold');
  w.y -= 14;
  w.text('Koya Talent', M.x + 22, 10, 'serif', SLATE);

  // Footer on every page: reference, page, and a short fingerprint of the approved text.
  const total = w.pages.length;
  w.pages.forEach((page, i) => {
    const footer = `${ref}  ·  Approved text ${input.hash.slice(0, 8)}  ·  Page ${i + 1} of ${total}`;
    page.drawLine({ start: { x: M.x, y: 44 }, end: { x: A4.w - M.x, y: 44 }, thickness: 0.6, color: RULE });
    let x = M.x;
    for (const r of runs(footer, 'sans', f)) {
      page.drawText(r.text, { x, y: 32, size: 7, font: f.pdf[r.font], color: SLATE });
      x += f.pdf[r.font].widthOfTextAtSize(r.text, 7);
    }
  });

  return doc.save();
}
