/**
 * Email test mode. The app sends from Resend's shared test address until a sending domain is verified, and in
 * that mode Resend delivers only to the account owner. The page says so wherever a reviewer meets it, so the
 * limit reads as a known, handled state rather than a fault. Set at build time from EMAIL_FROM (vite.config.ts).
 */
export const EMAIL_TEST_MODE: boolean = __EMAIL_TEST_MODE__;

/** Resend's test inbox: accepts any email and marks it delivered, without a person receiving it. */
export const TEST_INBOX = 'delivered@resend.dev';

export const isTestInbox = (email: string) => email.trim().toLowerCase() === TEST_INBOX;
