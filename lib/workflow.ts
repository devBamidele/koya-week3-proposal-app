// Every change to a proposal goes through here: one place enforces who may do what, and when.
//
//   draft ──submit──▶ in_review ──approve──▶ approved ──send──▶ sent
//     ▲                  │                      │  ▲
//     │            request_changes          (email fails)
//     │                  ▼                      ▼  │ retry
//     └──── edit ── changes_requested     delivery_failed
//
// Any edit or regeneration after submission or approval sends the proposal back to draft and
// voids the approval: approval belongs to exact text, not to a proposal id.
import { createHash, randomBytes } from 'node:crypto';
import {
  assembleFull,
  contentHash,
  copiedPricing,
  copiedTimeline,
  flagsFor,
  generationHash,
  noteFlags,
  renderDeliverables,
  renderIntroduction,
  renderNextSteps,
  renderSolution,
  type SectionRow,
} from './assemble.js';
import { carrySameBasis, isBlocking } from './checks.js';
import { blockers } from './blockers.js';
import { callClaude, EFFORT, MODEL, type CallLog } from './claude.js';
import { db, dbError, loadProposal, logEvent, saveProposal, withRetry, type Proposal, type StoredDoc, type StoredSection } from './db.js';
import { clientDate, clientEmail, sendClientEmail } from './email.js';
import { AppError, conflict } from './errors.js';
import { fault, faultOn, type Ctx } from './http.js';
import { notify } from './notify.js';
import { validateIntake } from './intake.js';
import { renderPdf } from './pdf.js';
import { fullUserMessage, FullDraftSchema, PROMPT_VERSION, SECTION_SCHEMAS, sectionUserMessage } from './prompt.js';
import { addDocument, buildSupporting, joinSupporting, removeDocument, type UploadedFile } from './supporting.js';
import { INTAKE_LABELS, SECTION_TITLES, type ClaudeSectionKey, type Intake, type SectionKey, type Status } from './types.js';
import { logActivity } from './applog.js';

/** Claude calls per person per rolling hour. A busy salesperson drafts a handful of proposals a day; 20 leaves room for regenerations and stops a runaway loop or a stolen login from draining the API budget. */
export const CLAUDE_CALLS_PER_HOUR = 20;
/**
 * A client link works for 90 days after sending. A quote should not stay open forever: prices and availability
 * change, so after that the client is asked to contact the salesperson for an up-to-date proposal. The email
 * and the client page both state the date.
 */
export const LINK_VALID_DAYS = 90;
export const linkValidUntil = (from: string | Date) => new Date(new Date(from).getTime() + LINK_VALID_DAYS * 86_400_000).toISOString();
/** At most one "client opened the link" log row per proposal per hour, so a link opened in a loop can't flood the log. */
const VIEW_LOG_EVERY_MS = 3_600_000;

/** A delivery marked "sending" for longer than this is assumed to have crashed and may be retried. */
const SENDING_STALE_MS = 2 * 60_000;

const EDITABLE: Status[] = ['draft', 'changes_requested', 'in_review', 'approved', 'delivery_failed'];

// Guards -------------------------------------------------------------------------------

function requireSales(ctx: Ctx) {
  if (ctx.user.role !== 'sales') throw new AppError(403, 'permission', 'Only salespeople can change proposal content.', 'Approvers can approve or request changes.');
}

function requireEditable(p: Proposal, step: string) {
  if (p.status === 'sent') throw new AppError(422, step, `${p.ref} has already been sent to the client, so it is locked.`, `Press "Revise" to start version ${p.revision + 1}. The client keeps seeing the sent version until you send the new one.`);
  if (!EDITABLE.includes(p.status)) throw new AppError(422, step, `${p.ref} can't be changed in its current state.`, 'Reload the page.');
}

/**
 * Only the salesperson who owns a proposal can change, send or withdraw it. A colleague who needs to step in
 * (holiday, illness) uses "Take over", which is logged, rather than editing someone else's work silently.
 */
function requireOwner(ctx: Ctx, p: Proposal, step: string) {
  if (p.owner_id !== ctx.user.id) {
    throw new AppError(403, step, `${p.ref} belongs to another salesperson.`, 'Use "Take over" on the proposal if you need to work on it; the log records the handover.');
  }
}

/** Editing content after submission or approval: back to draft, approval voided. */
function reopenPatch(p: Proposal): Partial<Proposal> {
  if (p.status === 'draft' || p.status === 'changes_requested') return {};
  return { status: 'draft', approved_hash: null, approved_by: null, approved_at: null, pdf_path: null };
}
function reopenNote(p: Proposal): string {
  if (p.status === 'approved' || p.status === 'delivery_failed') return ' The approval is void because the text changed; it needs approving again.';
  if (p.status === 'in_review') return ' It was waiting for approval, so it is back in draft.';
  return '';
}

/**
 * Take one place in the person's hourly Claude allowance before calling Claude. The count and the new place are
 * one locked database step (reserve_claude_call), so requests arriving together can't all pass a count of 19.
 * One place per action (a full draft or one section), whatever retries happen inside the call.
 */
async function enforceRateLimit(ctx: Ctx, proposalId: string, kind: 'full' | 'section') {
  const { data, error } = await withRetry(() => db().rpc('reserve_claude_call', { p_user: ctx.user.id, p_limit: CLAUDE_CALLS_PER_HOUR, p_proposal: proposalId, p_kind: kind }));
  if (error) throw dbError('generate', error);
  const row = (data as { allowed: boolean; used: number }[] | null)?.[0];
  if (!row?.allowed) {
    throw new AppError(429, kind === 'full' ? 'generate' : 'regenerate', `You have used ${CLAUDE_CALLS_PER_HOUR} Claude drafts in the last hour.`, 'Wait a while, or edit the sections by hand. The limit protects the shared API budget.');
  }
}

function recordCall(ctx: Ctx, proposalId: string, kind: 'full' | 'section', sectionKey: string | null) {
  return async (log: CallLog) => {
    const { error } = await db().from('generations').insert({
      proposal_id: proposalId,
      user_id: ctx.user.id,
      kind,
      section_key: sectionKey,
      model: log.model,
      effort: log.effort,
      prompt_version: PROMPT_VERSION,
      ok: log.ok,
      stop_reason: log.stopReason ?? null,
      error: log.error ?? null,
      input_tokens: log.inputTokens ?? null,
      output_tokens: log.outputTokens ?? null,
      ms: log.ms,
    });
    if (error) console.error('[generations-log-failed]', error.message);
  };
}

const docsOf = (p: Proposal) => (p.supporting ?? []).map((d) => ({ name: d.name, text: d.text }));
const ctxOf = (p: Proposal, intake: Intake = p.intake) => ({
  intake,
  supportingText: joinSupporting(docsOf(p)),
  docNames: (p.supporting ?? []).map((d) => d.name),
});
export const publicDocs = (docs: StoredDoc[]) => docs.map(({ text: _t, ...meta }) => meta);

// Create -------------------------------------------------------------------------------

