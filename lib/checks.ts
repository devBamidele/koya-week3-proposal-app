// "Claude proposes, code checks." Every figure Claude writes is compared with what the salesperson
// actually entered. Nothing here calls the model; it is plain, testable code.
import type { Flag } from './types.js';

export type FigureClass = 'money' | 'percent' | 'duration' | 'date' | 'plain';
export interface Figure {
  raw: string; // as written, e.g. "$12k"
  value: number; // 12000
  cls: FigureClass;
  unit: string; // 'weeks' for durations, 'GBP' for money with a stated currency, a year for dates, '' otherwise
}

const CURRENCY_SYMBOL = '[$€£₦¥]';
const CURRENCY_CODE = '(?:USD|NGN|GBP|EUR|CAD|KES|GHS|ZAR)';
const MAGNITUDE = '(?:k|m|bn|million|thousand|billion)';
const DURATION = '(?:hours?|hrs?|days?|weeks?|wks?|months?|mos?|years?|yrs?|quarters?|sprints?)';

// One pattern, many shapes: "$12,000", "₦4.5m", "USD 3,000", "3,000 USD", "30%", "8 weeks", "8-week", "1500".
const FIGURE = new RegExp(
  `(?:(${CURRENCY_SYMBOL})\\s?|(${CURRENCY_CODE})\\s?)?` + // optional currency before
    `(\\d{1,3}(?:,\\d{3})+|\\d+)(?:\\.(\\d+))?` + // the number (with thousands separators)
    `(?:\\s?(${MAGNITUDE})\\b)?` + // optional magnitude
    `(?:\\s?(%)|\\s?-?\\s?(${DURATION})\\b|\\s?(${CURRENCY_CODE})\\b)?`, // optional %, duration, or trailing currency
  'gi',
);

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const MONTH = '(january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sept?|oct|nov|dec)\\.?';
// "31 January", "31st Jan 2027", "January 31", "Jan 31st, 2027". Read as one date, not as the numbers 31 and 2027.
const DATE = new RegExp(
  `\\b(?:(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?${MONTH}|${MONTH}\\s+(\\d{1,2})(?:st|nd|rd|th)?)\\b(?:,?\\s+(\\d{4})\\b)?`,
  'gi',
);

const SYMBOL_CODE: Record<string, string> = { $: 'USD', '€': 'EUR', '£': 'GBP', '₦': 'NGN', '¥': 'JPY' };

const MULT: Record<string, number> = { k: 1e3, thousand: 1e3, m: 1e6, million: 1e6, bn: 1e9, billion: 1e9 };

function durationUnit(u: string): string {
  const s = u.toLowerCase();
  if (s.startsWith('h')) return 'hours';
  if (s.startsWith('d')) return 'days';
  if (s.startsWith('w')) return 'weeks';
  if (s.startsWith('mo')) return 'months';
  if (s.startsWith('y')) return 'years';
  if (s.startsWith('q')) return 'quarters';
  return 'sprints';
}

export function extractFigures(text: string): Figure[] {
  // Drop markdown list numbering ("1. ", "2) ") and gap markers before scanning: they are not claims.
  let clean = text.replace(/^\s*\d+[.)]\s/gm, '').replace(/\[\[GAP:[^\]]*\]\]/g, '');
  const out: Figure[] = [];
  // Dates first, then blank them out so their day and year aren't read again as plain numbers.
  // The intake stores the call date as 2026-12-21, which must match "21 December 2026" in the text.
  clean = clean.replace(/\b(\d{4})-(\d{2})-(\d{2})\b/g, (raw, year, mm, dd) => {
    const month = Number(mm), day = Number(dd);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) out.push({ raw, value: month * 100 + day, cls: 'date', unit: year });
    return ' ';
  });
  clean = clean.replace(DATE, (raw, d1, m1, m2, d2, year) => {
    const day = Number(d1 ?? d2);
    const month = MONTHS.indexOf(String(m1 ?? m2).slice(0, 3).toLowerCase()) + 1;
    if (day >= 1 && day <= 31 && month >= 1) out.push({ raw: raw.trim(), value: month * 100 + day, cls: 'date', unit: year ?? '' });
    return ' ';
  });
  for (const m of clean.matchAll(FIGURE)) {
    const [raw, sym, codeBefore, int, frac, mag, pct, dur, codeAfter] = m;
    let value = Number(int.replace(/,/g, '') + (frac ? `.${frac}` : ''));
    if (mag) value *= MULT[mag.toLowerCase()] ?? 1;
    const cls: FigureClass = sym || codeBefore || codeAfter ? 'money' : pct ? 'percent' : dur ? 'duration' : mag ? 'money' : 'plain';
    const currency = sym ? SYMBOL_CODE[sym] : (codeBefore ?? codeAfter ?? '').toUpperCase();
    out.push({ raw: raw.trim(), value: Math.round(value * 100) / 100, cls, unit: dur ? durationUnit(dur) : cls === 'money' ? currency : '' });
  }
  return out;
}

