// Supporting material: pasted notes and .txt/.md/.pdf uploads, turned into checked plain text.
// Week 1 lessons: report every file that is not used (never skip silently), and refuse scanned PDFs
// before they cost a Claude call.
import { extractText, getDocumentProxy } from 'unpdf';
import { AppError } from './errors.js';
import type { SupportingDoc } from './types.js';

export const MAX_FILES = 5;
/** Vercel's request limit is 4.5 MB and base64 adds a third, so ~3 MB of files per request: per file, and in total on the New proposal form. */
export const MAX_FILE_BYTES = 3 * 1024 * 1024;
/**
 * Total text sent to Claude across all documents: ~40k characters is ~10k tokens, roughly 20 pages of notes.
 * Enough for call notes and one or two old proposals; anything longer is cut and labelled as cut.
 */
export const MAX_TOTAL_CHARS = 40_000;
/** Fewer real words than this per page and the PDF is almost certainly a scan (an image of text). */
export const MIN_WORDS_PER_PAGE = 15;

export interface UploadedFile {
  name: string;
  dataBase64: string;
}

export interface ExtractedDoc extends SupportingDoc {
  text: string;
}

const countWords = (s: string) => (s.match(/[A-Za-z\u00C0-\u024F]{2,}/g) ?? []).length;

function cleanName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? 'document';
  return base.replace(/[^\w.\- ]+/g, '_').slice(0, 80) || 'document';
}

export async function extractFile(f: UploadedFile): Promise<ExtractedDoc> {
  const name = cleanName(f.name);
  const ext = name.toLowerCase().split('.').pop() ?? '';
  const bytes = Buffer.from(f.dataBase64, 'base64');
  if (bytes.length === 0) throw new AppError(400, 'supporting', `"${name}" is empty.`, 'Remove it or upload the right file.');
  if (bytes.length > MAX_FILE_BYTES) {
    throw new AppError(413, 'supporting', `"${name}" is ${(bytes.length / 1048576).toFixed(1)} MB; the limit is 3 MB.`, 'Paste the relevant part as text instead.');
  }

  if (ext === 'txt' || ext === 'md') {
    if (bytes.includes(0)) throw new AppError(400, 'supporting', `"${name}" is not a text file.`, 'Save it as plain text, or paste the text.');
    const text = bytes.toString('utf8').replace(/\r\n?/g, '\n').trim();
    if (countWords(text) < 5) throw new AppError(400, 'supporting', `"${name}" has almost no readable text.`, 'Check you uploaded the right file.');
    return { name, kind: ext, text, chars: text.length, words: countWords(text) };
  }

  if (ext === 'pdf') {
    if (bytes.subarray(0, 5).toString('latin1') !== '%PDF-') {
      throw new AppError(400, 'supporting', `"${name}" is not a real PDF.`, 'Export it again as PDF, or paste the text.');
    }
    let text = '';
    let pages = 1;
    try {
      const pdf = await getDocumentProxy(new Uint8Array(bytes));
      const out = await extractText(pdf, { mergePages: true });
      pages = out.totalPages || 1;
      text = (Array.isArray(out.text) ? out.text.join('\n') : out.text).trim();
    } catch {
      throw new AppError(400, 'supporting', `"${name}" could not be read (damaged or password-protected).`, 'Export it again without a password, or paste the text.');
    }
    const words = countWords(text);
    if (words < MIN_WORDS_PER_PAGE * pages) {
      throw new AppError(
        400,
        'supporting',
        `"${name}" looks like a scan: ${words} readable words over ${pages} page${pages === 1 ? '' : 's'}.`,
        'Claude can only use text. Paste the key points, or upload a text-based PDF.',
        { words, pages },
      );
    }
    return { name, kind: 'pdf', text, chars: text.length, words };
  }

  const hint = ext === 'docx' || ext === 'doc' ? 'Save the Word file as PDF, or paste the text.' : 'Use .txt, .md or a text-based .pdf, or paste the text.';
  throw new AppError(415, 'supporting', `"${name}" is a .${ext || '?'} file, which the app can't read.`, hint);
}

