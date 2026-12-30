// One rule for splitting a price into its lead amount and the terms after it, shared by the app, the PDF
// and the email so all three show the same figure: "£18,500 fixed fee, 50% …" → "£18,500" + "fixed fee, 50% …".
// No clear leading amount (e.g. "To be confirmed") → lead is empty and the whole text is shown as written.
const AMOUNT = String.raw`(?:[£$€₦]|(?:GBP|USD|EUR|NGN|CAD|AUD|ZAR|KES|GHS|INR)\s?)\s?\d[\d,]*(?:\.\d+)?(?:\s?(?:[kKmM]|million|bn)\b)?`;
const LEAD = new RegExp(String.raw`^\s*(${AMOUNT})(?![\d.,])([\s,:–—-]*)([\s\S]*)$`);
/** A second amount straight after the first ("£15–20k", "£12,000 - £15,000", "£12k to £15k") means a range. */
const RANGE_REST = /^(?:to\b|or\b|\/)?\s*(?:[£$€₦]|[A-Z]{3}\s?)?\s?\d/i;

export function splitPrice(text: string): { lead: string; rest: string } {
  const m = LEAD.exec(text);
  if (!m) return { lead: '', rest: text.trim() };
  const [, lead, sep, rest] = m;
  // A range must never lose its upper end in the headline: show the whole text as written instead.
  const dashed = /[–—-]/.test(sep);
  if ((dashed && /^\s*(?:[£$€₦]|[A-Z]{3}\s?)?\s?\d/i.test(rest)) || (!dashed && RANGE_REST.test(rest) && /^\s*(?:to|or|\/)/i.test(rest))) {
    return { lead: '', rest: text.trim() };
  }
  return { lead: lead.trim(), rest: rest.trim() };
}