export async function createProposal(ctx: Ctx) {
  requireSales(ctx);
  const { intake, errors, gaps, warnings } = validateIntake((ctx.body.intake ?? {}) as Record<string, unknown>);
  if (Object.keys(errors).length) {
    throw new AppError(400, 'create', 'Some fields need fixing before the proposal can be saved.', Object.values(errors).join(' '), { errors });
  }
  const requestId = typeof ctx.body.requestId === 'string' && /^[0-9a-f-]{36}$/i.test(ctx.body.requestId) ? ctx.body.requestId : null;

  const files = Array.isArray(ctx.body.files) ? (ctx.body.files as UploadedFile[]) : [];
  const docs = await buildSupporting(String(ctx.body.notes ?? ''), files);
  const cut = docs.filter((d) => d.truncated).map((d) => d.name);

  // Safe to retry: the request id means a second attempt returns the first proposal rather than making another.
  const { data, error } = await withRetry(() => db().rpc('create_proposal', {
    p_owner: ctx.user.id,
    p_intake: intake,
    p_supporting: docs,
    p_event: {
      message: `{ref} created for ${intake.company_name}${docs.length ? ` with ${docs.length} supporting document${docs.length > 1 ? 's' : ''}` : ''}.`,
      action: gaps.length ? `Missing: ${gaps.map((g) => INTAKE_LABELS[g]).join(', ')}. These show as gaps and block approval until filled.` : null,
      detail: { gaps, warnings, truncated: cut, allowed_duplicate: ctx.body.allowDuplicate === true },
    },
    p_request_id: requestId,
    // Same client twice is not always wrong (a second, separate proposal), so "Create anyway" can override it.
    p_allow_duplicate: ctx.body.allowDuplicate === true,
  }));
  if (error) throw dbError('create', error);
  const row = (data as { id: string; ref: string; version: number; status: string; duplicate: boolean; conflict: boolean }[])[0];
  // The database refused a second open proposal for this client (also when two tabs pressed Create together).
  if (row.conflict) {
    throw new AppError(409, 'duplicate', `${row.ref} is already open for ${intake.company_name}, with the same client email.`,
      `Open ${row.ref} to carry on with it, or choose "Create anyway" if this is a separate proposal.`, { existing: { id: row.id, ref: row.ref, status: row.status } });
  }
  if (!row.duplicate) logActivity(row.id, 'create', 'ok', `${row.ref} created for ${intake.company_name}.`);
  // duplicate: this exact submission was already saved (double-click or retry), so the first proposal is returned.
  return { id: row.id, ref: row.ref, version: row.version, gaps, warnings, truncated: cut, alreadyCreated: row.duplicate };
}

// Generate the whole draft -------------------------------------------------------------

export async function generateDraft(ctx: Ctx, id: string, version: number) {
  requireSales(ctx);
  ctx.proposalId = id;
  const { p, sections } = await loadProposal(id);
  requireOwner(ctx, p, 'generate');
  requireEditable(p, 'generate');
  const { gaps } = validateIntake(p.intake as unknown as Record<string, unknown>);
  const hash = generationHash(p.intake, joinSupporting(docsOf(p)), MODEL, EFFORT, PROMPT_VERSION);

  // Same input as the last good draft: reuse it, no Claude call. Regenerating one section is always available.
  if (p.generation_hash === hash && sections.length === 6) {
    await logEvent({ proposal_id: id, actor_id: ctx.user.id, step: 'generate', outcome: 'reused', message: 'Nothing changed since the last draft, so it was reused without calling Claude.' }, ctx.faults);
    return { reused: true, version: p.version };
  }

  // Checked before anything is spent: a draft from an out-of-date page could not be saved anyway.
  if (p.version !== version) throw conflict('generate');
  await enforceRateLimit(ctx, id, 'full');
  fault(ctx, 'generate', 'Injected Claude failure (test).');
  const result = await callClaude({
    schema: FullDraftSchema,
    user: fullUserMessage(p.intake, gaps, docsOf(p)),
    step: 'generate',
    badKey: faultOn(ctx, 'claude_auth'),
    onLog: recordCall(ctx, id, 'full', null),
  });

  const rows = assembleFull(result.data, { ...ctxOf(p), gaps });
  rows[0].flags.push(...noteFlags(result.data.notes_for_salesperson));
  const blocking = rows.flatMap((r) => r.flags).filter(isBlocking).length;
  const used = new Set(rows.flatMap((r) => r.sources_used));
  const newVersion = await saveProposal(
    id,
    version,
    { ...reopenPatch(p), generation_hash: hash, content_hash: contentHash(p.intake, rows) },
    rows.map((r) => ({ ...r, replaced_by: 'regenerate' as const })),
    {
      actor_id: ctx.user.id,
      step: 'generate',
      outcome: 'ok',
      message: `Draft written by ${result.model} in ${(result.ms / 1000).toFixed(1)} s. ${blocking ? `${blocking} item${blocking > 1 ? 's' : ''} to resolve before submitting.` : 'No blocking issues found.'}${reopenNote(p)}`,
      action: blocking ? 'Resolve the flagged items on each section.' : null,
      detail: { model: result.model, effort: result.effort, input_tokens: result.inputTokens, output_tokens: result.outputTokens, ms: result.ms, sources_used: [...used], gaps },
    },
    'generate',
  );
  return { reused: false, version: newVersion };
}

// Regenerate one section ---------------------------------------------------------------

export async function regenerateSection(ctx: Ctx, id: string, version: number, key: SectionKey, instruction: string) {
  requireSales(ctx);
  ctx.proposalId = id;
  const { p, sections } = await loadProposal(id);
  requireOwner(ctx, p, 'regenerate');
  requireEditable(p, 'regenerate');
  const current = sections.find((s) => s.key === key);
  if (!current) throw new AppError(422, 'regenerate', 'This proposal has no draft yet.', 'Generate the full draft first.');
  const { gaps } = validateIntake(p.intake as unknown as Record<string, unknown>);
  const c = ctxOf(p);

  let row: SectionRow;
  let detail: Record<string, unknown> = {};
  if (key === 'timeline' || key === 'pricing') {
    // Copied sections are refreshed from the intake, never written by Claude.
    const body = key === 'timeline' ? copiedTimeline(p.intake, gaps) : copiedPricing(p.intake, gaps);
    // Already matches the intake: nothing to do, and an approval must not be voided for nothing.
    if (body === current.body && current.origin === 'copied') return { version: p.version, unchanged: true };
    row = { key, position: current.position, body, origin: 'copied', sources_used: [], flags: flagsFor(key, body, 'copied', [], c) };
    detail = { copied_from_intake: true };
  } else {
    if (p.version !== version) throw conflict('regenerate');
    await enforceRateLimit(ctx, id, 'section');
    fault(ctx, 'regenerate', 'Injected Claude failure (test).');
    const k = key as ClaudeSectionKey;
    const others = sections.filter((s) => s.key !== key).map((s) => `## ${SECTION_TITLES[s.key]}\n${s.body}`).join('\n\n');
    const result = await callClaude({
      schema: SECTION_SCHEMAS[k],
      user: sectionUserMessage(k, p.intake, gaps, docsOf(p), others, instruction),
      step: 'regenerate',
      badKey: faultOn(ctx, 'claude_auth'),
      onLog: recordCall(ctx, id, 'section', key),
    });
    const d = result.data as never;
    const body = k === 'introduction' ? renderIntroduction(d) : k === 'proposed_solution' ? renderSolution(d) : k === 'deliverables' ? renderDeliverables(d) : renderNextSteps(d);
    const sources = (result.data as { sources_used: string[] }).sources_used;
    row = { key, position: current.position, body, origin: 'claude', sources_used: sources, flags: flagsFor(key, body, 'claude', sources, c, current.flags) };
    detail = { model: result.model, effort: result.effort, input_tokens: result.inputTokens, output_tokens: result.outputTokens, ms: result.ms, instruction: instruction.slice(0, 200) || null };
  }

  const all = sections.map((s) => (s.key === key ? row : s));
  const newVersion = await saveProposal(
    id,
    version,
    { ...reopenPatch(p), content_hash: contentHash(p.intake, all) },
    [{ ...row, replaced_by: 'regenerate' }],
    { actor_id: ctx.user.id, step: 'regenerate', outcome: 'ok', message: `${SECTION_TITLES[key]} rewritten; the other five sections were not touched.${reopenNote(p)}`, detail: { section: key, ...detail } },
    'regenerate',
  );
  return { version: newVersion };
}

