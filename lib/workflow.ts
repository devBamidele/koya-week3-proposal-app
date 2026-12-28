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
import { isBlocking } from './checks.js';
import { callClaude, EFFORT, MODEL, type CallLog } from './claude.js';
import { db, dbError, loadProposal, logEvent, saveProposal, type Proposal, type StoredDoc, type StoredSection } from './db.js';
import { clientEmail, sendClientEmail } from './email.js';
import { AppError } from './errors.js';
import { fault, type Ctx } from './http.js';
import { validateIntake } from './intake.js';
import { renderPdf } from './pdf.js';
import { fullUserMessage, FullDraftSchema, PROMPT_VERSION, SECTION_SCHEMAS, sectionUserMessage } from './prompt.js';
import { buildSupporting, joinSupporting, type UploadedFile } from './supporting.js';
import { INTAKE_LABELS, SECTION_TITLES, type ClaudeSectionKey, type Intake, type SectionKey, type Status } from './types.js';

/** Claude calls per person per rolling hour. A busy salesperson drafts a handful of proposals a day; 20 leaves room for regenerations and stops a runaway loop or a stolen login from draining the API budget. */
export const CLAUDE_CALLS_PER_HOUR = 20;
/** A delivery marked "sending" for longer than this is assumed to have crashed and may be retried. */
const SENDING_STALE_MS = 2 * 60_000;

const EDITABLE: Status[] = ['draft', 'changes_requested', 'in_review', 'approved', 'delivery_failed'];

// Guards -------------------------------------------------------------------------------

function requireSales(ctx: Ctx) {
  if (ctx.user.role !== 'sales') throw new AppError(403, 'permission', 'Only salespeople can change proposal content.', 'Approvers can approve or request changes.');
}

