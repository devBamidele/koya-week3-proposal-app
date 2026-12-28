// What stops a proposal going forward, in plain words. Pure code, shared by the server (which enforces it)
// and the browser (which shows it), so the two can never disagree.
import { isBlocking } from './checks.js';
import { validateIntake } from './intake.js';
import { INTAKE_LABELS, SECTION_TITLES, type Flag, type Intake, type SectionKey } from './types.js';

export function blockers(intake: Intake, sections: { key: SectionKey; flags: Flag[] }[]): string[] {
  const out: string[] = [];
  if (sections.length < 6) out.push('The draft has not been generated yet.');
  const { gaps } = validateIntake(intake as unknown as Record<string, unknown>);
  for (const g of gaps) out.push(`${INTAKE_LABELS[g]} is missing from the intake.`);
  for (const s of sections) {
    const n = s.flags.filter(isBlocking).length;
    if (n) out.push(`${SECTION_TITLES[s.key]}: ${n} item${n > 1 ? 's' : ''} to resolve.`);
  }
  return out;
}
