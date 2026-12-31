// Client delivery email, built from the Koya client email template, sent through Resend.
import { Resend } from 'resend';
import { AppError, redactEmails } from './errors.js';
import { splitPrice } from './price.js';
import type { Intake } from './types.js';

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

// Email-safe version of the app's gallery look: warm white ground, ink, stone, hairlines, the price amount set
// large with its terms beneath, and the one red dot for "issued". Web fonts don't load reliably in email
// clients, so Hanken Grotesk falls back to Helvetica/Arial and Newsreader to Georgia.
const C = { ground: '#fbfaf7', ink: '#141414', ink2: '#34312d', stone: '#66615a', rule: '#e4e0d9', red: '#c8102e' };
const SANS = "'Hanken Grotesk','Helvetica Neue',Helvetica,Arial,sans-serif";
const SERIF = "Newsreader,Georgia,'Times New Roman',serif";

/** "31 March 2027", as shown to clients. */
export const clientDate = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

/** `replaces`: when this is a revised version, the date the version it replaces was sent. */
export function clientEmail(intake: Intake, link: string, ref: string, approvedAt?: string, validUntil?: string, replaces?: string, sameRecipient = true) {
  const subject = `${replaces ? 'Updated proposal' : 'Proposal'} for ${intake.company_name} (${ref})`;
  const updateLine = !replaces ? ''
    : sameRecipient ? `This is an updated version of your proposal. It replaces the one we sent on ${clientDate(replaces)}, and the earlier link now shows this version too.`
    : `This is an updated version of the proposal first sent on ${clientDate(replaces)}.`;
  const price = intake.estimated_pricing.replace(/\s+/g, ' ').trim();
  const time = intake.proposed_timeline.replace(/\s+/g, ' ').trim();
  const { lead, rest } = splitPrice(price);
  const issued = approvedAt ? new Date(approvedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }) : '';

  // Plain-text part: the client email template, word for word, plus the two key facts.
  const text = `Hi ${intake.client_name},

${updateLine ? `${updateLine}\n\n` : ''}Thanks again for taking the time to speak with us. Based on our conversation, we have put together a customized proposal for your review.

Proposal ${ref}
Estimated price: ${price}
Timeline: ${time}

You can view the proposal here: ${link}${validUntil ? `\nThe link is valid until ${clientDate(validUntil)}.` : ''}

This document outlines the project scope, timeline, pricing details, and recommended approach.

If you have any questions or would like to make adjustments, feel free to reach out. We are happy to iterate with you.

Looking forward to hearing your thoughts.

Best regards,

${intake.salesperson_name}
Koya Talent`;

  const p = (t: string) => `<p style="margin:0 0 16px;font-family:${SERIF};font-size:17px;line-height:1.6;color:${C.ink}">${t}</p>`;
  const label = (t: string) => `<div style="font-family:${SANS};font-size:13px;line-height:1.3;color:${C.stone};margin:0 0 6px">${t}</div>`;
  const row = (inner: string, last = false) => `<tr><td style="padding:16px 0 18px;border-bottom:1px solid ${last ? C.ink : C.rule}">${inner}</td></tr>`;
  const priceBlock = lead
    ? `<div style="font-family:${SANS};font-size:${lead.length > 8 ? 40 : 56}px;line-height:1.05;letter-spacing:-1px;color:${C.ink}">${esc(lead)}</div>${rest ? `<div style="font-family:${SANS};font-size:15px;line-height:1.45;color:${C.ink2};margin-top:8px">${esc(rest)}</div>` : ''}`
    : `<div style="font-family:${SANS};font-size:18px;line-height:1.4;color:${C.ink}">${esc(price)}</div>`;

  const html = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light only"><title>${esc(subject)}</title>
