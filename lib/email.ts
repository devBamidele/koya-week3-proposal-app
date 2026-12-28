// Client delivery email, built from the Koya client email template, sent through Resend.
import { Resend } from 'resend';
import { AppError } from './errors.js';
import type { Intake } from './types.js';

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

export function clientEmail(intake: Intake, link: string, ref: string) {
  const subject = `Proposal for ${intake.company_name} (${ref})`;
  const text = `Hi ${intake.client_name},

Thanks again for taking the time to speak with us. Based on our conversation, we have put together a customized proposal for your review.

You can view the proposal here: ${link}

This document outlines the project scope, timeline, pricing details, and recommended approach.

If you have any questions or would like to make adjustments, feel free to reach out. We are happy to iterate with you.

Looking forward to hearing your thoughts.

Best regards,

${intake.salesperson_name}
Koya Talent`;

  const html = `<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.55;color:#1C2230;max-width:560px">
<p>Hi ${esc(intake.client_name)},</p>
<p>Thanks again for taking the time to speak with us. Based on our conversation, we have put together a customized proposal for your review.</p>
<p style="margin:24px 0"><a href="${esc(link)}" style="display:inline-block;padding:12px 18px;background:#1C2230;color:#ffffff;text-decoration:none;font-weight:bold">View proposal ${esc(ref)}</a></p>
<p>This document outlines the project scope, timeline, pricing details, and recommended approach.</p>
<p>If you have any questions or would like to make adjustments, feel free to reach out. We are happy to iterate with you.</p>
<p>Looking forward to hearing your thoughts.</p>
<p>Best regards,<br><br>${esc(intake.salesperson_name)}<br>Koya Talent</p>
<p style="font-size:12px;color:#5A6577;margin-top:32px">If the button does not work, copy this link: ${esc(link)}</p>
</div>`;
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
