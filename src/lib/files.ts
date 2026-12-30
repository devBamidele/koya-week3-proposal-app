// Reading a picked file for upload, shared by the new-proposal form and the intake drawer.
export const MAX_FILES = 5;
export const MAX_FILE_BYTES = 3 * 1024 * 1024;
/** All files sent with the New proposal form together. Vercel refuses a request over ~4.5 MB and base64 adds a third. */
export const MAX_FORM_BYTES = 3 * 1024 * 1024;
export const OK_TYPES = ['txt', 'md', 'pdf'];
export const ACCEPT = '.txt,.md,.pdf,text/plain,text/markdown,application/pdf';

export function readAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1] ?? '');
    r.onerror = () => reject(r.error);
    r.readAsDataURL(file);
  });
}

/** The same quick checks the server makes, so an obviously wrong file is refused before it is uploaded. */
export function fileProblem(file: File, filesAlready: number): string | null {
  const ext = file.name.toLowerCase().split('.').pop() ?? '';
  if (filesAlready >= MAX_FILES) return `Only ${MAX_FILES} files can be attached. Remove one first.`;
  if (file.size > MAX_FILE_BYTES) return `"${file.name}" is ${(file.size / 1048576).toFixed(1)} MB; the limit is 3 MB.`;
  if (!OK_TYPES.includes(ext)) return `"${file.name}" is a .${ext || '?'} file. Use .txt, .md or a text-based .pdf${ext === 'docx' || ext === 'doc' ? ' (save the Word file as PDF)' : ''}.`;
  return null;
}