// Edit one section by hand -------------------------------------------------------------

export async function editSection(ctx: Ctx, id: string, version: number, key: SectionKey, body: string) {
  requireSales(ctx);
  ctx.proposalId = id;
  const { p, sections } = await loadProposal(id);
  requireOwner(ctx, p, 'edit');
  requireEditable(p, 'edit');
  const current = sections.find((s) => s.key === key);
  if (!current) throw new AppError(422, 'edit', 'This proposal has no draft yet.', 'Generate the full draft first.');
  // Price and timeline have one source, the intake, so the client page, PDF and email can never disagree.
  if (key === 'timeline' || key === 'pricing') {
    throw new AppError(422, 'edit', `${SECTION_TITLES[key]} is copied word for word from the intake, so it can't be edited here.`, `Change ${key === 'pricing' ? 'Estimated pricing' : 'Proposed timeline'} in the intake instead.`);
  }
  const text = body.replace(/\r\n?/g, '\n').trim();
  if (!text) throw new AppError(400, 'edit', `${SECTION_TITLES[key]} can't be empty.`, 'Write the section, or use [[GAP: …]] to mark what is missing.');
  if (text === current.body) return { version: p.version, unchanged: true };

  // A hand edit is checked like Claude's text: a typed figure must match the intake too.
  const row: SectionRow = { key, position: current.position, body: text, origin: 'edited', sources_used: current.sources_used, flags: flagsFor(key, text, 'edited', [], ctxOf(p), current.flags) };
  const all = sections.map((s) => (s.key === key ? row : s));
  const newVersion = await saveProposal(
    id,
    version,
    { ...reopenPatch(p), content_hash: contentHash(p.intake, all) },
    [{ ...row, replaced_by: 'edit' }],
    { actor_id: ctx.user.id, step: 'edit', outcome: 'ok', message: `${SECTION_TITLES[key]} edited by ${ctx.user.full_name}.${reopenNote(p)}`, detail: { section: key } },
    'edit',
  );
  return { version: newVersion };
}

/** A person vouches for a flagged figure ("yes, 45% is in the client's own brief"). Logged with their name. */
export async function confirmFigure(ctx: Ctx, id: string, version: number, key: SectionKey, token: string) {
  requireSales(ctx);
  ctx.proposalId = id;
  const { p, sections } = await loadProposal(id);
  requireOwner(ctx, p, 'confirm');
  requireEditable(p, 'confirm');
  const s = sections.find((x) => x.key === key);
  const flag = s?.flags.find((f) => f.kind === 'figure' && f.token === token);
  if (!s || !flag) throw new AppError(404, 'confirm', 'That flag no longer exists.', 'Reload the proposal.');
  const row: SectionRow = { ...s, flags: s.flags.map((f) => (f === flag ? { ...f, confirmed: true } : f)) };
  const newVersion = await saveProposal(id, version, {}, [row], {
    actor_id: ctx.user.id, step: 'confirm', outcome: 'ok', message: `${ctx.user.full_name} confirmed "${token}" in ${SECTION_TITLES[key]}.`, detail: { section: key, token, flag: flag.text },
  }, 'confirm');
  return { version: newVersion };
}

// Change the intake (e.g. fill a gap) --------------------------------------------------

export async function updateIntake(ctx: Ctx, id: string, version: number) {
  requireSales(ctx);
  ctx.proposalId = id;
  const { p, sections } = await loadProposal(id);
  requireOwner(ctx, p, 'intake');
  requireEditable(p, 'intake');
  const merged = { ...p.intake, ...((ctx.body.intake ?? {}) as Record<string, unknown>) };
  const { intake, errors, gaps } = validateIntake(merged);
  if (Object.keys(errors).length) throw new AppError(400, 'intake', 'Some fields need fixing.', Object.values(errors).join(' '), { errors });
  const changed = (Object.keys(INTAKE_LABELS) as (keyof Intake)[]).filter((k) => intake[k] !== p.intake[k]);
  if (!changed.length) return { version: p.version, unchanged: true };

  // Copied sections follow the intake at once; Claude's sections are re-checked against the new figures
  // and marked so the salesperson can decide whether to regenerate them.
  const c = ctxOf(p, intake);
  const commitmentChanged = changed.includes('estimated_pricing') || changed.includes('proposed_timeline');
  const rows: (SectionRow & { replaced_by: 'intake_change' })[] = sections.map((s) => {
    if (s.key === 'timeline' || s.key === 'pricing') {
      const body = s.key === 'timeline' ? copiedTimeline(intake, gaps) : copiedPricing(intake, gaps);
      return { ...s, body, origin: 'copied', flags: flagsFor(s.key, body, 'copied', [], c), replaced_by: 'intake_change' };
    }
    // A new price or timeline means every figure must be looked at again: confirmations given before it are dropped.
    const keep = commitmentChanged ? [] : s.flags;
    // Claude never sees the client's email, so a new address can't make its text out of date.
    const seen = changed.filter((k) => k !== 'client_email');
    const flags = carrySameBasis(flagsFor(s.key, s.body, s.origin, s.sources_used, c), keep).concat(
      s.flags.filter((f) => f.kind === 'note' || (!seen.length && f.kind === 'stale')),
      seen.length
        ? [{ kind: 'stale', blocking: false, text: `The intake changed (${seen.map((k) => INTAKE_LABELS[k]).join(', ')}) after this section was written. Regenerate it if it is affected.` }]
        : [],
    );
    return { ...s, flags, replaced_by: 'intake_change' };
  });
  const newVersion = await saveProposal(
    id,
    version,
    { ...reopenPatch(p), intake, content_hash: contentHash(intake, rows) },
    rows,
    { actor_id: ctx.user.id, step: 'intake', outcome: 'ok', message: `Intake updated: ${changed.map((k) => INTAKE_LABELS[k]).join(', ')}.${reopenNote(p)}`, detail: { changed, gaps } },
    'intake',
  );
  return { version: newVersion, gaps };
}

// Add or remove a supporting document (e.g. the client sends their org chart after the call) ----------
// Same checks as at creation. No Claude call: every section is re-checked against the new material and
// marked, and the salesperson decides what to regenerate. The draft's basis changed, so any approval or
// review is voided, as for an intake change.

