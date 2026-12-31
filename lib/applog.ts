// Local log file for anyone running the app on their own machine (`npm run dev:api`): logs/app.log.
// One line per request, per activity-log entry and per failure, so a run can be read back afterwards.
// Off on Vercel (its file system is read-only; production logs are the activity log in the database and Vercel's own logs).
// Email addresses are hidden; keys, intake text and Claude's drafts are never written.
import { appendFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { redactEmails } from './errors.js';

type Level = 'info' | 'warn' | 'error';

function enabled(): boolean {
  return !process.env.VERCEL && process.env.APP_LOG !== 'off' && process.env.NODE_ENV !== 'test' && !process.env.VITEST;
}

function fmt(v: unknown): string {
  const s = typeof v === 'string' ? v : JSON.stringify(v);
  return /[\s"=]/.test(s) ? JSON.stringify(s) : s;
}

/** Append one line: `time LEVEL event key=value ...`. Never throws: logging must not break the app. */
export function appLog(level: Level, event: string, fields: Record<string, unknown> = {}): void {
  if (!enabled()) return;
  try {
    const file = process.env.APP_LOG_FILE || 'logs/app.log';
    mkdirSync(dirname(file), { recursive: true });
    const parts = Object.entries(fields).filter(([, v]) => v !== undefined && v !== null && v !== '').map(([k, v]) => `${k}=${fmt(v)}`);
    const line = `${new Date().toISOString()} ${level.toUpperCase().padEnd(5)} ${event.padEnd(9)} ${parts.join(' ')}`.trimEnd();
    appendFileSync(file, redactEmails(line) + '\n');
  } catch {
    /* ignore */
  }
}

/** The same line for an activity-log entry, so the file mirrors what the app's log shows. */
export function logActivity(proposal: string | null, step: string, outcome: string, message: string): void {
  appLog(outcome === 'failed' ? 'error' : outcome === 'blocked' ? 'warn' : 'info', 'activity', { proposal, step, outcome, message });
}
