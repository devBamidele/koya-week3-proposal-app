// "Claude proposes, code checks." Every figure Claude writes is compared with what the salesperson
// actually entered. Nothing here calls the model; it is plain, testable code.
import type { Flag } from './types.js';

export type FigureClass = 'money' | 'percent' | 'duration' | 'plain';
export interface Figure {
  raw: string; // as written, e.g. "$12k"
  value: number; // 12000
  cls: FigureClass;
  unit: string; // 'weeks' for durations, '' otherwise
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
  const clean = text.replace(/^\s*\d+[.)]\s/gm, '').replace(/\[\[GAP:[^\]]*\]\]/g, '');
  const out: Figure[] = [];
  for (const m of clean.matchAll(FIGURE)) {
    const [raw, sym, codeBefore, int, frac, mag, pct, dur, codeAfter] = m;
    let value = Number(int.replace(/,/g, '') + (frac ? `.${frac}` : ''));
    if (mag) value *= MULT[mag.toLowerCase()] ?? 1;
    const cls: FigureClass = sym || codeBefore || codeAfter ? 'money' : pct ? 'percent' : dur ? 'duration' : mag ? 'money' : 'plain';
    out.push({ raw: raw.trim(), value: Math.round(value * 100) / 100, cls, unit: dur ? durationUnit(dur) : '' });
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
    return true; // money/percent/plain: the same value anywhere in the source counts ("12000" supports "$12,000")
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

export function isBlocking(f: Flag): boolean {
  return f.blocking && !f.confirmed;
}
