// One rule for splitting a price into its lead amount and the terms after it, shared by the app, the PDF
// and the email so all three show the same figure: "£18,500 fixed fee, 50% …" → "£18,500" + "fixed fee, 50% …".
// No clear leading amount (e.g. "To be confirmed") → lead is empty and the whole text is shown as written.
export function splitPrice(text: string): { lead: string; rest: string } {
  const m = /^\s*((?:[£$€₦]|[A-Z]{3}\s?)\s?\d[\d,]*(?:\.\d+)?(?:\s?(?:k|m|million|bn))?)\b[\s,:–—-]*(.*)$/is.exec(text);
  return m ? { lead: m[1].trim(), rest: m[2].trim() } : { lead: '', rest: text.trim() };
}