export async function changeSupporting(ctx: Ctx, id: string, version: number, change: { action: 'add'; file: UploadedFile } | { action: 'remove'; name: string }) {
  requireSales(ctx);
  ctx.proposalId = id;
  const { p, sections } = await loadProposal(id);
  requireOwner(ctx, p, 'supporting');
  requireEditable(p, 'supporting');
  if (p.version !== version) throw conflict('supporting');

  const before = (p.supporting ?? []) as StoredDoc[];
  let docs: StoredDoc[];
  let what: string;
  let removedName: string | null = null;
  let detail: Record<string, unknown>;
  if (change.action === 'add') {
    const r = await addDocument(before, change.file);
    docs = r.docs;
    what = `added "${r.added.name}" (${r.added.words.toLocaleString()} words${r.added.truncated ? ', cut to fit the limit' : ''})`;
    detail = { added: r.added.name, words: r.added.words, truncated: !!r.added.truncated };
  } else {
    const r = removeDocument(before, change.name);
    docs = r.docs;
    removedName = r.removed.name;
    what = `removed "${r.removed.name}"`;
    detail = { removed: r.removed.name };
  }

  // Re-check every section Claude wrote (or a person edited) against the new material. A figure that only a
  // removed document backed is now "found nowhere" and blocks approval until it is fixed or confirmed.
  const next = { ...p, supporting: docs };
  const c = ctxOf(next);
  const rows: (SectionRow & { replaced_by: 'intake_change' })[] = sections
    .filter((s) => s.origin !== 'copied')
    .map((s) => {
      const drewOnRemoved = removedName !== null && s.sources_used.some((n) => n.toLowerCase() === removedName!.toLowerCase());
      const flags = carrySameBasis(flagsFor(s.key, s.body, s.origin, s.sources_used, c), s.flags).concat(
        s.flags.filter((f) => f.kind === 'note'),
        [{ kind: 'stale', blocking: false, text: drewOnRemoved
          ? `This section drew on "${removedName}", which was removed. Regenerate it, or check it still holds without that document.`
          : `Supporting material changed (${what}) after this section was written. Regenerate it if it is affected.` }],
      );
      return { ...s, flags, replaced_by: 'intake_change' };
    });

  const voidNote = p.status === 'approved' || p.status === 'delivery_failed'
    ? ' The approval is void because the material behind the draft changed; it needs approving again.'
    : p.status === 'in_review' ? ' It was waiting for approval, so it is back in draft.' : '';
  const newVersion = await saveProposal(
    id,
    version,
    { ...reopenPatch(p), supporting: docs },
    rows,
    { actor_id: ctx.user.id, step: 'supporting', outcome: 'ok', message: `Supporting material: ${what}.${sections.length ? ' Sections re-checked.' : ''}${voidNote}`, detail },
    'supporting',
  );
  return { version: newVersion, supporting: publicDocs(docs) };
}

// Submit, approve, request changes -----------------------------------------------------

export async function submit(ctx: Ctx, id: string, version: number) {
  requireSales(ctx);
  ctx.proposalId = id;
  const { p, sections } = await loadProposal(id);
  requireOwner(ctx, p, 'submit');
  if (p.status !== 'draft' && p.status !== 'changes_requested') throw new AppError(422, 'submit', `${p.ref} is not a draft.`, 'Reload the page.');
  const b = blockers(p.intake, sections);
  if (b.length) throw new AppError(422, 'submit', `${p.ref} can't go for approval yet.`, b.join(' '), { blockers: b });
  const newVersion = await saveProposal(id, version, { status: 'in_review', content_hash: contentHash(p.intake, sections), review_note: null }, [], {
    actor_id: ctx.user.id, step: 'submit', outcome: 'ok', message: `${ctx.user.full_name} sent ${p.ref} for approval.`,
  }, 'submit');
  const vNote = p.revision > 1 ? ` This is version ${p.revision} of a proposal already sent.` : '';
  await notify(ctx, { kind: 'submit', proposal: { ...p, version: newVersion }, subject: `${p.ref} is waiting for your approval`,
    lines: [`${ctx.user.full_name} sent the proposal for ${p.intake.company_name} (${p.ref}) for approval.${vNote}`, `Price: ${p.intake.estimated_pricing}`] });
  return { version: newVersion };
}

export async function requestChanges(ctx: Ctx, id: string, version: number, note: string) {
  if (ctx.user.role !== 'approver') throw new AppError(403, 'permission', 'Only an approver can request changes.', '');
  ctx.proposalId = id;
  const { p } = await loadProposal(id);
  if (p.status !== 'in_review') throw new AppError(422, 'request_changes', `${p.ref} is not waiting for approval.`, 'Reload the page.');
  const n = note.trim();
  if (n.length < 5) throw new AppError(400, 'request_changes', 'Say what needs changing.', 'Write a short note for the salesperson.');
  const newVersion = await saveProposal(id, version, { status: 'changes_requested', review_note: n.slice(0, 1000) }, [], {
    actor_id: ctx.user.id, step: 'request_changes', outcome: 'ok', message: `${ctx.user.full_name} asked for changes: ${n.slice(0, 200)}`,
  }, 'request_changes');
  await notify(ctx, { kind: 'request_changes', proposal: { ...p, version: newVersion }, subject: `Changes asked on ${p.ref}`,
    lines: [`${ctx.user.full_name} asked for changes on the proposal for ${p.intake.company_name} (${p.ref}):`, n.slice(0, 1000)] });
  return { version: newVersion };
}

export async function approve(ctx: Ctx, id: string, version: number, seenHash: string) {
  if (ctx.user.role !== 'approver') throw new AppError(403, 'permission', 'Only an approver can approve proposals.', 'Ask your sales lead to review it.');
  ctx.proposalId = id;
  const { p, sections } = await loadProposal(id);
  if (p.owner_id === ctx.user.id) throw new AppError(403, 'approve', 'You prepared this proposal, so you cannot approve it.', 'Ask another approver.');
  if (p.status !== 'in_review') throw new AppError(422, 'approve', `${p.ref} is not waiting for approval.`, 'Reload the page.');
  const hash = contentHash(p.intake, sections);
  // The approver approves what they saw: if the text changed since their page loaded, refuse.
  if (seenHash !== hash || p.content_hash !== hash) {
    throw new AppError(409, 'approve', 'The proposal changed after you opened it.', 'Reload and review the latest text before approving.');
  }
  const b = blockers(p.intake, sections);
  if (b.length) throw new AppError(422, 'approve', `${p.ref} still has open items.`, b.join(' '), { blockers: b });
  fault(ctx, 'approve', 'Injected approval failure (test).');

  const approvedAt = new Date().toISOString();
  const newVersion = await saveProposal(id, version, { status: 'approved', approved_hash: hash, approved_by: ctx.user.id, approved_at: approvedAt, review_note: null }, [], {
    actor_id: ctx.user.id, step: 'approve', outcome: 'ok', message: `${ctx.user.full_name} approved ${p.ref}.`, detail: { approved_hash: hash },
  }, 'approve');

  // The PDF is built from the approved text straight away. If it fails, the approval stands and
  // the failure is shown with a retry; sending stays blocked until the PDF exists.
  const pdf = await buildPdf(ctx, { ...p, status: 'approved', approved_hash: hash, approved_by: ctx.user.id, approved_at: approvedAt, version: newVersion }, sections);
  await notify(ctx, { kind: 'approve', proposal: { ...p, version: newVersion }, subject: `${p.ref} is approved${pdf.error ? '' : ' and ready to send'}`,
    lines: [pdf.error
      ? `${ctx.user.full_name} approved the proposal for ${p.intake.company_name} (${p.ref}), but its PDF could not be created. Open it and press Retry PDF before sending.`
      : `${ctx.user.full_name} approved the proposal for ${p.intake.company_name} (${p.ref}). It is ready to send to the client.`] });
  return { version: pdf.version, pdfError: pdf.error };
}

// PDF ----------------------------------------------------------------------------------

