import { describe, it, expect } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { renderPdf } from '../lib/pdf.js';
import type { StoredSection } from '../lib/db.js';

const sections: StoredSection[] = [
  { key: 'introduction', position: 1, origin: 'claude', flags: [], sources_used: [], body: 'Thank you for taking the time to speak with us about dispatch at Brightline Logistics. Today your team plans routes by hand each morning, which delays first departures and makes late deliveries hard to spot early.\n\nThis proposal sets out how we would automate dispatch planning so your coordinators spend their time on exceptions, not spreadsheets.' },
  { key: 'proposed_solution', position: 2, origin: 'claude', flags: [], sources_used: [], body: '### Project scope\nAn automated dispatch planner that reads the day\'s orders, assigns drivers and alerts coordinators to late-running routes.\n\n### Recommended approach\n- Map the current morning planning process with your coordinators.\n- Build the order intake and driver assignment rules.\n- Add late-route alerts to the coordinators\' existing WhatsApp group.\n- Run in parallel with the manual process for two weeks, then switch over.' },
  { key: 'deliverables', position: 3, origin: 'claude', flags: [], sources_used: [], body: '- Dispatch planner: Assigns each order to a driver every morning from your order sheet.\n- Late-route alerts: Notifies coordinators when a route falls behind schedule.\n- Handover guide: A short guide so your team can adjust the rules themselves.' },
  { key: 'timeline', position: 4, origin: 'copied', flags: [], sources_used: [], body: 'We estimate this project can be completed within:\n\n8 weeks, in two phases (build 6 weeks, parallel run 2 weeks), starting the Monday after signature, with a go-live review at the end of week 8 and two weeks of follow-up support\n\nThis includes implementation, testing, and feedback iteration.' },
  { key: 'pricing', position: 5, origin: 'copied', flags: [], sources_used: [], body: 'The estimated cost for this engagement is:\n\n₦4,500,000 fixed fee (50% on kickoff, 50% on go-live)\n\nIf your needs change during the project, we will work with you to adjust the scope and pricing.' },
  { key: 'next_steps', position: 6, origin: 'claude', flags: [], sources_used: [], body: 'If you are happy with this proposal, we will send over an agreement to formalise the engagement and agree a kickoff date. You can reach us with any questions.' },
];

describe('renderPdf', () => {
  it('renders a proposal with a naira price', async () => {
    const bytes = await renderPdf({
      ref: 'KT-0007', sections, approvedBy: 'Sola Ade', approvedAt: '2026-12-29T10:00:00Z', hash: 'a1b2c3d4e5f60718',
      intake: { client_name: 'Ada Obi', client_email: 'ada@example.com', company_name: 'Brightline Logistics', date_of_call: '2026-12-22', salesperson_name: 'Tunde Bakare', client_needs_summary: '', project_scope: '', goals_and_objectives: '', recommended_services: '', proposed_timeline: '8 weeks, in two phases (build 6 weeks, parallel run 2 weeks), starting the Monday after signature, with a go-live review at the end of week 8 and two weeks of follow-up support', estimated_pricing: '₦4,500,000 fixed fee (50% on kickoff, 50% on go-live)' },
    });
    expect(bytes.length).toBeGreaterThan(5000);
    mkdirSync('test/out', { recursive: true });
    writeFileSync('test/out/sample.pdf', bytes);
  });
});
