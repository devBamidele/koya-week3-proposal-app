import type { Status } from '../../lib/types';
import type { Profile, ProposalRow } from './data';
import { firstName } from './format';

export const STAGE: Record<Status, { word: string; stock: string; failed?: boolean }> = {
  draft: { word: 'Draft', stock: 'var(--stock-draft)' },
  changes_requested: { word: 'Changes asked', stock: 'var(--stock-draft)' },
  in_review: { word: 'In review', stock: 'var(--stock-review)' },
  approved: { word: 'Approved', stock: 'var(--stock-approved)' },
  sent: { word: 'Sent', stock: 'var(--stock-sent)' },
  delivery_failed: { word: 'Send failed', stock: 'var(--red-wash)', failed: true },
};

/** Whose desk the proposal is on, in a few words. */
export function withWhom(p: Pick<ProposalRow, 'status' | 'owner_id'>, people: Map<string, Profile>): string {
  const owner = people.get(p.owner_id)?.full_name ?? 'Salesperson';
  switch (p.status) {
    case 'draft':
      return `${firstName(owner)} (drafting)`;
    case 'changes_requested':
      return `${firstName(owner)} (changes)`;
    case 'in_review':
      return 'Approvers';
    case 'approved':
      return `${firstName(owner)} (to send)`;
    case 'delivery_failed':
      return `${firstName(owner)} (resend)`;
    case 'sent':
      return 'Client';
  }
}

/** Does this proposal need the signed-in person to act? */
export function needsMe(p: Pick<ProposalRow, 'status' | 'owner_id'>, me: Profile): boolean {
  if (me.role === 'approver') return p.status === 'in_review' && p.owner_id !== me.user_id;
  return p.owner_id === me.user_id && ['draft', 'changes_requested', 'approved', 'delivery_failed'].includes(p.status);
}