async function buildPdf(ctx: Ctx, p: Proposal, sections: StoredSection[]): Promise<{ version: number; error: { message: string; action: string } | null }> {
  try {
    fault(ctx, 'pdf', 'Injected PDF failure (test).');
    const { data: approver } = await db().from('profiles').select('full_name').eq('user_id', p.approved_by!).maybeSingle();
    const bytes = await renderPdf({ ref: p.ref, intake: p.intake, sections, approvedBy: approver?.full_name ?? 'Approver', approvedAt: p.approved_at!, hash: p.approved_hash! });
    // Version 1 keeps its original file name. Later versions get their own, so a revision that repeats earlier
    // text never overwrites the PDF on record for a version already sent.
    const path = (p.revision ?? 1) > 1 ? `${p.id}/r${p.revision}-${p.approved_hash}.pdf` : `${p.id}/${p.approved_hash}.pdf`;
    const { error } = await db().storage.from('proposals').upload(path, bytes, { contentType: 'application/pdf', upsert: true });
    if (error) throw new AppError(502, 'pdf', `The PDF was built but could not be stored: ${error.message}`, 'Retry the PDF. If it keeps failing, check the Supabase storage bucket "proposals" exists.');
    const version = await saveProposal(p.id, p.version, { pdf_path: path }, [], {
      actor_id: ctx.user.id, step: 'pdf', outcome: 'ok', message: `PDF created (${Math.round(bytes.length / 1024)} KB) from the approved text.`, detail: { path, bytes: bytes.length },
    }, 'pdf');
    return { version, error: null };
  } catch (err) {
    const e = err instanceof AppError ? err : new AppError(500, 'pdf', `The PDF could not be created: ${String(err).slice(0, 200)}`, 'Retry the PDF. The approval still stands.');
    const logged = await logEvent({ proposal_id: p.id, actor_id: ctx.user.id, step: 'pdf', outcome: 'failed', message: e.message, action: e.action, detail: e.detail }, ctx.faults);
    return { version: p.version, error: { message: e.message + (logged ? '' : ' (This failure could not be written to the log either.)'), action: e.action } };
  }
}

export async function retryPdf(ctx: Ctx, id: string) {
  ctx.proposalId = id;
  const { p, sections } = await loadProposal(id);
  if (p.status !== 'approved' && p.status !== 'delivery_failed') throw new AppError(422, 'pdf', `${p.ref} is not approved.`, 'Reload the page.');
  if (contentHash(p.intake, sections) !== p.approved_hash) throw new AppError(409, 'pdf', 'The text no longer matches what was approved.', 'It needs approving again.');
  const r = await buildPdf(ctx, p, sections);
  if (r.error) throw new AppError(502, 'pdf', r.error.message, r.error.action, { logged: true });
  return { version: r.version };
}

export async function pdfLink(ctx: Ctx, id: string, revision?: number) {
  ctx.proposalId = id;
  const { p } = await loadProposal(id);
  // An earlier sent version: its PDF as it was sent.
  const path = revision ? (await lastSentVersion(id, revision))?.pdf_path : p.pdf_path;
  if (!path) throw new AppError(404, 'pdf', revision ? `There is no PDF on record for version ${revision}.` : 'There is no PDF yet.', revision ? 'Reload the page.' : 'It is created when the proposal is approved.');
  const name = revision ? `${p.ref} v${revision}.pdf` : p.revision > 1 ? `${p.ref} v${p.revision}.pdf` : `${p.ref}.pdf`;
  const { data, error } = await db().storage.from('proposals').createSignedUrl(path, 300, { download: name });
  if (error) throw new AppError(502, 'pdf', 'Could not open the PDF.', 'Try again.');
  return { url: data.signedUrl };
}

// Send ---------------------------------------------------------------------------------

/** Idempotency key for one delivery: the same approved text and key generation always give the same key. */
export function deliveryKey(proposalId: string, approvedHash: string, sendKey: number, revision = 1): string {
  // Version 1 keeps the original key format, so a retry of a send started before revisions existed is unchanged.
  return `proposal-send/${proposalId}/${approvedHash.slice(0, 24)}/${sendKey}${revision > 1 ? `/r${revision}` : ''}`;
}

/** After a failed send: keep the key if the email may have gone out (so a retry can't deliver twice); move on only after a definite refusal. */
export function nextSendKey(current: number, uncertain: boolean): number {
  return uncertain ? current : current + 1;
}

export async function send(ctx: Ctx, id: string, version: number, appUrl: string) {
  requireSales(ctx);
  ctx.proposalId = id;
  const { p, sections } = await loadProposal(id);
  requireOwner(ctx, p, 'send');
  if (p.status === 'sent') {
    logActivity(id, 'send', 'reused', `${p.ref} was already sent: no second email.`);
    return { version: p.version, alreadySent: true };
  }
  // The page must show what is being sent. Checked before anything leaves, never after.
  if (p.version !== version) throw conflict('send');
  if (p.status !== 'approved' && p.status !== 'delivery_failed') throw new AppError(422, 'send', `${p.ref} has not been approved, so it cannot be sent.`, 'Send it for approval first.');
  const hash = contentHash(p.intake, sections);
  if (hash !== p.approved_hash) throw new AppError(409, 'send', 'The text no longer matches what was approved.', 'It needs approving again before it can be sent.');
  if (!p.pdf_path) throw new AppError(422, 'send', 'The PDF has not been created yet.', 'Retry the PDF first.');

  // Claim the delivery. The unique (proposal, approved text) row means two clicks or two tabs can't both send.
  // The claim also fixes the link token and idempotency key, so every retry sends the identical email.
  const delivery = await claimDelivery(p, hash);
  if (delivery.alreadySent) {
    logActivity(id, 'send', 'reused', `${p.ref} was already sent: no second email.`);
    return { version: p.version, alreadySent: true };
  }

  const link = `${appUrl.replace(/\/$/, '')}/p/${delivery.token}`;
  const previous = p.revision > 1 ? await lastSentVersion(p.id) : null;
  // A new recipient never had the earlier link (and it is cut when this one is recorded), so don't mention it.
  const sameRecipient = !previous || previous.to_email.trim().toLowerCase() === p.intake.client_email.trim().toLowerCase();
  // The date comes from when this delivery was first claimed, so a retry builds the identical email.
  const mail = clientEmail(p.intake, link, p.ref, p.approved_at ?? undefined, linkValidUntil(delivery.createdAt), previous?.sent_at, sameRecipient);
  const { data: owner } = await db().from('profiles').select('email').eq('user_id', p.owner_id).maybeSingle();
  const idempotencyKey = deliveryKey(p.id, hash, delivery.sendKey, p.revision);
  let providerId: string;
  try {
    fault(ctx, 'send', 'Injected email failure (test).');
    providerId = await sendClientEmail({ to: p.intake.client_email, replyTo: owner?.email ?? ctx.user.email, ...mail, idempotencyKey });
  } catch (err) {
    const e = err instanceof AppError ? err : new AppError(502, 'send', String(err), 'Send again.');
    const uncertain = e.detail?.uncertain !== false; // anything not known to be a refusal is treated as "may have gone"
    await withRetry(() => db().from('deliveries')
      .update({ status: 'failed', error: e.message.slice(0, 500), send_key: nextSendKey(delivery.sendKey, uncertain), updated_at: new Date().toISOString() })
      .eq('id', delivery.id)).catch((dErr) => console.error('[send-fail-delivery-record-failed]', dErr));
    await saveProposal(id, p.version, { status: 'delivery_failed' }, [], {
      actor_id: ctx.user.id, step: 'send', outcome: 'failed', message: e.message, action: e.action, detail: { ...e.detail, attempt: delivery.attempt, send_key: delivery.sendKey, revision: p.revision, to: p.intake.client_email },
    }, 'send').catch((saveErr) => console.error('[send-fail-record-failed]', saveErr));
    throw new AppError(e.status, 'send', e.message, e.action, { ...e.detail, logged: true });
  }

  // The email is out. Record the delivery, the proposal and the log row in one transaction (mark_sent).
  // If that fails, the delivery keeps its token and key: sending again repeats the identical request, the email
  // service returns the first result without delivering again, and the record is completed.
  const tokenHash = createHash('sha256').update(delivery.token).digest('hex');
  // The frozen copy the client will see until the next version is sent.
  const snapshot = {
    intake: p.intake, supporting: p.supporting, generation_hash: p.generation_hash, approved_by: p.approved_by, approved_at: p.approved_at, pdf_path: p.pdf_path,
    sections: sections.map((s) => ({ key: s.key, position: s.position, body: s.body, origin: s.origin, flags: s.flags, sources_used: s.sources_used })),
  };
  // mark_sent adds what happened to the earlier links (all now show this version, or all cut for a new recipient).
  const versionNote = p.revision > 1 ? ` Version ${p.revision}.` : '';
  const { data: newVersion, error: mErr } = await withRetry(() => db().rpc('mark_sent', {
    p_delivery_id: delivery.id, p_proposal_id: id, p_approved_hash: hash, p_provider_id: providerId, p_token_hash: tokenHash, p_revision: p.revision, p_snapshot: snapshot,
    p_event: { actor_id: ctx.user.id, message: `Emailed to ${p.intake.client_name} (${p.intake.client_email}).${versionNote}`, detail: { provider_id: providerId, attempt: delivery.attempt, send_key: delivery.sendKey } },
  }));
  if (mErr) {
    console.error('[sent-but-not-recorded]', id, providerId, mErr);
    throw new AppError(500, 'send', `The email WAS sent (email id ${providerId}), but the app could not record it.`,
      'Press Send again in a few minutes. It repeats the identical request, so the client will not get a second copy; it only completes the record.', { provider_id: providerId });
  }
  logActivity(id, 'send', 'ok', `${p.ref}: emailed to ${p.intake.client_name}.${versionNote}`);
  return { version: newVersion as number, alreadySent: false };
}