/** Pasted notes become a document named "Call notes (pasted)". All documents share one character budget. */
export async function buildSupporting(pasted: string, files: UploadedFile[]): Promise<ExtractedDoc[]> {
  if (files.length > MAX_FILES) {
    throw new AppError(400, 'supporting', `${files.length} files attached; the limit is ${MAX_FILES}.`, 'Keep the most relevant ones, or paste key points.');
  }
  const totalBytes = files.reduce((n, f) => n + Math.floor((String(f.dataBase64 ?? '').length * 3) / 4), 0);
  if (totalBytes > MAX_FILE_BYTES) {
    throw new AppError(413, 'supporting', `The files add up to ${(totalBytes / 1048576).toFixed(1)} MB; one upload can carry 3 MB.`, 'Create the proposal with fewer files, then add the rest from the intake drawer (Add a file).');
  }
  const docs: ExtractedDoc[] = [];
  const notes = pasted.replace(/\r\n?/g, '\n').trim();
  if (notes) docs.push({ name: 'Call notes (pasted)', kind: 'pasted', text: notes, chars: notes.length, words: countWords(notes) });
  for (const f of files) docs.push(await extractFile(f)); // the first unreadable file stops the save, and says which one

  const names = new Set<string>();
  for (const d of docs) {
    let n = d.name;
    for (let i = 2; names.has(n.toLowerCase()); i++) n = `${d.name} (${i})`;
    d.name = n;
    names.add(n.toLowerCase());
  }
  return capTotal(docs);
}

/** Cut documents to the shared budget, oldest first keeps its share; each cut document says so. */
export function capTotal(docs: ExtractedDoc[]): ExtractedDoc[] {
  let left = MAX_TOTAL_CHARS;
  return docs.map((d) => {
    if (d.text.length <= left) {
      left -= d.text.length;
      return d;
    }
    const kept = Math.max(0, left);
    left = 0;
    return { ...d, text: d.text.slice(0, kept), truncated: true };
  });
}

export function joinSupporting(docs: { name: string; text: string }[]): string {
  return docs.map((d) => `### ${d.name}\n${d.text}`).join('\n\n');
}

// Changing the material on an existing proposal (added 30 Dec) ---------------------------------
// The same checks as at creation, one file per request (so a request stays under Vercel's 4.5 MB limit).

/** Add one file to what a proposal already has. The new file gets whatever is left of the shared text budget. */
export async function addDocument(existing: ExtractedDoc[], file: UploadedFile): Promise<{ docs: ExtractedDoc[]; added: ExtractedDoc }> {
  const files = existing.filter((d) => d.kind !== 'pasted').length;
  if (files >= MAX_FILES) {
    throw new AppError(400, 'supporting', `This proposal already has ${files} files; the limit is ${MAX_FILES}.`, 'Remove one first, or paste the key points into the notes.');
  }
  const doc = await extractFile(file);
  const taken = new Set(existing.map((d) => d.name.toLowerCase()));
  let name = doc.name;
  for (let i = 2; taken.has(name.toLowerCase()); i++) name = `${doc.name} (${i})`;
  const used = existing.reduce((n, d) => n + d.text.length, 0);
  const left = Math.max(0, MAX_TOTAL_CHARS - used);
  if (left === 0) {
    throw new AppError(400, 'supporting', `The supporting material is already at its limit (${MAX_TOTAL_CHARS.toLocaleString()} characters), so "${name}" would add nothing.`, 'Remove a document first.');
  }
  const added: ExtractedDoc = doc.text.length <= left ? { ...doc, name } : { ...doc, name, text: doc.text.slice(0, left), truncated: true };
  return { docs: [...existing, added], added };
}

/** Remove one document by name. Documents cut earlier stay cut: their full text was never stored. */
export function removeDocument(existing: ExtractedDoc[], name: string): { docs: ExtractedDoc[]; removed: ExtractedDoc } {
  const removed = existing.find((d) => d.name === name);
  if (!removed) throw new AppError(404, 'supporting', `"${name}" is not attached to this proposal.`, 'Reload the page.');
  return { docs: existing.filter((d) => d !== removed), removed };
}
