// Must-fix 5 (30 Dec): the price headline must never drop part of a commitment.
import { describe, expect, it } from 'vitest';
import { splitPrice } from '../lib/price';

describe('splitPrice', () => {
  it('a single amount becomes the headline, with its terms beneath', () => {
    expect(splitPrice('£18,500 fixed fee, 50% on signature and 50% on launch.')).toEqual({ lead: '£18,500', rest: 'fixed fee, 50% on signature and 50% on launch.' });
    expect(splitPrice('₦4,500,000 fixed fee (50% on kickoff)')).toEqual({ lead: '₦4,500,000', rest: 'fixed fee (50% on kickoff)' });
    expect(splitPrice('NGN 12,500,000.00 total')).toEqual({ lead: 'NGN 12,500,000.00', rest: 'total' });
    expect(splitPrice('£18.5k fixed')).toEqual({ lead: '£18.5k', rest: 'fixed' });
    expect(splitPrice('£5,000 per month')).toEqual({ lead: '£5,000', rest: 'per month' });
    expect(splitPrice('£3,000 / month')).toEqual({ lead: '£3,000', rest: '/ month' });
  });
  it('a range is never split: the whole text is shown as written', () => {
    for (const t of ['£15–20k', '£12,000 - £15,000', '£12k to £15k', '£2,000-£3,000 per month', '$10,000 or $12,000 with support']) {
      expect(splitPrice(t)).toEqual({ lead: '', rest: t });
    }
  });
  it('no clear leading amount: the whole text, as written', () => {
    for (const t of ['To be confirmed', 'from £5,000', 'Fee 5,000 one-off', 'Est 15000']) {
      expect(splitPrice(t)).toEqual({ lead: '', rest: t });
    }
  });
});