/**
 * Plain numbers of 10 or less without a unit are ignored: they are almost always counting
 * ("3 phases", "Phase 2"). Anything with money, %, a duration, or a value above 10 is checked.
 */
export function isChecked(f: Figure): boolean {
  return f.cls !== 'plain' || f.value > 10;
}

function matches(f: Figure, pool: Figure[]): boolean {
  return pool.some((p) => {
    if (p.value !== f.value) return false;
    if (f.cls === 'duration') return p.cls === 'duration' && p.unit === f.unit; // "8 months" must not pass on "8 weeks"
    if (f.cls === 'date') return p.cls === 'date' && (!f.unit || !p.unit || f.unit === p.unit); // same day and month; year if both give one
    // Money must be backed by money in the same currency when both state one ("$18,500" must not pass on "£18,500"),
    // or by a bare number ("12000" supports "$12,000"); never by a percentage or a duration ("£50" must not pass on "50%").
    if (f.cls === 'money') return (p.cls === 'money' && (!f.unit || !p.unit || f.unit === p.unit)) || p.cls === 'plain';
    if (f.cls === 'percent') return p.cls === 'percent'; // "50%" needs a percentage, not "£50" or "50 users"
    return true; // a bare number: the same value anywhere in the source counts
  });
}

/**
 * Check one section's figures.
 * - Found in the intake: fine.
 * - Found only in supporting material: blocking. Old proposals for other clients contain other clients' prices.
 * - Found nowhere: blocking. Claude made it up, or computed it.
 * Both can be confirmed by a person (logged), because a correct figure can still legitimately come from notes.
 */
export function checkFigures(sectionText: string, intakeText: string, supportingText: string): Flag[] {
  const intakeFigs = extractFigures(intakeText);
  const supportFigs = extractFigures(supportingText);
  const seen = new Set<string>();
  const flags: Flag[] = [];
  for (const f of extractFigures(sectionText)) {
    if (!isChecked(f)) continue;
    const key = `${f.cls}:${f.value}:${f.unit}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (matches(f, intakeFigs)) continue;
    if (matches(f, supportFigs)) {
      flags.push({
        kind: 'figure',
        token: f.raw,
        blocking: true,
        text: `"${f.raw}" comes from the supporting material, not this client's intake. Confirm it applies to this client.`,
      });
    } else {
      flags.push({
        kind: 'figure',
        token: f.raw,
        blocking: true,
        text: `"${f.raw}" is not in the intake or the supporting material. Check it or remove it.`,
      });
    }
  }
  return flags;
}

export const GAP_MARKER = /\[\[GAP:\s*([^\]]+?)\s*\]\]/g;

export function findGapMarkers(text: string): string[] {
  return [...text.matchAll(GAP_MARKER)].map((m) => m[1]);
}

export function gapFlags(text: string): Flag[] {
  return findGapMarkers(text).map((g) => ({ kind: 'gap' as const, blocking: true, text: g }));
}

/** Claude reports which supporting documents a section drew on; check the names are real. */
export function sourceFlags(claimed: string[], available: string[]): Flag[] {
  const names = new Set(available.map((n) => n.toLowerCase()));
  return claimed
    .filter((c) => !names.has(c.toLowerCase()))
    .map((c) => ({ kind: 'source' as const, blocking: false, text: `Claude cited "${c}", which is not one of the supporting documents.` }));
}

/** Keep any confirmations a person already gave for the same figure, so re-checking an edit doesn't undo them. */
export function carryConfirmations(next: Flag[], previous: Flag[]): Flag[] {
  const confirmed = new Set(previous.filter((f) => f.kind === 'figure' && f.confirmed).map((f) => f.token));
  return next.map((f) => (f.kind === 'figure' && f.token && confirmed.has(f.token) ? { ...f, confirmed: true } : f));
}

/**
 * After the intake or the supporting material changes: keep a confirmation only where the figure's basis is
 * unchanged (same figure, same finding). "Confirmed: it comes from the notes" must not survive the notes being
 * removed, and a confirmation given against the old price must not survive a new price.
 */
export function carrySameBasis(next: Flag[], previous: Flag[]): Flag[] {
  const confirmed = new Set(previous.filter((f) => f.kind === 'figure' && f.confirmed).map((f) => `${f.token}\u0000${f.text}`));
  return next.map((f) => (f.kind === 'figure' && confirmed.has(`${f.token}\u0000${f.text}`) ? { ...f, confirmed: true } : f));
}

export function isBlocking(f: Flag): boolean {
  return f.blocking && !f.confirmed;
}