async function claimDelivery(p: Proposal, hash: string): Promise<{ id: number; attempt: number; sendKey: number; token: string; createdAt: string; alreadySent: boolean }> {
  const fresh = randomBytes(24).toString('base64url');
  const { data: inserted, error } = await db().from('deliveries')
    .insert({ proposal_id: p.id, revision: p.revision, approved_hash: hash, to_email: p.intake.client_email, status: 'sending', link_token: fresh, send_key: 1 })
    .select('id, created_at').maybeSingle();
  if (inserted) return { id: inserted.id, attempt: 1, sendKey: 1, token: fresh, createdAt: inserted.created_at, alreadySent: false };
  if (error && error.code !== '23505') throw dbError('send', error);

  const { data: existing, error: rErr } = await db().from('deliveries').select('id, status, attempts, send_key, link_token, created_at, updated_at').eq('proposal_id', p.id).eq('revision', p.revision).eq('approved_hash', hash).single();
  if (rErr || !existing) throw dbError('send', rErr);
  if (existing.status === 'sent') return { id: existing.id, attempt: existing.attempts, sendKey: existing.send_key, token: '', createdAt: existing.created_at, alreadySent: true };
  if (existing.status === 'sending' && Date.now() - new Date(existing.updated_at).getTime() < SENDING_STALE_MS) {
    throw new AppError(409, 'send', 'This proposal is being sent right now.', 'Wait a moment and reload.');
  }
  // A failed (or crashed) attempt: claim the retry only if nobody else just did (compare-and-set on attempts).
  // Keep the same token, so the retried email is identical. A row from before tokens were kept gets a new token
  // and a new key, because its first email (if any) had a different link.
  const token = existing.link_token ?? fresh;
  const sendKey = existing.link_token ? existing.send_key : existing.send_key + 1;
  const next = existing.attempts + 1;
  const { data: claimed, error: uErr } = await db().from('deliveries')
    .update({ status: 'sending', attempts: next, send_key: sendKey, link_token: token, to_email: p.intake.client_email, updated_at: new Date().toISOString() })
    .eq('id', existing.id).eq('attempts', existing.attempts).select('id').maybeSingle();
  if (uErr) throw dbError('send', uErr);
  if (!claimed) throw new AppError(409, 'send', 'Someone else is sending this proposal right now.', 'Wait a moment and reload.');
  return { id: existing.id, attempt: next, sendKey, token, createdAt: existing.created_at, alreadySent: false };
}

/** A colleague takes over a proposal (owner away). The content and any approval are unchanged; the log says who from. */
export async function takeOver(ctx: Ctx, id: string, version: number) {
  requireSales(ctx);
  ctx.proposalId = id;
  const { p } = await loadProposal(id);
  if (p.owner_id === ctx.user.id) return { version: p.version, unchanged: true };
  const { data: from } = await db().from('profiles').select('full_name').eq('user_id', p.owner_id).maybeSingle();
  const newVersion = await saveProposal(id, version, { owner_id: ctx.user.id }, [], {
    actor_id: ctx.user.id, step: 'take_over', outcome: 'ok',
    message: `${ctx.user.full_name} took over ${p.ref} from ${from?.full_name ?? 'the previous owner'}. Client replies now go to ${ctx.user.full_name}.`,
    detail: { from: p.owner_id, to: ctx.user.id },
  }, 'take_over');
  return { version: newVersion };
}

export async function revokeLink(ctx: Ctx, id: string, version: number) {
  requireSales(ctx);
  ctx.proposalId = id;
  const { p } = await loadProposal(id);
  requireOwner(ctx, p, 'revoke_link');
  if (p.client_link_revoked || !p.sent_at) throw new AppError(422, 'revoke_link', 'There is no active client link.', 'Reload the page.');
  // Every link emailed for this proposal is cut in the same step as the flag, so none can be left working.
  const { data, error } = await withRetry(() => db().rpc('revoke_links', {
    p_id: id, p_expected_version: version,
    p_event: { actor_id: ctx.user.id, message: `${ctx.user.full_name} withdrew the client link. The client now sees a "withdrawn" notice.` },
  }));
  if (error) {
    if (error.message?.includes('version_conflict')) throw conflict('revoke_link');
    throw dbError('revoke_link', error);
  }
  logActivity(id, 'revoke_link', 'ok', `${p.ref}: client link withdrawn.`);
  return { version: data as number };
}

// Revisions: change a proposal after it has been sent ------------------------------------
// A sent proposal is never edited in place. "Revise" starts the next version of the same proposal; it goes through
// the checks and approval again. The client keeps seeing the last sent version (a frozen copy) until the new one is
// sent, and then every link they already have shows the new one.

export interface SentVersion {
  revision: number;
  approved_hash: string;
  approved_by: string | null;
  approved_at: string | null;
  intake: Intake;
  supporting: StoredDoc[];
  generation_hash: string | null;
  sections: StoredSection[];
  pdf_path: string | null;
  to_email: string;
  sent_at: string;
}

async function lastSentVersion(proposalId: string, revision?: number): Promise<SentVersion | null> {
  let q = db().from('sent_versions').select('revision, approved_hash, approved_by, approved_at, intake, supporting, generation_hash, sections, pdf_path, to_email, sent_at').eq('proposal_id', proposalId);
  if (revision !== undefined) q = q.eq('revision', revision);
  const { data, error } = await withRetry(() => q.order('revision', { ascending: false }).limit(1).maybeSingle());
  if (error) throw dbError('load', error);
  return (data as SentVersion | null) ?? null;
}

