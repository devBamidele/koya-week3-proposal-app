// Shared types for server code and the browser.

export const SECTION_KEYS = [
  'introduction',
  'proposed_solution',
  'deliverables',
  'timeline',
  'pricing',
  'next_steps',
] as const;
export type SectionKey = (typeof SECTION_KEYS)[number];

export const SECTION_TITLES: Record<SectionKey, string> = {
  introduction: 'Introduction',
  proposed_solution: 'Proposed solution',
  deliverables: 'Deliverables',
  timeline: 'Timeline',
  pricing: 'Pricing',
  next_steps: 'Next steps',
};

/** Sections Claude writes. Timeline and pricing are copied from the intake by code, never written by the model. */
export const CLAUDE_SECTIONS = ['introduction', 'proposed_solution', 'deliverables', 'next_steps'] as const;
export type ClaudeSectionKey = (typeof CLAUDE_SECTIONS)[number];
export const COPIED_SECTIONS = ['timeline', 'pricing'] as const;

export type Status = 'draft' | 'in_review' | 'changes_requested' | 'approved' | 'sent' | 'delivery_failed';
export type Role = 'sales' | 'approver';

export interface Intake {
  client_name: string;
  client_email: string;
  company_name: string;
  date_of_call: string; // YYYY-MM-DD
  salesperson_name: string;
  client_needs_summary: string;
  project_scope: string;
  goals_and_objectives: string;
  recommended_services: string;
  proposed_timeline: string;
  estimated_pricing: string;
}

export const INTAKE_LABELS: Record<keyof Intake, string> = {
  client_name: 'Client name',
  client_email: 'Client email',
  company_name: 'Company name',
  date_of_call: 'Date of call',
  salesperson_name: 'Salesperson',
  client_needs_summary: "Summary of client's needs",
  project_scope: 'Project scope',
  goals_and_objectives: 'Goals and objectives',
  recommended_services: 'Recommended services or deliverables',
  proposed_timeline: 'Proposed timeline',
  estimated_pricing: 'Estimated pricing',
};

/** A problem the code found. Blocking flags stop submission until fixed or (for figures) confirmed by a person. */
export interface Flag {
  kind: 'gap' | 'figure' | 'source' | 'note' | 'stale';
  text: string;
  blocking: boolean;
  confirmed?: boolean;
  token?: string; // for figure flags: the exact figure found
}

export interface SupportingDoc {
  name: string;
  kind: 'pasted' | 'txt' | 'md' | 'pdf';
  chars: number;
  words: number;
  truncated?: boolean;
}
