// Tell the person who has to act next: an approver when a proposal is waiting, the salesperson when it is approved
// or sent back. The app shows it straight away (live pop-up); this adds an email for when they're not in the app.
// Best effort: a notification never blocks or undoes the action it follows, and its outcome is always logged.
import { db, logEvent } from './db.js';
import { sendClientEmail } from './email.js';
import type { Ctx } from './http.js';

/** Addresses reserved for examples and tests (RFC 2606): they can't receive email, so sending would only fail. */
export const isTestAddress = (email: string) => /@(?:[a-z0-9-]+\.)*(?:example\.(?:com|org|net)|[a-z0-9-]+\.(?:test|example|invalid|localhost))$/i.test(email.trim());

export interface Person { user_id: string; full_name: string; email: string }

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** Who to tell. Submit: every approver except the proposal's owner. Approve or send back: the owner. Never the person acting. */
export async function recipients(kind: 'submit' | 'approve' | 'request_changes', ownerId: string, actorId: string): Promise<Person[]> {
  const q = db().from('profiles').select('user_id, full_name, email');
  const { data, error } = kind === 'submit' ? await q.eq('role', 'approver') : await q.eq('user_id', ownerId);
  if (error) throw new Error(error.message);
  return ((data ?? []) as Person[]).filter((p) => p.user_id !== actorId && (kind !== 'submit' || p.user_id !== ownerId));
}

export async function notify(ctx: Ctx, opts: {
  kind: 'submit' | 'approve' | 'request_changes';
  proposal: { id: string; ref: string; owner_id: string; version: number };
  subject: string;
  lines: string[];
}): Promise<void> {
  const { kind, proposal: p } = opts;
  try {
    const people = await recipients(kind, p.owner_id, ctx.user.id);
    if (!people.length) return;
    const appUrl = (process.env.APP_URL ?? '').replace(/\/$/, '');
    const link = `${appUrl}/proposals/${p.id}`;
    const text = `${opts.lines.join('\n\n')}\n\nOpen it: ${link}\n\nKoya Talent Proposals`;
    const html = `<div style="font-family:Helvetica,Arial,sans-serif;font-size:15px;line-height:1.5;color:#141414">${opts.lines.map((l) => `<p style="margin:0 0 12px">${esc(l)}</p>`).join('')}<p style="margin:16px 0"><a href="${esc(link)}" style="display:inline-block;padding:10px 16px;background:#141414;color:#fbfaf7;text-decoration:none;border-radius:2px">Open ${esc(p.ref)}</a></p><p style="margin:0;color:#66615a;font-size:13px">Koya Talent Proposals</p></div>`;
    const emailed: string[] = [];
    const skipped: string[] = [];
    const failed: string[] = [];
    for (const person of people) {
      if (isTestAddress(person.email)) { skipped.push(person.full_name); continue; }
      try {
        // One key per notification and person: a retried request can't email twice.
        await sendClientEmail({ to: person.email, replyTo: ctx.user.email, subject: opts.subject, text, html, idempotencyKey: `notify/${p.id}/${kind}/${p.version}/${person.user_id}` }, undefined, 6000);
        emailed.push(person.full_name);
      } catch (err) {
        failed.push(`${person.full_name} (${String((err as Error).message ?? err).slice(0, 120)})`);
      }
    }
    const parts = [
      emailed.length ? `Emailed ${emailed.join(', ')}.` : '',
      skipped.length ? `Not emailed: ${skipped.join(', ')}, because a test address can't receive email. They see it in the app straight away.` : '',
      failed.length ? `Email failed for ${failed.join('; ')}. They still see it in the app.` : '',
    ].filter(Boolean);
    await logEvent({
      proposal_id: p.id, actor_id: ctx.user.id, step: 'notify', outcome: failed.length ? 'failed' : skipped.length && !emailed.length ? 'blocked' : 'ok',
      message: `Notification "${opts.subject}": ${parts.join(' ')}`, action: failed.length ? 'No action needed for the proposal; check the email settings if this keeps happening.' : null,
      detail: { kind, emailed: emailed.length, skipped: skipped.length, failed: failed.length },
    });
  } catch (err) {
    console.error('[notify-failed]', kind, p.id, err);
  }
}