export async function revise(ctx: Ctx, id: string, version: number) {
  requireSales(ctx);
  ctx.proposalId = id;
  const { p } = await loadProposal(id);
  requireOwner(ctx, p, 'revise');
  // A second click (or a second tab) after the first one worked: nothing more to do.
  if (p.status !== 'sent' && p.revision > 1 && version !== p.version) return { version: p.version, revision: p.revision, unchanged: true };
  if (p.status !== 'sent') throw new AppError(422, 'revise', `${p.ref} has not been sent, so it can be changed directly.`, 'Reload the page.');
  if (p.version !== version) throw conflict('revise');
  const sent = await lastSentVersion(id);
  if (!sent) throw new AppError(422, 'revise', `${p.ref} has no record of what was sent, so it can't be revised safely.`, 'Create a new proposal for this client instead.');
  const next = p.revision + 1;
  try {
    // (A clash here is usually this person's own second click: see the catch.)
    const newVersion = await saveProposal(id, version, { status: 'draft', revision: next, approved_hash: null, approved_by: null, approved_at: null, pdf_path: null, review_note: null }, [], {
      actor_id: ctx.user.id, step: 'revise', outcome: 'ok',
      message: `${ctx.user.full_name} started version ${next} of ${p.ref}. The client still sees version ${sent.revision} until version ${next} is sent.`,
      detail: { revision: next, from_revision: sent.revision },
    }, 'revise');
    return { version: newVersion, revision: next, unchanged: false };
  } catch (err) {
    // Two clicks at the same moment: the other one already started this version, so there is nothing more to do.
    if (err instanceof AppError && err.status === 409) {
      const { p: now } = await loadProposal(id);
      if (now.status !== 'sent' && now.revision === next) return { version: now.version, revision: next, unchanged: true };
    }
    // The one-open-proposal-per-client rule: a separate draft for this client already exists.
    if (err instanceof AppError && String(err.detail?.db ?? '').includes('proposals_one_open_per_client')) {
      throw new AppError(409, 'revise', `Another open proposal for ${p.intake.company_name} already exists, so ${p.ref} can't be reopened.`, 'Finish or send that proposal first, or make your changes there.');
    }
    throw err;
  }
}

/** Undo "Revise": put the proposal back exactly as it was last sent. The discarded text stays in the section history. */
export async function discardRevision(ctx: Ctx, id: string, version: number) {
  requireSales(ctx);
  ctx.proposalId = id;
  const { p } = await loadProposal(id);
  requireOwner(ctx, p, 'discard_revision');
  if (p.status === 'sent') return { version: p.version, unchanged: true };
  if (p.revision <= 1) throw new AppError(422, 'discard_revision', `${p.ref} has never been sent, so there is no sent version to go back to.`, 'Edit the draft instead.');
  if (p.version !== version) throw conflict('discard_revision');
  // A send of this version may have reached the client: it must be settled first, not hidden by going back.
  const { data: tries, error: dErr } = await db().from('deliveries').select('status').eq('proposal_id', id).eq('revision', p.revision);
  if (dErr) throw dbError('discard_revision', dErr);
  if (p.status === 'delivery_failed' || (tries ?? []).some((d) => d.status === 'sending' || d.status === 'failed')) {
    throw new AppError(409, 'discard_revision', `A send of version ${p.revision} was already attempted, so it may have reached the client.`, 'Try sending again (it cannot deliver twice), or check the Resend dashboard, before discarding.');
  }
  const sent = await lastSentVersion(id);
  if (!sent || sent.revision !== p.revision - 1) throw new AppError(422, 'discard_revision', `The record of version ${p.revision - 1} is missing, so it can't be restored.`, 'Keep working on this version instead.');
  const rows = sent.sections.map((s) => ({ ...s, replaced_by: 'discard' as const }));
  const newVersion = await saveProposal(id, version, {
    status: 'sent', revision: sent.revision, intake: sent.intake, supporting: sent.supporting, generation_hash: sent.generation_hash,
    content_hash: sent.approved_hash, approved_hash: sent.approved_hash, approved_by: sent.approved_by, approved_at: sent.approved_at,
    pdf_path: sent.pdf_path, sent_at: sent.sent_at, review_note: null,
  }, rows, {
    actor_id: ctx.user.id, step: 'discard_revision', outcome: 'ok',
    message: `${ctx.user.full_name} discarded the changes in version ${p.revision}. ${p.ref} is back to version ${sent.revision}, exactly as sent. The earlier text is kept in the section history.`,
    detail: { discarded: p.revision, restored: sent.revision },
  }, 'discard_revision');
  return { version: newVersion, unchanged: false };
}

// The client's view (no sign-in, token only) -------------------------------------------

export async function clientView(token: string) {
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) throw new AppError(404, 'client_view', 'This proposal link is not valid.', 'Check the link in your email.');
  const tokenHash = createHash('sha256').update(token).digest('hex');
  const { data: link, error: lErr } = await withRetry(() => db().from('client_links').select('proposal_id, revision, revoked_at, revoked_reason').eq('token_hash', tokenHash).maybeSingle());
  if (lErr) throw dbError('client_view', lErr);
  if (!link) throw new AppError(404, 'client_view', 'This proposal link is not valid.', 'Check the link in your email.');
  const { data: p, error } = await db().from('proposals').select('*').eq('id', link.proposal_id).maybeSingle();
  if (error) throw dbError('client_view', error);
  if (!p) throw new AppError(404, 'client_view', 'This proposal link is not valid.', 'Check the link in your email.');
  const prop = p as Proposal;
  const contact = `Please contact ${prop.intake.salesperson_name} at Koya Talent`;
  if (link.revoked_at || prop.client_link_revoked) {
    throw new AppError(410, 'client_view', 'This proposal link has been withdrawn.', `${contact} for the latest version.`);
  }
  // Always the latest version sent, as a frozen copy: a revision in progress never shows here until it is sent.
  const sent = await lastSentVersion(prop.id);
  if (!sent) {
    await logEvent({ proposal_id: prop.id, actor_id: null, step: 'client_view', outcome: 'blocked', message: 'A client link was opened, but there is no sent version on record, so nothing was shown.', action: 'Check the proposal; it may need sending again.' });
    throw new AppError(409, 'client_view', 'This proposal is being updated.', `${contact}.`);
  }
  const validUntil = linkValidUntil(sent.sent_at);
  if (Date.now() > new Date(validUntil).getTime()) {
    throw new AppError(410, 'client_view', `This proposal expired on ${clientDate(validUntil)}.`, `Prices and availability may have changed. ${contact} for an up-to-date proposal.`);
  }
  // Integrity: the frozen copy must still be exactly the approved text.
  if (contentHash(sent.intake, sent.sections) !== sent.approved_hash) {
    await logEvent({ proposal_id: prop.id, actor_id: null, step: 'client_view', outcome: 'blocked', message: `A client link was opened, but the record of version ${sent.revision} no longer matches what was approved, so nothing was shown.`, action: 'Check the proposal; it may need sending again.' });
    throw new AppError(409, 'client_view', 'This proposal is being updated.', `${contact}.`);
  }
  let pdfUrl: string | null = null;
  if (sent.pdf_path) {
    const { data } = await db().storage.from('proposals').createSignedUrl(sent.pdf_path, 600, { download: `${prop.ref} ${sent.intake.company_name}.pdf` });
    pdfUrl = data?.signedUrl ?? null;
  }
  const earlier = sent.revision > 1 ? await lastSentVersion(prop.id, sent.revision - 1) : null;
  const { data: recent } = await db().from('events').select('id').eq('proposal_id', prop.id).eq('step', 'client_view').eq('outcome', 'ok')
    .gte('created_at', new Date(Date.now() - VIEW_LOG_EVERY_MS).toISOString()).limit(1);
  if (!recent?.length) {
    const old = link.revision < sent.revision ? ` (from the link emailed with version ${link.revision})` : '';
    await logEvent({ proposal_id: prop.id, actor_id: null, step: 'client_view', outcome: 'ok', message: `The client opened version ${sent.revision}${old}.`, detail: { revision: sent.revision, link_revision: link.revision } });
  }
  return clientDoc(prop.ref, sent.intake, sent.sections, sent.sent_at, validUntil, pdfUrl, sent.revision > 1 ? { revision: sent.revision, replaces: earlier?.sent_at ?? null } : null);
}

