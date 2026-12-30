// The client's copy as a PDF, drawn from the approved text only. Runs on the server.
// Same world as the app and client page: warm white, ink, stone, hairlines; Hanken Grotesk for labels and
// figures, Newsreader for reading; one red dot for "issued". Fonts are embedded (lib/fonts, SIL Open Font
// License). Any character the main fonts lack, such as ₦ or ₵, falls back to Noto Sans, so a price never
// prints as an empty box.
import fontkit from '@pdf-lib/fontkit';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PDFDocument, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import type { StoredSection } from './db.js';
import { splitPrice } from './price.js';
import { SECTION_TITLES, type Intake } from './types.js';

// Fontkit is used directly only to ask "does this font have this character?".
const fk = fontkit as unknown as { create(b: Buffer): { hasGlyphForCodePoint(cp: number): boolean } };

const FONT_DIR = join(process.cwd(), 'lib', 'fonts');
const files = {
  sans: 'hanken-grotesk-latin-400-normal.ttf',
  sansMed: 'hanken-grotesk-latin-500-normal.ttf',
  sansSemi: 'hanken-grotesk-latin-600-normal.ttf',
  serif: 'newsreader-latin-400-normal.ttf',
  serifItalic: 'newsreader-latin-400-italic.ttf',
  serifMed: 'newsreader-latin-500-normal.ttf',
  fallback: 'noto-sans-latin-ext-400-normal.ttf',
  fallbackBold: 'noto-sans-latin-ext-700-normal.ttf',
} as const;
type FontKey = keyof typeof files;

const hex = (h: string) => rgb(parseInt(h.slice(1, 3), 16) / 255, parseInt(h.slice(3, 5), 16) / 255, parseInt(h.slice(5, 7), 16) / 255);
const GROUND = hex('#fbfaf7');
const INK = hex('#141414');
const INK2 = hex('#34312d');
const STONE = hex('#66615a');
const RULE = hex('#e4e0d9');
const RED = hex('#c8102e');

const A4 = { w: 595.28, h: 841.89 };
const M = { x: 56, top: 60, bottom: 60 };
const WIDTH = A4.w - M.x * 2;
/** The room sheet: section titles in a left column, reading text in a measured right column. */
const TITLE_W = 148;
const BODY_X = M.x + TITLE_W;
const BODY_W = WIDTH - TITLE_W;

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
  const fb: FontKey = main === 'sansSemi' || main === 'serifMed' ? 'fallbackBold' : 'fallback';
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
    this.page.drawRectangle({ x: 0, y: 0, width: A4.w, height: A4.h, color: GROUND });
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
  rule(x1: number, x2: number, thickness = 0.5, color = RULE) {
    this.page.drawLine({ start: { x: x1, y: this.y }, end: { x: x2, y: this.y }, thickness, color });
  }
  /** Wrapped text in a column; `hang` sits in the gutter before the first line (a bullet dash). */
  paragraph(s: string, opts: { x: number; w: number; size: number; lead: number; font: FontKey; hang?: string; color?: ReturnType<typeof rgb> }) {
    wrap(s, opts.font, opts.size, opts.w, this.f).forEach((line, i) => {
      this.ensure(opts.lead);
      this.y -= opts.lead;
      if (i === 0 && opts.hang) this.text(opts.hang, opts.x - 11, opts.size, opts.font, STONE);
      this.text(line, opts.x, opts.size, opts.font, opts.color);
    });
  }
}

