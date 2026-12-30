// Turns Claude's structured draft plus the intake into the six stored sections, and runs the checks.
import { createHash } from 'node:crypto';
import { carryConfirmations, checkFigures, gapFlags, sourceFlags } from './checks.js';
import type { FullDraft } from './prompt.js';
import { INTAKE_LABELS, SECTION_KEYS, type Flag, type Intake, type SectionKey } from './types.js';

export interface SectionRow {
  key: SectionKey;
  position: number;
  body: string;
  origin: 'claude' | 'copied' | 'edited';
  flags: Flag[];
  sources_used: string[];
}

export const gap = (q: string) => `[[GAP: ${q}]]`;

export function renderIntroduction(d: FullDraft['introduction']): string {
  return d.body.trim();
}
export function renderSolution(d: FullDraft['proposed_solution']): string {
  return `### Project scope\n${d.scope.trim()}\n\n### Recommended approach\n${d.approach.map((s) => `- ${s.trim()}`).join('\n')}`;
}
export function renderDeliverables(d: FullDraft['deliverables']): string {
  return d.items.map((i) => `- ${i.name.trim()}: ${i.description.trim()}`).join('\n');
}
export function renderNextSteps(d: FullDraft['next_steps']): string {
  return d.body.trim();
}

/** Timeline and pricing are copied word for word from the intake, using the Koya template's wording around them. */
export function copiedTimeline(intake: Intake, gaps: (keyof Intake)[]): string {
  const t = gaps.includes('proposed_timeline') ? gap('What timeline was agreed on the call?') : intake.proposed_timeline;
  return `We estimate this project can be completed within:\n\n${t}\n\nThis includes implementation, testing, and feedback iteration.`;
}
export function copiedPricing(intake: Intake, gaps: (keyof Intake)[]): string {
  const p = gaps.includes('estimated_pricing') ? gap('What price or price range was discussed?') : intake.estimated_pricing;
  return `The estimated cost for this engagement is:\n\n${p}\n\nIf your needs change during the project, we will work with you to adjust the scope and pricing.`;
}

export function intakeText(intake: Intake): string {
  return (Object.keys(INTAKE_LABELS) as (keyof Intake)[]).map((k) => intake[k]).join('\n');
}

/** Checks for one section. Copied sections can still contain a gap marker, but their figures are the intake's own. */
/**
 * Below this many real words a section is treated as empty. The shortest real section is a one-line next step
 * ("Reply to this email to confirm, and we will book the kick-off" is 12 words), so 5 only catches empty output.
 */
export const MIN_SECTION_WORDS = 5;

/** Claude's form allows empty text and empty lists; a section like that must never reach a client. */
export function shapeProblem(body: string): string | null {
  const lines = body.split('\n').map((l) => l.trim());
  // A heading with nothing under it ("### Recommended approach" and then the next heading or the end).
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i].startsWith('### ')) continue;
    let j = i + 1;
    while (j < lines.length && lines[j] === '') j++;
    if (j >= lines.length || lines[j].startsWith('### ')) return `"${lines[i].slice(4)}" has nothing under it. Regenerate the section or write it by hand.`;
  }
  // A list item with no text ("- :" from an empty deliverable).
  if (lines.some((l) => /^-\s*:?\s*$/.test(l))) return 'A list item in this section is empty. Regenerate the section or write it by hand.';
  if (/\[\[GAP:/.test(body)) return null; // a section that is only a gap marker is already blocked by the gap itself
  const words = lines.filter((l) => !l.startsWith('### ')).join(' ').match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu) ?? [];
  if (words.length < MIN_SECTION_WORDS) return 'This section came back empty. Regenerate it or write it by hand.';
  return null;
}

export function flagsFor(
  key: SectionKey,
  body: string,
  origin: SectionRow['origin'],
  sourcesUsed: string[],
  ctx: { intake: Intake; supportingText: string; docNames: string[] },
  previous: Flag[] = [],
): Flag[] {
  const flags: Flag[] = [...gapFlags(body)];
  if (origin !== 'copied') {
    const problem = shapeProblem(body);
    if (problem) flags.push({ kind: 'gap', blocking: true, text: problem });
    flags.push(...checkFigures(body, intakeText(ctx.intake), ctx.supportingText));
    flags.push(...sourceFlags(sourcesUsed, ctx.docNames));
  }
  return carryConfirmations(flags, previous);
}

export function assembleFull(
  draft: FullDraft,
  ctx: { intake: Intake; gaps: (keyof Intake)[]; supportingText: string; docNames: string[] },
): SectionRow[] {
  const bodies: Record<SectionKey, { body: string; origin: SectionRow['origin']; sources: string[] }> = {
    introduction: { body: renderIntroduction(draft.introduction), origin: 'claude', sources: draft.introduction.sources_used },
    proposed_solution: { body: renderSolution(draft.proposed_solution), origin: 'claude', sources: draft.proposed_solution.sources_used },
    deliverables: { body: renderDeliverables(draft.deliverables), origin: 'claude', sources: draft.deliverables.sources_used },
    timeline: { body: copiedTimeline(ctx.intake, ctx.gaps), origin: 'copied', sources: [] },
    pricing: { body: copiedPricing(ctx.intake, ctx.gaps), origin: 'copied', sources: [] },
    next_steps: { body: renderNextSteps(draft.next_steps), origin: 'claude', sources: draft.next_steps.sources_used },
  };
  return SECTION_KEYS.map((key, i) => ({
    key,
    position: i + 1,
    body: bodies[key].body,
    origin: bodies[key].origin,
    sources_used: bodies[key].sources,
    flags: flagsFor(key, bodies[key].body, bodies[key].origin, bodies[key].sources, ctx),
  }));
}

/** Notes Claude raised for the salesperson: shown as non-blocking flags on the introduction. */
export function noteFlags(notes: string[]): Flag[] {
  return notes.slice(0, 3).map((n) => ({ kind: 'note' as const, blocking: false, text: n }));
}

// Fingerprints -------------------------------------------------------------------------

/** Stable JSON (sorted keys) so the same content always hashes the same. */
export function stableJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stableJson).join(',')}]`;
  if (v && typeof v === 'object') {
    return `{${Object.keys(v as object)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stableJson((v as Record<string, unknown>)[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(v);
}
export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

/** What the client will see: every section body plus the commitments in the header. Approval is tied to this. */
export function contentHash(intake: Intake, sections: { key: string; body: string }[]): string {
  const header = {
    company: intake.company_name,
    client: intake.client_name,
    email: intake.client_email,
    salesperson: intake.salesperson_name,
    date: intake.date_of_call,
  };
  const body = [...sections].sort((a, b) => a.key.localeCompare(b.key)).map((s) => [s.key, s.body]);
  return sha256(stableJson({ header, body }));
}

/** What Claude would receive: if unchanged since the last good draft, the draft is reused (no call). */
export function generationHash(intake: Intake, supportingText: string, model: string, effort: string, promptVersion: string): string {
  return sha256(stableJson({ intake: { ...intake, client_email: '' }, supportingText, model, effort, promptVersion }));
}