function requireEditable(p: Proposal, step: string) {
  if (p.status === 'sent') throw new AppError(422, step, `${p.ref} has already been sent to the client, so it is locked.`, 'Create a new proposal for any changes.');
  if (!EDITABLE.includes(p.status)) throw new AppError(422, step, `${p.ref} can't be changed in its current state.`, 'Reload the page.');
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

async function enforceRateLimit(userId: string) {
  const since = new Date(Date.now() - 3600_000).toISOString();
  const { count, error } = await db().from('generations').select('id', { count: 'exact', head: true }).eq('user_id', userId).gte('created_at', since).neq('kind', 'trial');
  if (error) throw dbError('generate', error);
  if ((count ?? 0) >= CLAUDE_CALLS_PER_HOUR) {
    throw new AppError(429, 'generate', `You have used ${CLAUDE_CALLS_PER_HOUR} Claude drafts in the last hour.`, 'Wait a while, or edit the sections by hand. The limit protects the shared API budget.');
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
  const files = Array.isArray(ctx.body.files) ? (ctx.body.files as UploadedFile[]) : [];
  const docs = await buildSupporting(String(ctx.body.notes ?? ''), files);
  const cut = docs.filter((d) => d.truncated).map((d) => d.name);

  const { data, error } = await db().rpc('create_proposal', {
    p_owner: ctx.user.id,
    p_intake: intake,
    p_supporting: docs,
    p_event: {
      message: `{ref} created for ${intake.company_name}${docs.length ? ` with ${docs.length} supporting document${docs.length > 1 ? 's' : ''}` : ''}.`,
      action: gaps.length ? `Missing: ${gaps.map((g) => INTAKE_LABELS[g]).join(', ')}. These show as gaps and block approval until filled.` : null,
      detail: { gaps, warnings, truncated: cut },
    },
  });
  if (error) throw dbError('create', error);
  const row = (data as { id: string; ref: string; version: number }[])[0];
  return { id: row.id, ref: row.ref, version: row.version, gaps, warnings, truncated: cut };
}

// Generate the whole draft -------------------------------------------------------------

export async function generateDraft(ctx: Ctx, id: string, version: number) {
  requireSales(ctx);
  ctx.proposalId = id;
  const { p, sections } = await loadProposal(id);
  requireEditable(p, 'generate');
  const { gaps } = validateIntake(p.intake as unknown as Record<string, unknown>);
  const hash = generationHash(p.intake, joinSupporting(docsOf(p)), MODEL, EFFORT, PROMPT_VERSION);

  // Same input as the last good draft: reuse it, no Claude call. Regenerating one section is always available.
  if (p.generation_hash === hash && sections.length === 6) {
    await logEvent({ proposal_id: id, actor_id: ctx.user.id, step: 'generate', outcome: 'reused', message: 'Nothing changed since the last draft, so it was reused without calling Claude.' }, ctx.faults);
    return { reused: true, version: p.version };
  }

  await enforceRateLimit(ctx.user.id);
  fault(ctx, 'generate', 'Injected Claude failure (test).');
  const result = await callClaude({
    schema: FullDraftSchema,
    user: fullUserMessage(p.intake, gaps, docsOf(p)),
    step: 'generate',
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
    row = { key, position: current.position, body, origin: 'copied', sources_used: [], flags: flagsFor(key, body, 'copied', [], c) };
    detail = { copied_from_intake: true };
  } else {
    await enforceRateLimit(ctx.user.id);
    fault(ctx, 'regenerate', 'Injected Claude failure (test).');
    const k = key as ClaudeSectionKey;
    const others = sections.filter((s) => s.key !== key).map((s) => `## ${SECTION_TITLES[s.key]}\n${s.body}`).join('\n\n');
    const result = await callClaude({
      schema: SECTION_SCHEMAS[k],
      user: sectionUserMessage(k, p.intake, gaps, docsOf(p), others, instruction),
      step: 'regenerate',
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
  requireEditable(p, 'edit');
  const current = sections.find((s) => s.key === key);
  if (!current) throw new AppError(422, 'edit', 'This proposal has no draft yet.', 'Generate the full draft first.');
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
  requireEditable(p, 'intake');
  const merged = { ...p.intake, ...((ctx.body.intake ?? {}) as Record<string, unknown>) };
  const { intake, errors, gaps } = validateIntake(merged);
  if (Object.keys(errors).length) throw new AppError(400, 'intake', 'Some fields need fixing.', Object.values(errors).join(' '), { errors });
  const changed = (Object.keys(INTAKE_LABELS) as (keyof Intake)[]).filter((k) => intake[k] !== p.intake[k]);
  if (!changed.length) return { version: p.version, unchanged: true };

  // Copied sections follow the intake at once; Claude's sections are re-checked against the new figures
  // and marked so the salesperson can decide whether to regenerate them.
  const c = ctxOf(p, intake);
  const rows: (SectionRow & { replaced_by: 'intake_change' })[] = sections.map((s) => {
    if (s.key === 'timeline' || s.key === 'pricing') {
      const body = s.key === 'timeline' ? copiedTimeline(intake, gaps) : copiedPricing(intake, gaps);
      return { ...s, body, origin: 'copied', flags: flagsFor(s.key, body, 'copied', [], c), replaced_by: 'intake_change' };
    }
    const flags = flagsFor(s.key, s.body, s.origin, s.sources_used, c, s.flags).concat(
      s.flags.filter((f) => f.kind === 'note'),
      [{ kind: 'stale', blocking: false, text: `The intake changed (${changed.map((k) => INTAKE_LABELS[k]).join(', ')}) after this section was written. Regenerate it if it is affected.` }],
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

// Submit, approve, request changes -----------------------------------------------------

/** Everything that stops a proposal going forward, in plain words. Shared by submit and the UI. */
export function blockers(p: Proposal, sections: StoredSection[]): string[] {
  const out: string[] = [];
  if (sections.length < 6) out.push('The draft has not been generated yet.');
  const { gaps } = validateIntake(p.intake as unknown as Record<string, unknown>);
  for (const g of gaps) out.push(`${INTAKE_LABELS[g]} is missing from the intake.`);
  for (const s of sections) {
    const n = s.flags.filter(isBlocking).length;
    if (n) out.push(`${SECTION_TITLES[s.key]}: ${n} item${n > 1 ? 's' : ''} to resolve.`);
  }
  return out;
}

export async function submit(ctx: Ctx, id: string, version: number) {
  requireSales(ctx);
  ctx.proposalId = id;
  const { p, sections } = await loadProposal(id);
  if (p.status !== 'draft' && p.status !== 'changes_requested') throw new AppError(422, 'submit', `${p.ref} is not a draft.`, 'Reload the page.');
  const b = blockers(p, sections);
  if (b.length) throw new AppError(422, 'submit', `${p.ref} can't go for approval yet.`, b.join(' '), { blockers: b });
  const newVersion = await saveProposal(id, version, { status: 'in_review', content_hash: contentHash(p.intake, sections), review_note: null }, [], {
    actor_id: ctx.user.id, step: 'submit', outcome: 'ok', message: `${ctx.user.full_name} sent ${p.ref} for approval.`,
  }, 'submit');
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
  const b = blockers(p, sections);
  if (b.length) throw new AppError(422, 'approve', `${p.ref} still has open items.`, b.join(' '), { blockers: b });
  fault(ctx, 'approve', 'Injected approval failure (test).');

  const approvedAt = new Date().toISOString();
  const newVersion = await saveProposal(id, version, { status: 'approved', approved_hash: hash, approved_by: ctx.user.id, approved_at: approvedAt, review_note: null }, [], {
    actor_id: ctx.user.id, step: 'approve', outcome: 'ok', message: `${ctx.user.full_name} approved ${p.ref}.`, detail: { approved_hash: hash },
  }, 'approve');

  // The PDF is built from the approved text straight away. If it fails, the approval stands and
  // the failure is shown with a retry; sending stays blocked until the PDF exists.
  const pdf = await buildPdf(ctx, { ...p, status: 'approved', approved_hash: hash, approved_by: ctx.user.id, approved_at: approvedAt, version: newVersion }, sections);
  return { version: pdf.version, pdfError: pdf.error };
}

// PDF ----------------------------------------------------------------------------------

async function buildPdf(ctx: Ctx, p: Proposal, sections: StoredSection[]): Promise<{ version: number; error: { message: string; action: string } | null }> {
  try {
    fault(ctx, 'pdf', 'Injected PDF failure (test).');
    const { data: approver } = await db().from('profiles').select('full_name').eq('user_id', p.approved_by!).maybeSingle();
    const bytes = await renderPdf({ ref: p.ref, intake: p.intake, sections, approvedBy: approver?.full_name ?? 'Approver', approvedAt: p.approved_at!, hash: p.approved_hash! });
    const path = `${p.id}/${p.approved_hash}.pdf`;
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

export async function pdfLink(ctx: Ctx, id: string) {
  ctx.proposalId = id;
  const { p } = await loadProposal(id);
  if (!p.pdf_path) throw new AppError(404, 'pdf', 'There is no PDF yet.', 'It is created when the proposal is approved.');
  const { data, error } = await db().storage.from('proposals').createSignedUrl(p.pdf_path, 300, { download: `${p.ref}.pdf` });
  if (error) throw new AppError(502, 'pdf', 'Could not open the PDF.', 'Try again.');
  return { url: data.signedUrl };
}

// Send ---------------------------------------------------------------------------------

export async function send(ctx: Ctx, id: string, version: number, appUrl: string) {
  requireSales(ctx);
  ctx.proposalId = id;
  const { p, sections } = await loadProposal(id);
  if (p.status === 'sent') return { version: p.version, alreadySent: true };
  if (p.status !== 'approved' && p.status !== 'delivery_failed') throw new AppError(422, 'send', `${p.ref} has not been approved, so it cannot be sent.`, 'Send it for approval first.');
  const hash = contentHash(p.intake, sections);
  if (hash !== p.approved_hash) throw new AppError(409, 'send', 'The text no longer matches what was approved.', 'It needs approving again before it can be sent.');
  if (!p.pdf_path) throw new AppError(422, 'send', 'The PDF has not been created yet.', 'Retry the PDF first.');

  // Claim the delivery. The unique (proposal, approved text) row means two clicks or two tabs can't both send.
  const delivery = await claimDelivery(p, hash);
  if (delivery.alreadySent) {
    return { version: p.version, alreadySent: true };
  }

  const token = randomBytes(24).toString('base64url');
  const link = `${appUrl.replace(/\/$/, '')}/p/${token}`;
  const mail = clientEmail(p.intake, link, p.ref);
  const { data: owner } = await db().from('profiles').select('email').eq('user_id', p.owner_id).maybeSingle();
  let providerId: string;
  try {
    fault(ctx, 'send', 'Injected email failure (test).');
    providerId = await sendClientEmail({ to: p.intake.client_email, replyTo: owner?.email ?? ctx.user.email, ...mail, idempotencyKey: `${p.id}:${hash.slice(0, 24)}:${delivery.attempt}` });
  } catch (err) {
    const e = err instanceof AppError ? err : new AppError(502, 'send', String(err), 'Send again.');
    await db().from('deliveries').update({ status: 'failed', error: e.message.slice(0, 500), updated_at: new Date().toISOString() }).eq('id', delivery.id);
    await saveProposal(id, version, { status: 'delivery_failed' }, [], {
      actor_id: ctx.user.id, step: 'send', outcome: 'failed', message: e.message, action: e.action, detail: { ...e.detail, attempt: delivery.attempt, to: p.intake.client_email },
    }, 'send').catch((saveErr) => console.error('[send-fail-record-failed]', saveErr));
    throw new AppError(e.status, 'send', e.message, e.action, { ...e.detail, logged: true });
  }

  // The email is out. From here a failure must say so plainly, because sending again would duplicate it.
  const tokenHash = createHash('sha256').update(token).digest('hex');
  try {
    const { error: dErr } = await db().from('deliveries').update({ status: 'sent', provider_id: providerId, error: null, updated_at: new Date().toISOString() }).eq('id', delivery.id);
    if (dErr) throw dErr;
    const newVersion = await saveProposal(id, version, { status: 'sent', sent_at: new Date().toISOString(), client_token_hash: tokenHash, client_link_revoked: false }, [], {
      actor_id: ctx.user.id, step: 'send', outcome: 'ok', message: `Emailed to ${p.intake.client_name} (${p.intake.client_email}).`, detail: { provider_id: providerId, attempt: delivery.attempt },
    }, 'send');
    return { version: newVersion, alreadySent: false };
  } catch (err) {
    console.error('[sent-but-not-recorded]', id, providerId, err);
    throw new AppError(500, 'send', `The email WAS sent (email id ${providerId}), but the app could not record it.`, 'Do not send again. Reload the page; if it still shows unsent, tell the admin, who can mark it sent.', { provider_id: providerId });
  }
}

async function claimDelivery(p: Proposal, hash: string): Promise<{ id: number; attempt: number; alreadySent: boolean }> {
  const { data: inserted, error } = await db().from('deliveries').insert({ proposal_id: p.id, approved_hash: hash, to_email: p.intake.client_email, status: 'sending' }).select('id, attempts').maybeSingle();
  if (inserted) return { id: inserted.id, attempt: 1, alreadySent: false };
  if (error && error.code !== '23505') throw dbError('send', error);

  const { data: existing, error: rErr } = await db().from('deliveries').select('id, status, attempts, updated_at').eq('proposal_id', p.id).eq('approved_hash', hash).single();
  if (rErr || !existing) throw dbError('send', rErr);
  if (existing.status === 'sent') return { id: existing.id, attempt: existing.attempts, alreadySent: true };
  if (existing.status === 'sending' && Date.now() - new Date(existing.updated_at).getTime() < SENDING_STALE_MS) {
    throw new AppError(409, 'send', 'This proposal is being sent right now.', 'Wait a moment and reload.');
  }
  // A failed (or crashed) attempt: claim the retry only if nobody else just did (compare-and-set on attempts).
  const next = existing.attempts + 1;
  const { data: claimed, error: uErr } = await db().from('deliveries')
    .update({ status: 'sending', attempts: next, to_email: p.intake.client_email, updated_at: new Date().toISOString() })
    .eq('id', existing.id).eq('attempts', existing.attempts).select('id').maybeSingle();
  if (uErr) throw dbError('send', uErr);
  if (!claimed) throw new AppError(409, 'send', 'Someone else is sending this proposal right now.', 'Wait a moment and reload.');
  return { id: existing.id, attempt: next, alreadySent: false };
}

export async function revokeLink(ctx: Ctx, id: string, version: number) {
  requireSales(ctx);
  ctx.proposalId = id;
  const { p } = await loadProposal(id);
  if (p.status !== 'sent' || p.client_link_revoked) throw new AppError(422, 'revoke_link', 'There is no active client link.', '');
  const newVersion = await saveProposal(id, version, { client_link_revoked: true }, [], {
    actor_id: ctx.user.id, step: 'revoke_link', outcome: 'ok', message: `${ctx.user.full_name} withdrew the client link. The client now sees a "withdrawn" notice.`,
  }, 'revoke_link');
  return { version: newVersion };
}

// The client's view (no sign-in, token only) -------------------------------------------

export async function clientView(token: string) {
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) throw new AppError(404, 'client_view', 'This proposal link is not valid.', 'Check the link in your email.');
  const tokenHash = createHash('sha256').update(token).digest('hex');
  const { data: p, error } = await db().from('proposals').select('*').eq('client_token_hash', tokenHash).maybeSingle();
  if (error) throw dbError('client_view', error);
  if (!p) throw new AppError(404, 'client_view', 'This proposal link is not valid.', 'Check the link in your email.');
  const prop = p as Proposal;
  if (prop.client_link_revoked) {
    throw new AppError(410, 'client_view', 'This proposal link has been withdrawn.', `Please contact ${prop.intake.salesperson_name} at Koya Talent for the latest version.`);
  }
  const { sections } = await loadProposal(prop.id);
  // Integrity: the client only ever sees exactly the approved text.
  if (prop.status !== 'sent' || contentHash(prop.intake, sections) !== prop.approved_hash) {
    await logEvent({ proposal_id: prop.id, actor_id: null, step: 'client_view', outcome: 'blocked', message: 'A client link was opened but the text no longer matches the approved version, so nothing was shown.', action: 'Check the proposal; it may need sending again.' });
    throw new AppError(409, 'client_view', 'This proposal is being updated.', `Please contact ${prop.intake.salesperson_name} at Koya Talent.`);
  }
  let pdfUrl: string | null = null;
  if (prop.pdf_path) {
    const { data } = await db().storage.from('proposals').createSignedUrl(prop.pdf_path, 600, { download: `${prop.ref} ${prop.intake.company_name}.pdf` });
    pdfUrl = data?.signedUrl ?? null;
  }
  await logEvent({ proposal_id: prop.id, actor_id: null, step: 'client_view', outcome: 'ok', message: 'The client opened the proposal link.' });
  const i = prop.intake;
  return {
    ref: prop.ref,
    company_name: i.company_name,
    client_name: i.client_name,
    salesperson_name: i.salesperson_name,
    date_of_call: i.date_of_call,
    issued: prop.sent_at,
    sections: sections.map((s) => ({ key: s.key, title: SECTION_TITLES[s.key], body: s.body })),
    pdfUrl,
  };
}

