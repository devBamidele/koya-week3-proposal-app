import { Info } from './Icons';
import { isTestInbox, TEST_INBOX } from '../lib/emailMode';

/** Under a client-email field: what test mode means, and one click to use the test inbox. */
export function TestInboxHint({ email, onUse, readOnly = false }: { email: string; onUse: () => void; readOnly?: boolean }) {
  if (isTestInbox(email)) {
    return <span className="hint test-hint">Resend’s test inbox: a send is accepted and logged, but no person receives it.</span>;
  }
  return (
    <span className="hint test-hint">
      Email is in test mode, so only the Resend account owner receives it.
      {!readOnly && (
        <>
          {' '}
          <button type="button" className="linkish" onClick={onUse}>Use the test inbox</button> ({TEST_INBOX}) to try a send.
        </>
      )}
    </span>
  );
}

/** In the Send and Sent panels: a calm box, not an error. */
export function TestModeBox({ email, sent = false }: { email: string; sent?: boolean }) {
  const inbox = isTestInbox(email);
  return (
    <div className="test-box" role="note">
      <Info />
      <div>
        <strong>Email test mode</strong>
        {sent ? (
          <span>{inbox ? 'Sent to Resend’s test inbox, so no person received it. Use “Preview as the client sees it” to see their page.' : 'Sent while email was in test mode.'}</span>
        ) : inbox ? (
          <span>This goes to Resend’s test inbox: the send runs for real and is logged, but no person receives it.</span>
        ) : (
          <span>
            Only the Resend account owner can receive email until a sending domain is verified, so this address will be refused and nothing is sent.
            To try a send, change the client email to <code>{TEST_INBOX}</code> in the intake. That needs a fresh approval.
          </span>
        )}
      </div>
    </div>
  );
}
