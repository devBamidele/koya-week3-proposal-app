// Intake validation. Runs on the server for every create or intake change (the browser runs the same rules for instant feedback).
import { INTAKE_LABELS, type Intake } from './types.js';

/** Fields the form refuses to submit without: nobody can be sent a proposal without them. */
export const REQUIRED: (keyof Intake)[] = ['client_name', 'client_email', 'company_name', 'salesperson_name'];

/**
 * Fields that may be blank. A blank one becomes a marked gap in the draft and blocks approval,
 * because inventing a scope, timeline or price is worse than asking.
 */
export const GAP_FIELDS: (keyof Intake)[] = [
  'date_of_call',
  'client_needs_summary',
  'project_scope',
  'goals_and_objectives',
  'recommended_services',
  'proposed_timeline',
  'estimated_pricing',
];

/** Per-field character cap: generous for real notes (~600 words), small enough to stop a pasted novel from costing a fortune. */
export const FIELD_MAX = 4000;
/** Price and timeline are printed in full at the top of the PDF, so they must stay short. 600 characters is about 90 words. */
export const COMMITMENT_MAX = 600;
export const maxFor = (key: keyof Intake): number => (key === 'estimated_pricing' || key === 'proposed_timeline' ? COMMITMENT_MAX : FIELD_MAX);
/**
 * Fewer letters or digits than this and a field is treated as a gap ("?", "-", "x"). Two, not four: real answers
 * are often two or three letters ("AI", "UX", "SEO", "CRM"), and filler words are caught by the list below instead.
 */
export const MIN_MEANINGFUL_CHARS = 2;
const PLACEHOLDERS = /^(tbd|tbc|n\/?a|none|nil|na|-+|\?+|\.+|x+|todo|unknown|to be confirmed|to be decided|not sure|same as above)\.?$/i;

export interface IntakeResult {
  intake: Intake;
  errors: Partial<Record<keyof Intake, string>>; // refuse to save
  gaps: (keyof Intake)[]; // save, but mark and block approval
  warnings: Partial<Record<keyof Intake, string>>; // save, shown to the salesperson
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function normalise(raw: Record<string, unknown>): Intake {
  const out = {} as Intake;
  for (const key of Object.keys(INTAKE_LABELS) as (keyof Intake)[]) {
    const v = raw[key];
    // Trim, collapse Windows line endings, strip zero-width characters that sneak in from copy-paste.
    out[key] = typeof v === 'string' ? v.replace(/\r\n?/g, '\n').replace(/[\u200B-\u200D\uFEFF]/g, '').trim() : '';
  }
  out.client_email = out.client_email.toLowerCase();
  return out;
}

export function isBlankish(value: string): boolean {
  const v = value.trim();
  const meaningful = (v.match(/[\p{L}\p{N}]/gu) ?? []).length;
  return (meaningful < MIN_MEANINGFUL_CHARS && !/\d/.test(v)) || PLACEHOLDERS.test(v); // a lone number ("8") is real
}

/** today is passed in so tests are deterministic. */
export function validateIntake(raw: Record<string, unknown>, today = new Date()): IntakeResult {
  const intake = normalise(raw);
  const errors: IntakeResult['errors'] = {};
  const warnings: IntakeResult['warnings'] = {};
  const gaps: (keyof Intake)[] = [];

  for (const key of REQUIRED) {
    if (!intake[key]) errors[key] = `${INTAKE_LABELS[key]} is required.`;
  }
  if (intake.client_email && !EMAIL.test(intake.client_email)) {
    errors.client_email = 'This does not look like an email address.';
  }
  for (const key of Object.keys(intake) as (keyof Intake)[]) {
    if (intake[key].length > maxFor(key)) {
      errors[key] = `${INTAKE_LABELS[key]} is ${intake[key].length} characters; the limit is ${maxFor(key)}. Move detail into supporting material.`;
    }
  }

  if (intake.date_of_call) {
    const d = parseIsoDate(intake.date_of_call);
    if (!d) {
      errors.date_of_call = 'Use a real date (YYYY-MM-DD).';
    } else {
      const days = (today.getTime() - d.getTime()) / 86_400_000;
      if (days < -1) errors.date_of_call = 'The call date is in the future.';
      else if (days > 365) warnings.date_of_call = 'The call was over a year ago. Check the date.';
    }
  }

  for (const key of GAP_FIELDS) {
    if (!errors[key] && isBlankish(intake[key])) gaps.push(key);
  }

  // A price with no digits ("competitive", "to discuss") can't be put in front of a client as a price.
  if (!gaps.includes('estimated_pricing') && !/\d/.test(intake.estimated_pricing)) {
    warnings.estimated_pricing = 'No amount found. The pricing section will show exactly this text.';
  }
  return { intake, errors, gaps, warnings };
}

/** Strict YYYY-MM-DD that must round-trip (rejects 2026-02-30). */
export function parseIsoDate(s: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return null;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3] ? d : null;
}