function clientDoc(ref: string, i: Intake, sections: { key: SectionKey; body: string }[], issued: string | null, validUntil: string | null, pdfUrl: string | null, update: { revision: number; replaces: string | null } | null) {
  return {
    ref,
    company_name: i.company_name,
    client_name: i.client_name,
    salesperson_name: i.salesperson_name,
    date_of_call: i.date_of_call,
    issued,
    valid_until: validUntil,
    sections: [...sections].sort((a, b) => SECTION_ORDER.indexOf(a.key) - SECTION_ORDER.indexOf(b.key)).map((s) => ({ key: s.key, title: SECTION_TITLES[s.key], body: s.body })),
    pdfUrl,
    update,
  };
}
const SECTION_ORDER = Object.keys(SECTION_TITLES) as SectionKey[];

/**
 * The client page as the client would see it once this version is sent, for a signed-in team member. Lets the team
 * check the client's view without the emailed link. Read-only, nothing is logged as a client view, and no PDF link
 * is handed out.
 */
export async function clientPreview(ctx: Ctx, id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new AppError(404, 'client_view', 'That proposal does not exist.', 'Go back to the in-tray.');
  ctx.proposalId = id;
  const { p, sections } = await loadProposal(id);
  const issued = p.status === 'sent' ? p.sent_at : null;
  const earlier = p.revision > 1 ? await lastSentVersion(id, p.revision - 1) : null;
  return {
    ...clientDoc(p.ref, p.intake, sections, issued, issued ? linkValidUntil(issued) : null, null, p.revision > 1 ? { revision: p.revision, replaces: earlier?.sent_at ?? null } : null),
    preview: true, status: p.status, revision: p.revision,
  };
}

// Daily sweep (Vercel cron) ------------------------------------------------------------
// Catches work that stopped half-way with nobody looking: a send that crashed mid-flight, and an
// approved proposal whose PDF never got built. Writes one 'sweep' log row every run, so the health
// check (and the outside watcher) can tell if the schedule itself has stopped.

const STUCK_SEND_MS = 10 * 60_000;
const SWEEP_LIMIT = 20; // per run: bounded work, the rest waits for the next run

export async function sweep(ctx: Ctx) {
  const started = Date.now();
  const summary = { stuckSends: 0, pdfsRebuilt: 0, pdfsFailed: 0, errors: [] as string[] };
  const cutoff = new Date(Date.now() - STUCK_SEND_MS).toISOString();

  // 1. Sends left in 'sending' for over 10 minutes: the app stopped mid-send. Whether the email left is unknown,
  //    so say so plainly rather than resend automatically (which could email the client twice).
  const { data: stuck, error: sErr } = await withRetry(() =>
    db().from('deliveries').select('id, proposal_id, to_email, attempts').eq('status', 'sending').lt('updated_at', cutoff).limit(SWEEP_LIMIT),
  );
  if (sErr) summary.errors.push(`stuck sends: ${(sErr as { message?: string }).message}`);
  for (const d of stuck ?? []) {
    try {
      const msg = 'The send was interrupted, so it is not known whether the email reached the client.';
      // The delivery keeps its token and key, so sending again repeats the identical request and is safe while the
      // email service still remembers the key (24 hours). Older than that, a person must check first.
      const action = `Send again within 24 hours of the first try: it repeats the identical email, so the client will not get a second copy. After 24 hours, check the Resend dashboard for an email to ${d.to_email} first.`;
      await db().from('deliveries').update({ status: 'failed', error: msg, updated_at: new Date().toISOString() }).eq('id', d.id).eq('status', 'sending');
      const { p } = await loadProposal(d.proposal_id);
      if (p.status === 'approved') {
        await saveProposal(p.id, p.version, { status: 'delivery_failed' }, [], { actor_id: null, step: 'sweep', outcome: 'failed', message: msg, action, detail: { delivery_id: d.id, attempt: d.attempts } }, 'sweep');
      } else {
        await logEvent({ proposal_id: p.id, actor_id: null, step: 'sweep', outcome: 'failed', message: msg, action, detail: { delivery_id: d.id } });
      }
      summary.stuckSends++;
    } catch (err) {
      summary.errors.push(`delivery ${d.id}: ${String(err).slice(0, 120)}`);
    }
  }

  // 2. Approved proposals with no PDF for over 10 minutes: build it now (safe to repeat: same file path per approved text).
  const { data: noPdf, error: pErr } = await withRetry(() =>
    db().from('proposals').select('id').eq('status', 'approved').is('pdf_path', null).lt('approved_at', cutoff).limit(SWEEP_LIMIT),
  );
  if (pErr) summary.errors.push(`missing PDFs: ${(pErr as { message?: string }).message}`);
  for (const row of noPdf ?? []) {
    try {
      const { p, sections } = await loadProposal(row.id);
      if (contentHash(p.intake, sections) !== p.approved_hash) continue; // text changed since approval: not ours to fix
      const { data: approver } = await db().from('profiles').select('user_id, role, full_name, email').eq('user_id', p.approved_by!).maybeSingle();
      const r = await buildPdf({ ...ctx, user: (approver ?? ctx.user) as Ctx['user'] }, p, sections);
      if (r.error) summary.pdfsFailed++;
      else summary.pdfsRebuilt++;
    } catch (err) {
      summary.errors.push(`pdf ${row.id}: ${String(err).slice(0, 120)}`);
    }
  }

  // 'failed': the check itself hit errors. 'blocked': it worked, but found something only a person can finish
  // (an interrupted send, a PDF that still won't build). Either one turns the health check red, so the outside
  // watcher emails the owner instead of the problem waiting until someone opens the proposal.
  const needsPerson = summary.stuckSends + summary.pdfsFailed > 0;
  const outcome = summary.errors.length ? 'failed' : needsPerson ? 'blocked' : 'ok';
  const message = `Daily check: ${summary.stuckSends} interrupted send${summary.stuckSends === 1 ? '' : 's'} marked, ${summary.pdfsRebuilt} missing PDF${summary.pdfsRebuilt === 1 ? '' : 's'} built${summary.pdfsFailed ? `, ${summary.pdfsFailed} PDF${summary.pdfsFailed === 1 ? '' : 's'} still failing` : ''}.`;
  await logEvent({ proposal_id: null, actor_id: null, step: 'sweep', outcome, message, action: summary.errors.length ? 'See the detail; the next daily run will try again.' : needsPerson ? 'Open the proposals marked "Send failed" or missing a PDF in the in-tray and finish them.' : null, detail: { ...summary, ms: Date.now() - started } });
  return { ok: outcome === 'ok', ...summary };
}