function fmtDate(iso: string): string {
  const d = new Date(iso.length === 10 ? `${iso}T00:00:00Z` : iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
}

/** Capitalise the first letter, for a description split off after "Name:". */
const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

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

  // Masthead: name left, reference right, one hairline.
  w.text('Koya Talent', M.x, 10.5, 'sansSemi');
  w.text(ref, A4.w - M.x - width(ref, 'sans', 9, f), 9, 'sans', STONE);
  w.y -= 14;
  w.rule(M.x, A4.w - M.x);

  // Title in the reading serif, then who it is for, in italic.
  w.y -= 14;
  // Break after "Proposal for" so the company name stays whole on its own line(s).
  for (const line of ['Proposal for', ...wrap(intake.company_name, 'serif', 30, WIDTH * 0.8, f)]) {
    w.y -= 33;
    w.text(line, M.x, 30, 'serif');
  }
  w.y -= 22;
  w.text(`for ${intake.client_name}  ·  from ${intake.salesperson_name}, Koya Talent`, M.x, 11.5, 'serifItalic', STONE);

  // The wall label: price and timeline first, in full, before any prose. Never shortened.
  w.y -= 22;
  w.rule(M.x, A4.w - M.x, 0.9, INK);
  const colGap = 28;
  const half = (WIDTH - colGap) / 2;
  const rightX = M.x + half + colGap;
  const top = w.y;
  const price = splitPrice(intake.estimated_pricing.replace(/\s+/g, ' ').trim());
  const time = intake.proposed_timeline.replace(/\s+/g, ' ').trim();

  w.y = top - 18;
  w.text('Estimated price', M.x, 8, 'sans', STONE);
  w.text('Timeline', rightX, 8, 'sans', STONE);
  let leftY: number;
  if (price.lead) {
    // Largest size that fits the column: a long amount ("NGN 12,500,000.00") must not run into the timeline.
    let size = price.lead.length > 8 ? 34 : 46;
    while (size > 16 && width(price.lead, 'sans', size, f) > half) size -= 2;
    w.y = top - 18 - size - 2;
    w.text(price.lead, M.x - 2, size, 'sans');
    leftY = w.y;
    if (price.rest) {
      w.y -= 9;
      w.paragraph(price.rest, { x: M.x, w: half, size: 10, lead: 14, font: 'sans', color: INK2 });
      leftY = w.y;
    }
  } else {
    w.y = top - 18 - 4;
    w.paragraph(price.rest, { x: M.x, w: half, size: 13, lead: 18, font: 'sans' });
    leftY = w.y;
  }
  w.y = top - 18 - 4;
  w.paragraph(time, { x: rightX, w: half, size: 10.5, lead: 15, font: 'sans' });
  const rightY = w.y;
  w.y = Math.min(leftY, rightY) - 16;
  w.rule(M.x, A4.w - M.x);

  // Who and when, one hairline row. The red dot means issued.
  const third = WIDTH / 3;
  const meta: [string, string, boolean][] = [
    ['Date of call', intake.date_of_call ? fmtDate(intake.date_of_call) : 'Not recorded', false],
    ['Issued', fmtDate(input.approvedAt), true],
    ['Prepared by', intake.salesperson_name, false],
  ];
  const metaTop = w.y;
  w.y = metaTop - 16;
  meta.forEach(([label], i) => w.text(label, M.x + i * third, 8, 'sans', STONE));
  w.y = metaTop - 32;
  meta.forEach(([, value, dot], i) => {
    const x = M.x + i * third;
    if (dot) w.page.drawCircle({ x: x + 3.5, y: w.y + 3.4, size: 3.5, color: RED });
    w.text(wrap(value, 'sans', 10, third - 14, f)[0], dot ? x + 13 : x, 10, 'sans');
  });
  w.y -= 14;
  w.rule(M.x, A4.w - M.x);
  w.y -= 6;

  // The six sections, in the template's order: title left, reading text right.
  const sorted = [...sections].sort((a, b) => a.position - b.position);
  sorted.forEach((s, idx) => {
    w.ensure(80);
    w.y -= idx === 0 ? 30 : 26;
    const titleY = w.y;
    const titlePage = w.page;
    for (const [i, line] of wrap(SECTION_TITLES[s.key], 'serifMed', 14, TITLE_W - 18, f).entries()) {
      w.y = titleY - i * 17;
      w.text(line, M.x, 14, 'serifMed');
    }
    w.y = titleY + 13; // body's first baseline sits level with the title's
    let firstBlock = true;
    for (const block of s.body.split(/\n{2,}/)) {
      if (!firstBlock) w.y -= 7;
      firstBlock = false;
      for (const line of block.split('\n')) {
        if (line.startsWith('### ')) {
          w.ensure(34);
          w.y -= 9;
          w.paragraph(line.slice(4), { x: BODY_X, w: BODY_W, size: 8.5, lead: 13, font: 'sansSemi' });
          w.y -= 1;
        } else if (/^- /.test(line)) {
          const item = line.slice(2);
          const m = /^([^:]{2,60}):\s(.+)$/.exec(item); // "Name: description" (deliverables)
          if (m) {
            w.ensure(15.5 * 2 + 4); // keep a deliverable's name with the first line of its description
            w.paragraph(m[1], { x: BODY_X + 12, w: BODY_W - 12, size: 10.5, lead: 15.5, font: 'serifMed', hang: '–' });
            w.paragraph(cap(m[2]), { x: BODY_X + 12, w: BODY_W - 12, size: 10.5, lead: 15.5, font: 'serif', color: INK2 });
            w.y -= 4;
          } else {
            w.paragraph(item, { x: BODY_X + 12, w: BODY_W - 12, size: 10.5, lead: 15.5, font: 'serif', hang: '–' });
          }
        } else if (line.trim()) {
          w.paragraph(line, { x: BODY_X, w: BODY_W, size: 10.5, lead: 15.5, font: 'serif' });
        }
      }
    }
    // Keep the text below a two-line title, but only when the section ended on the title's own page.
    if (w.page === titlePage) w.y = Math.min(w.y, titleY - 17);
    w.y -= 18;
    if (idx < sorted.length - 1) w.rule(M.x, A4.w - M.x);
  });

  // Sign-off, under an ink rule, in the reading column.
  w.ensure(58);
  w.y += 6;
  w.rule(M.x, A4.w - M.x, 0.9, INK);
  w.y -= 22;
  w.text('Warm regards,', BODY_X, 11, 'serif');
  w.y -= 20;
  w.text(intake.salesperson_name, BODY_X, 11, 'serifMed');
  w.y -= 15;
  w.text('Koya Talent', BODY_X, 11, 'serif', STONE);

  // Footer on every page: reference, page, and a short fingerprint of the approved text.
  const total = w.pages.length;
  w.pages.forEach((page, i) => {
    page.drawLine({ start: { x: M.x, y: 46 }, end: { x: A4.w - M.x, y: 46 }, thickness: 0.5, color: RULE });
    const left = `${ref}  ·  Approved text ${input.hash.slice(0, 8)}`;
    const right = `Page ${i + 1} of ${total}`;
    page.drawText(left, { x: M.x, y: 33, size: 7.5, font: f.pdf.sans, color: STONE });
    page.drawText(right, { x: A4.w - M.x - f.pdf.sans.widthOfTextAtSize(right, 7.5), y: 33, size: 7.5, font: f.pdf.sans, color: STONE });
  });

  return doc.save();
}