<style>
@media (max-width:540px){ .sheet{padding:28px 20px !important} h1{font-size:28px !important} }
</style></head>
<body style="margin:0;padding:0;background:${C.ground}">
<div style="display:none;max-height:0;overflow:hidden;opacity:0">${esc(`${ref}: ${price.replace(/[.\s]+$/, '')}. ${time}`)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${C.ground}"><tr><td align="center" style="padding:12px">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:600px;background:${C.ground}">
<tr><td class="sheet" style="padding:36px 32px 28px">

  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-bottom:1px solid ${C.rule}"><tr>
    <td style="padding:0 0 14px;font-family:${SANS};font-size:15px;font-weight:600;color:${C.ink}">Koya Talent</td>
    <td align="right" style="padding:0 0 14px;font-family:${SANS};font-size:13px;color:${C.stone}">${esc(ref)}</td>
  </tr></table>

  <h1 style="margin:40px 0 10px;font-family:${SERIF};font-size:34px;line-height:1.1;font-weight:normal;letter-spacing:-0.3px;color:${C.ink}">${replaces ? 'Updated proposal' : 'Proposal'} for ${esc(intake.company_name)}</h1>
  <p style="margin:0 0 28px;font-family:${SERIF};font-style:italic;font-size:17px;line-height:1.4;color:${C.stone}">for ${esc(intake.client_name)}</p>

  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-top:1px solid ${C.ink}">
    ${row(`${label('Estimated price')}${priceBlock}`)}
    ${row(`${label('Timeline')}<div style="font-family:${SANS};font-size:15px;line-height:1.5;color:${C.ink}">${esc(time)}</div>`, !issued)}
    ${issued ? row(`${label('Issued')}<div style="font-family:${SANS};font-size:15px;line-height:1.5;color:${C.ink}"><span style="display:inline-block;width:9px;height:9px;border-radius:50%;background:${C.red};margin-right:8px;vertical-align:1px"></span>${esc(issued)}</div>`, true) : ''}
  </table>

  <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:28px 0 32px"><tr>
    <td style="background:${C.ink};border-radius:2px"><a href="${esc(link)}" style="display:inline-block;padding:15px 24px;font-family:${SANS};font-size:15px;font-weight:600;color:${C.ground};text-decoration:none">View proposal ${esc(ref)} &rarr;</a></td>
  </tr></table>

  ${p(`Hi ${esc(intake.client_name)},`)}
  ${updateLine ? p(`<strong>${esc(updateLine)}</strong>`) : ''}
  ${p('Thanks again for taking the time to speak with us. Based on our conversation, we have put together a customized proposal for your review.')}
  ${p('This document outlines the project scope, timeline, pricing details, and recommended approach.')}
  ${p('If you have any questions or would like to make adjustments, feel free to reach out. We are happy to iterate with you.')}
  ${p('Looking forward to hearing your thoughts.')}
  <p style="margin:24px 0 0;font-family:${SERIF};font-size:17px;line-height:1.6;color:${C.ink}">Best regards,</p>
  <p style="margin:12px 0 0;font-family:${SERIF};font-size:17px;line-height:1.5;font-weight:bold;color:${C.ink}">${esc(intake.salesperson_name)}</p>
  <p style="margin:0;font-family:${SERIF};font-size:17px;line-height:1.5;color:${C.stone}">Koya Talent</p>

  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin-top:36px;border-top:1px solid ${C.rule}"><tr>
    <td style="padding:16px 0 0;font-family:${SANS};font-size:12px;line-height:1.55;color:${C.stone}">Reply to this email to reach ${esc(intake.salesperson_name)}.<br>If the button does not work, copy this link: <span style="word-break:break-all;color:${C.ink}">${esc(link)}</span>${validUntil ? `<br>The link is valid until ${esc(clientDate(validUntil))}.` : ''}</td>
  </tr></table>

</td></tr></table>
</td></tr></table>
</body></html>`;
  return { subject, text, html };
}

/** How long to wait for the email service before treating the outcome as unknown (well inside the function's 60 s limit). */
export const EMAIL_TIMEOUT_MS = 20_000;

/** Resend's test inbox: it accepts any email and marks it delivered, without a person receiving it. */
export const TEST_INBOX = 'delivered@resend.dev';

/**
 * Turn an email-service failure into a plain message, and say whether the email MAY have gone out.
 * - Definitely not sent (a 4xx refusal, or a 429 limit): safe to send again with a NEW idempotency key.
 * - Unknown (no answer, a timeout, a 5xx, or a 409 about the idempotency key): the email may have left.
 *   The retry must reuse the SAME key and the same email, so the service returns the first result instead of
 *   delivering a second copy. That only holds while the service keeps the key: 24 hours.
 */
export function classifyEmailFailure(err: { statusCode: number | null; name?: string; message?: string }): AppError {
  const code = err.statusCode ?? 0;
  const msg = redactEmails(err.message ?? 'unknown error');
  const uncertain = code === 0 || code >= 500 || code === 409;
  if (uncertain) {
    const why = code === 409 && err.name === 'invalid_idempotent_request'
      ? 'An earlier attempt for this proposal already reached the email service with different details, so it may have been delivered.'
      : 'The email service did not confirm the send, so the email may or may not have reached the client.';
    const action = code === 409 && err.name === 'invalid_idempotent_request'
      ? 'Check the Resend dashboard for this proposal before sending again.'
      : 'Send again: it repeats the same email with the same key, so the client will not get a second copy. If the first try was over 24 hours ago, check the Resend dashboard first.';
    return new AppError(504, 'send', why, action, { statusCode: code || null, name: err.name, error: msg.slice(0, 300), uncertain: true });
  }
  // Resend's test mode only delivers to the account owner's address: the most likely failure in this setup.
  const testMode = code === 403 || /only send testing emails|verify a domain/i.test(msg);
  if (testMode) {
    return new AppError(502, 'send', 'The email service is in test mode, so it only delivers to the account owner, not to this address.',
      `To try a send, change the client email to ${TEST_INBOX} (it accepts the email without delivering it), then send it for approval again. The client has not been emailed.`,
      { statusCode: code, name: err.name, uncertain: false, testMode: true });
  }
  const action =
    code === 422 || code === 400
        ? 'Check the client email address on the intake, then send again.'
        : code === 429
          ? 'The email service is limiting requests. Wait a minute and send again.'
          : 'Send again. If it keeps failing, check the Resend dashboard.';
  return new AppError(502, 'send', `The email service refused the message: ${msg}`, `${action} The client has not been emailed.`, { statusCode: code, name: err.name, uncertain: false });
}

type SendFn = (payload: Record<string, unknown>, opts: { idempotencyKey: string }) => Promise<{ data: { id: string } | null; error: { statusCode: number | null; name?: string; message?: string } | null }>;

/**
 * Send once, with an idempotency key the caller keeps for every retry of an unknown outcome (see classifyEmailFailure).
 * Throws an AppError whose detail.uncertain says whether the email may have gone out.
 */
export async function sendClientEmail(
  opts: { to: string; replyTo: string; subject: string; text: string; html: string; idempotencyKey: string },
  sendFn?: SendFn,
  timeoutMs = EMAIL_TIMEOUT_MS,
): Promise<string> {
  let send = sendFn;
  if (!send) {
    const key = process.env.RESEND_API_KEY;
    if (!key) throw new AppError(500, 'send', 'The server has no email key.', 'Add RESEND_API_KEY to the Vercel environment variables and redeploy.', { uncertain: false });
    const resend = new Resend(key);
    send = (payload, o) => resend.emails.send(payload as unknown as Parameters<typeof resend.emails.send>[0], o) as ReturnType<SendFn>;
  }
  const from = process.env.EMAIL_FROM || 'Koya Talent Proposals <onboarding@resend.dev>';
  let timer: ReturnType<typeof setTimeout> | undefined;
  let res: Awaited<ReturnType<SendFn>>;
  try {
    res = await Promise.race([
      send({ from, to: [opts.to], replyTo: opts.replyTo, subject: opts.subject, text: opts.text, html: opts.html }, { idempotencyKey: opts.idempotencyKey }),
      new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error(`no answer after ${timeoutMs / 1000} s`)), timeoutMs); }),
    ]);
  } catch (err) {
    // A thrown error or our own timeout: the request may still have reached the service.
    throw classifyEmailFailure({ statusCode: null, name: 'no_answer', message: String(err) });
  } finally {
    clearTimeout(timer);
  }
  if (res.error || !res.data) throw classifyEmailFailure(res.error ?? { statusCode: null, message: 'empty answer' });
  return res.data.id;
}
