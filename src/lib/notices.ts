// Which live changes deserve a pop-up, and for whom: only things the signed-in person has to act on or would want
// to know at once. Never their own actions.
import type { LiveEvent } from './live';

export interface NoticeProposal { id: string; ref: string; owner_id: string; company: string }
export interface Notice { id: number; proposalId: string; title: string; body: string; tone: 'info' | 'alert' }

export function noticeFor(
  e: LiveEvent,
  me: { user_id: string; role: 'sales' | 'approver' },
  p: NoticeProposal,
  nameOf: (userId: string | null) => string,
): Notice | null {
  if (!e.proposal_id || e.actor_id === me.user_id) return null;
  const actor = nameOf(e.actor_id);
  const mine = p.owner_id === me.user_id;
  const make = (title: string, body: string, tone: Notice['tone'] = 'info'): Notice => ({ id: e.id, proposalId: p.id, title, body, tone });
  if (e.outcome === 'ok') {
    if (e.step === 'submit' && me.role === 'approver' && !mine) return make('Waiting for your approval', `${actor} sent ${p.ref} (${p.company}) for approval.`);
    if (e.step === 'approve' && mine) return make('Approved', `${actor} approved ${p.ref}. It’s ready to send.`);
    if (e.step === 'request_changes' && mine) return make('Changes asked', `${actor} asked for changes on ${p.ref}.`, 'alert');
    if (e.step === 'client_view' && mine) return make('The client opened it', `${p.company} opened ${p.ref}.`);
    if (e.step === 'take_over' && e.detail?.from === me.user_id) return make('Taken over', `${actor} took over ${p.ref} from you.`, 'alert');
  }
  if (e.outcome === 'failed' && mine && ['send', 'pdf', 'sweep'].includes(e.step)) return make('Needs attention', `${p.ref}: ${e.message}`, 'alert');
  return null;
}
