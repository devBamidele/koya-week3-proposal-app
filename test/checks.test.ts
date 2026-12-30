import { describe, it, expect } from 'vitest';
import { extractFigures, checkFigures, findGapMarkers, carryConfirmations, sourceFlags } from '../lib/checks.js';
import { validateIntake, parseIsoDate } from '../lib/intake.js';

describe('extractFigures', () => {
  it('reads money in many shapes as the same value', () => {
    const v = (s: string) => extractFigures(s).map((f) => [f.value, f.cls]);
    expect(v('$12,000')).toEqual([[12000, 'money']]);
    expect(v('$12k')).toEqual([[12000, 'money']]);
    expect(v('USD 12,000')).toEqual([[12000, 'money']]);
    expect(v('12,000 USD')).toEqual([[12000, 'money']]);
    expect(v('₦4.5m')).toEqual([[4500000, 'money']]);
  });
  it('reads durations with their unit', () => {
    expect(extractFigures('within 8 weeks').map((f) => [f.value, f.unit])).toEqual([[8, 'weeks']]);
    expect(extractFigures('an 8-week build').map((f) => [f.value, f.unit])).toEqual([[8, 'weeks']]);
  });
  it('ignores list numbering and gap markers', () => {
    expect(extractFigures('1. Discovery\n2. Build')).toEqual([]);
    expect(extractFigures('[[GAP: price for 12 seats]]')).toEqual([]);
  });
});

describe('checkFigures', () => {
  const intake = 'Estimated pricing: $12,000 fixed fee. Timeline: 8 weeks. Goal: cut manual work by 30%.';
  it('passes figures copied from the intake, in any format', () => {
    expect(checkFigures('A fixed fee of $12k over 8 weeks, aiming for a 30% cut.', intake, '')).toEqual([]);
  });
  it('flags a figure that appears nowhere', () => {
    const f = checkFigures('We expect a 45% reduction.', intake, '');
    expect(f).toHaveLength(1);
    expect(f[0].blocking).toBe(true);
    expect(f[0].text).toMatch(/not in the intake/);
  });
  it('flags a changed unit (8 months vs 8 weeks)', () => {
    expect(checkFigures('Delivery in 8 months.', intake, '')).toHaveLength(1);
  });
  it('flags a price that only exists in supporting material', () => {
    const f = checkFigures('Similar work cost $50,000.', intake, 'Old proposal for Acme: $50,000');
    expect(f[0].text).toMatch(/supporting material/);
  });
  it('reads a date as one figure and matches it in any written form', () => {
    const src = 'Timeline: 6 weeks from kick-off on 12 January 2027.';
    expect(checkFigures('We would start on Jan 12th, 2027.', src, '')).toEqual([]);
    expect(checkFigures('Kick-off is 12 January.', src, '')).toEqual([]);
    const f = checkFigures('A discount applies if signed before 31 January.', src, '');
    expect(f).toHaveLength(1);
    expect(f[0].text).toMatch(/"31 January"/);
    expect(checkFigures('Kick-off on 12 January 2028.', src, '')).toHaveLength(1); // wrong year
    // The intake's ISO call date supports the date written out in words (found in the model trial).
    expect(checkFigures('Thank you for speaking with us on 21 December 2026.', 'Date of call: 2026-12-21', '')).toEqual([]);
    expect(checkFigures('Thank you for speaking with us on 21 December.', 'Date of call: 2026-12-21', '')).toEqual([]);
  });
  it('ignores small counting numbers', () => {
    expect(checkFigures('Three phases: Phase 1, Phase 2 and 3 workshops.', intake, '')).toEqual([]);
  });
  it('keeps a person\'s confirmation when the section is re-checked', () => {
    const first = checkFigures('We expect a 45% reduction.', intake, '');
    first[0].confirmed = true;
    const again = carryConfirmations(checkFigures('Now we expect a 45% reduction.', intake, ''), first);
    expect(again[0].confirmed).toBe(true);
  });
});

describe('gaps and sources', () => {
  it('finds gap markers', () => {
    expect(findGapMarkers('Price: [[GAP: pricing not provided]] and [[GAP:timeline]]')).toEqual(['pricing not provided', 'timeline']);
  });
  it('flags a cited document that does not exist', () => {
    expect(sourceFlags(['notes.txt', 'ghost.pdf'], ['Notes.txt'])).toHaveLength(1);
  });
});

describe('validateIntake', () => {
  const base = {
    client_name: 'Ada Obi', client_email: ' Ada@Example.com ', company_name: 'Brightline Logistics',
    salesperson_name: 'Tunde', date_of_call: '2026-12-20', client_needs_summary: 'Manual dispatch is slow',
    project_scope: 'Dispatch automation', goals_and_objectives: 'Fewer late deliveries', recommended_services: 'n8n build',
    proposed_timeline: '8 weeks', estimated_pricing: '$12,000',
  };
  const today = new Date('2026-12-28T12:00:00Z');
  it('accepts a complete intake and normalises the email', () => {
    const r = validateIntake(base, today);
    expect(r.errors).toEqual({});
    expect(r.gaps).toEqual([]);
    expect(r.intake.client_email).toBe('ada@example.com');
  });
  it('refuses missing required fields and bad email', () => {
    const r = validateIntake({ ...base, company_name: '', client_email: 'ada@' }, today);
    expect(Object.keys(r.errors).sort()).toEqual(['client_email', 'company_name']);
  });
  it('treats placeholders as gaps, not content', () => {
    const r = validateIntake({ ...base, estimated_pricing: 'TBD', proposed_timeline: '' }, today);
    expect(r.gaps.sort()).toEqual(['estimated_pricing', 'proposed_timeline']);
  });
  it('rejects impossible and future dates', () => {
    expect(parseIsoDate('2026-02-30')).toBeNull();
    expect(validateIntake({ ...base, date_of_call: '2027-03-01' }, today).errors.date_of_call).toMatch(/future/);
  });
  it('warns when the price has no amount', () => {
    expect(validateIntake({ ...base, estimated_pricing: 'competitive, to discuss' }, today).warnings.estimated_pricing).toBeTruthy();
  });
});

// Must-fix 6 (30 Dec): a figure must match the same KIND of figure, not just the same number.
describe('checkFigures: currency and figure type', () => {
  const intake = 'Estimated pricing: £18,500 fixed fee, 50% on signature. Timeline: 12 weeks.';
  it('a different currency for the same amount is flagged', () => {
    expect(checkFigures('The fee is $18,500.', intake, '')).toHaveLength(1);
    expect(checkFigures('The fee is GBP 18,500.', intake, '')).toEqual([]);
    expect(checkFigures('The fee is £18.5k.', intake, '')).toEqual([]);
  });
  it('money is not backed by a percentage or a duration, nor a percentage by money', () => {
    expect(checkFigures('A deposit of £50 on signature.', intake, '')).toHaveLength(1);
    expect(checkFigures('£12 per seat.', intake, '')).toHaveLength(1);
    expect(checkFigures('An 18,500% return.', intake, '')).toHaveLength(1);
  });
  it('a bare number in the intake still supports the same amount with a currency', () => {
    expect(checkFigures('A fee of $12,000.', 'Budget around 12000', '')).toEqual([]);
  });
});
