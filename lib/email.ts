// Client delivery email, built from the Koya client email template, sent through Resend.
import { Resend } from 'resend';
import { AppError } from './errors.js';
import type { Intake } from './types.js';

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

// Email-safe version of the app's look: office-white ground, white sheet, ink rules, typed fills, and
// the price and timeline on the approved (mint) stock with the violet stamp. Web fonts don't load reliably
// in email clients, so each face falls back to its nearest system font.
const C = { ground: '#eef0ec', sheet: '#ffffff', ink: '#1c2230', slate: '#4a5568', rule: '#c3cad3', approved: '#bfe2c9', stamp: '#5b3fa8' };
const SANS = "Archivo,'Helvetica Neue',Arial,sans-serif";
const TYPED = "'Courier Prime','Courier New',Courier,monospace";
const SERIF = "'Noto Serif',Georgia,'Times New Roman',serif";

export function clientEmail(intake: Intake, link: string, ref: string, approvedAt?: string) {
  const subject = `Proposal for ${intake.company_name} (${ref})`;
  const price = intake.estimated_pricing.replace(/\s+/g, ' ').trim();
  const time = intake.proposed_timeline.replace(/\s+/g, ' ').trim();
  const issued = approvedAt ? new Date(approvedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '';

  // Plain-text part: the client email template, word for word, plus the two key facts.
  const text = `Hi ${intake.client_name},

Thanks again for taking the time to speak with us. Based on our conversation, we have put together a customized proposal for your review.

Proposal ${ref}
Estimated price: ${price}
Timeline: ${time}

You can view the proposal here: ${link}

This document outlines the project scope, timeline, pricing details, and recommended approach.

If you have any questions or would like to make adjustments, feel free to reach out. We are happy to iterate with you.

Looking forward to hearing your thoughts.

Best regards,

${intake.salesperson_name}
Koya Talent`;

  const p = (t: string) => `<p style="margin:0 0 16px;font-family:${SERIF};font-size:16px;line-height:1.65;color:${C.ink}">${t}</p>`;
  const label = (t: string) => `<div style="font-family:${SANS};font-size:10px;line-height:1.3;font-weight:bold;letter-spacing:0.08em;text-transform:uppercase;color:${C.ink};margin:0 0 6px">${t}</div>`;
  const fig = (t: string) => `<div style="font-family:${TYPED};font-size:16px;line-height:1.35;font-weight:bold;color:${C.ink}">${esc(t)}</div>`;

  const html = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light only"><title>${esc(subject)}</title>
<style>
@media (max-width:540px){ .sheet{padding:24px 20px !important} .col{display:block !important;width:auto !important;border-left:0 !important} .col + .col{border-top:1px solid ${C.ink} !important} h1{font-size:22px !important} }
</style></head>
<body style="margin:0;padding:0;background:${C.ground}">
<div style="display:none;max-height:0;overflow:hidden;opacity:0">${esc(`${ref}: ${price}. ${time}`)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${C.ground}"><tr><td align="center" style="padding:28px 12px">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:600px;background:${C.sheet};border:1px solid ${C.rule}">
<tr><td class="sheet" style="padding:40px 44px">

  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-bottom:2px solid ${C.ink}"><tr>
    <td style="padding:0 0 10px;font-family:${SANS};font-size:11px;font-weight:bold;letter-spacing:0.08em;color:${C.ink}">KOYA TALENT</td>
    <td align="right" style="padding:0 0 10px;font-family:${TYPED};font-size:16px;font-weight:bold;color:${C.ink}">${esc(ref)}</td>
  </tr></table>

  <h1 style="margin:28px 0 22px;font-family:${SANS};font-size:26px;line-height:1.2;font-weight:bold;letter-spacing:-0.01em;color:${C.ink}">Proposal for ${esc(intake.company_name)}</h1>

  ${p(`Hi ${esc(intake.client_name)},`)}
  ${p('Thanks again for taking the time to speak with us. Based on our conversation, we have put together a customized proposal for your review.')}

  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 0;background:${C.approved};border:1px solid ${C.ink}"><tr>
    <td class="col" width="50%" valign="top" style="width:50%;padding:14px 16px 16px">${label('Estimated price')}${fig(price)}</td>
    <td class="col" width="50%" valign="top" style="width:50%;padding:14px 16px 16px;border-left:1px solid ${C.ink}">${label('Timeline')}${fig(time)}</td>
  </tr></table>
  ${issued ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td align="right" style="padding:8px 0 0">
    <span style="display:inline-block;padding:4px 8px;border:2px solid ${C.stamp};outline:1px solid ${C.stamp};outline-offset:2px;font-family:${SANS};font-size:10px;font-weight:bold;letter-spacing:0.1em;color:${C.stamp}">APPROVED FOR ISSUE <span style="font-family:${TYPED};font-weight:normal;letter-spacing:0">${esc(issued)}</span></span>
  </td></tr></table>` : ''}

  <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:22px 0 26px"><tr>
    <td style="background:${C.ink}"><a href="${esc(link)}" style="display:inline-block;padding:13px 20px;font-family:${SANS};font-size:15px;font-weight:bold;color:#ffffff;text-decoration:none">View proposal ${esc(ref)} &rarr;</a></td>
  </tr></table>

  ${p('This document outlines the project scope, timeline, pricing details, and recommended approach.')}
  ${p('If you have any questions or would like to make adjustments, feel free to reach out. We are happy to iterate with you.')}
  ${p('Looking forward to hearing your thoughts.')}
  <p style="margin:24px 0 0;font-family:${SERIF};font-size:16px;line-height:1.6;color:${C.ink}">Best regards,</p>
  <p style="margin:12px 0 0;font-family:${SERIF};font-size:16px;line-height:1.5;font-weight:bold;color:${C.ink}">${esc(intake.salesperson_name)}</p>
  <p style="margin:0;font-family:${SERIF};font-size:16px;line-height:1.5;color:${C.slate}">Koya Talent</p>

</td></tr></table>
<table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:600px"><tr>
  <td style="padding:16px 8px;font-family:${SANS};font-size:12px;line-height:1.5;color:${C.slate};text-align:center">Reply to this email to reach ${esc(intake.salesperson_name)}.<br>If the button does not work, copy this link: <span style="font-family:${TYPED};word-break:break-all;color:${C.ink}">${esc(link)}</span></td>
</tr></table>
</td></tr></table>
</body></html>`;
  return { subject, text, html };
}

/**
 * Send once. The idempotency key is the same for every retry of the same delivery attempt, so a
 * timed-out request that actually went through is not delivered twice (Resend keeps keys for 24 hours).
 */
export async function sendClientEmail(opts: { to: string; replyTo: string; subject: string; text: string; html: string; idempotencyKey: string }): Promise<string> {
  const key = process.env.RESEND_API_KEY;
  if (!key) throw new AppError(500, 'send', 'The server has no email key.', 'Add RESEND_API_KEY to the Vercel environment variables and redeploy.');
  const from = process.env.EMAIL_FROM || 'Koya Talent Proposals <onboarding@resend.dev>';
  let res;
  try {
    res = await new Resend(key).emails.send(
      { from, to: [opts.to], replyTo: opts.replyTo, subject: opts.subject, text: opts.text, html: opts.html },
      { idempotencyKey: opts.idempotencyKey },
    );
  } catch (err) {
    throw new AppError(504, 'send', 'Could not reach the email service.', 'Try sending again. The client has not been emailed.', { error: String(err).slice(0, 300) });
  }
  if (res.error) {
    const code = res.error.statusCode ?? 0;
    const msg = res.error.message ?? 'unknown error';
    // Resend's test mode only delivers to the account owner's address: the most likely failure in this setup.
    const action =
      code === 403 || /only send testing emails|verify a domain/i.test(msg)
        ? 'The email service is in test mode and can only send to the account owner. Use that address as the client email, or verify a sending domain in Resend.'
        : code === 422 || code === 400
          ? 'Check the client email address on the intake, then send again.'
          : code === 429
            ? 'The email service is limiting requests. Wait a minute and send again.'
            : 'Send again. If it keeps failing, check the Resend dashboard.';
    throw new AppError(502, 'send', `The email service refused the message: ${msg}`, `${action} The client has not been emailed.`, { statusCode: code, name: res.error.name });
  }
  return res.data.id;
}
