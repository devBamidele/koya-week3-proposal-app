// One error shape for everything that can go wrong, so every failure reaches the person with
// what failed, why, and what to do. `step` matches the event log's step names.
export class AppError extends Error {
  constructor(
    public status: number,
    public step: string,
    message: string, // plain English: what happened
    public action: string, // plain English: what to do next
    public detail: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

export const conflict = (step: string) =>
  new AppError(409, step, 'Someone else changed this proposal while you were working on it.', 'Reload the proposal to see the latest version, then try again.');

/**
 * Third-party error text can name an email address (Resend's test-mode refusal names the account owner's).
 * It is hidden before any message is shown or logged, so a provider can't leak an address onto the screen.
 */
export function redactEmails(text: string): string {
  // Resend's own test addresses (delivered@resend.dev) are instructions, not personal data, so they stay.
  return text.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+/g, (m) => (/@resend\.dev$/i.test(m) ? m : '[email hidden]'));
}
