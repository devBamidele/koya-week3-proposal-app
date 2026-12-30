// Adding and removing supporting documents on an existing proposal (30 Dec).
// The database is replaced with a stand-in and Claude must never be called.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { carrySameBasis } from '../lib/checks';
import { addDocument, MAX_FILES, MAX_TOTAL_CHARS, removeDocument, type ExtractedDoc } from '../lib/supporting';

const txt = (name: string, text: string) => ({ name, dataBase64: Buffer.from(text).toString('base64') });
const doc = (name: string, text: string, kind: ExtractedDoc['kind'] = 'txt'): ExtractedDoc => ({ name, kind, text, chars: text.length, words: text.split(/\s+/).length });
const words = 'The client runs three depots and wants route planning in one place.';

describe('addDocument / removeDocument', () => {
  it('adds a file with the same checks as at creation', async () => {
    const { docs, added } = await addDocument([doc('Call notes (pasted)', 'notes here', 'pasted')], txt('org-chart.txt', words));
    expect(docs).toHaveLength(2);
    expect(added.name).toBe('org-chart.txt');
    await expect(addDocument([], txt('brief.docx', words))).rejects.toMatchObject({ status: 415 });
    await expect(addDocument([], txt('empty.txt', ''))).rejects.toMatchObject({ status: 400 });
  });
  it('a sixth file is refused; pasted notes do not count as a file', async () => {
    const five = Array.from({ length: MAX_FILES }, (_, i) => doc(`f${i}.txt`, 'x'));
    await expect(addDocument(five, txt('six.txt', words))).rejects.toMatchObject({ status: 400 });
    await expect(addDocument([doc('Call notes (pasted)', 'x', 'pasted'), ...five.slice(1)], txt('five.txt', words))).resolves.toBeTruthy();
  });
  it('a repeated name gets a number, so nothing is overwritten', async () => {
    const { added } = await addDocument([doc('notes.txt', 'x')], txt('notes.txt', words));
    expect(added.name).toBe('notes.txt (2)');
  });
  it('the new file only gets what is left of the shared budget, and says it was cut', async () => {
    const big = doc('big.txt', 'a'.repeat(MAX_TOTAL_CHARS - 10));
    const { added } = await addDocument([big], txt('more.txt', words));
    expect(added.text.length).toBe(10);
    expect(added.truncated).toBe(true);
    await expect(addDocument([doc('full.txt', 'a'.repeat(MAX_TOTAL_CHARS))], txt('more.txt', words))).rejects.toMatchObject({ status: 400 });
  });
  it('removes by exact name; an unknown name is refused', () => {
    const { docs } = removeDocument([doc('a.txt', 'x'), doc('b.txt', 'y')], 'a.txt');
    expect(docs.map((d) => d.name)).toEqual(['b.txt']);
    expect(() => removeDocument([doc('a.txt', 'x')], 'nope.txt')).toThrow();
  });
});

describe('carrySameBasis', () => {
  it('keeps a confirmation only when the figure and the finding are unchanged', () => {
    const prev = [{ kind: 'figure' as const, token: '£9,000', blocking: true, confirmed: true, text: '"£9,000" comes from the supporting material, not this client\'s intake. Confirm it applies to this client.' }];
    const same = [{ ...prev[0], confirmed: false }];
    const nowhere = [{ ...prev[0], confirmed: false, text: '"£9,000" is not in the intake or the supporting material. Check it or remove it.' }];
    expect(carrySameBasis(same, prev)[0].confirmed).toBe(true);
    expect(carrySameBasis(nowhere, prev)[0].confirmed).toBe(false);
  });
});

// --- The workflow step ------------------------------------------------------------------------------

const state = vi.hoisted(() => ({ proposal: null as Record<string, unknown> | null, sections: [] as Record<string, unknown>[], saved: null as null | { patch: Record<string, unknown>; rows: Record<string, unknown>[]; event: Record<string, unknown> } }));

vi.mock('../lib/db', async (orig) => ({
  ...(await orig<typeof import('../lib/db')>()),
  loadProposal: async () => ({ p: structuredClone(state.proposal), sections: structuredClone(state.sections) }),
  saveProposal: async (_id: string, _v: number, patch: Record<string, unknown>, rows: Record<string, unknown>[], event: Record<string, unknown>) => { state.saved = { patch, rows, event }; return 8; },
}));
vi.mock('../lib/claude', async (orig) => ({
  ...(await orig<typeof import('../lib/claude')>()),
  callClaude: async () => { throw new Error('Claude must not be called when material changes'); },
}));

const { changeSupporting } = await import('../lib/workflow');

const intake = {
  client_name: 'Ada Obi', client_email: 'ada@example.com', company_name: 'Brightline', date_of_call: '2026-12-22', salesperson_name: 'Sam',
  client_needs_summary: 'x', project_scope: 'x', goals_and_objectives: 'x', recommended_services: 'x', proposed_timeline: '8 weeks', estimated_pricing: '£18,500 fixed fee',
};
const sales = { user: { id: 'u1', role: 'sales', full_name: 'Sam', email: 'sam@example.com' }, faults: '', proposalId: '' } as never;
const supportOnly = '"£9,000" comes from the supporting material, not this client\'s intake. Confirm it applies to this client.';

beforeEach(() => {
  state.saved = null;
  state.proposal = { id: 'p1', ref: 'KT-0001', status: 'approved', owner_id: 'u1', intake, version: 7, approved_hash: 'h', approved_by: 'u2', approved_at: 'x', pdf_path: 'p1/h.pdf',
    supporting: [doc('rates.txt', 'Last year we charged £9,000 for a pilot.')] };
  state.sections = [
    { key: 'proposed_solution', position: 1, body: 'A pilot like last year, at £9,000.', origin: 'claude', sources_used: ['rates.txt'], flags: [{ kind: 'figure', token: '£9,000', blocking: true, confirmed: true, text: supportOnly }] },
    { key: 'pricing', position: 5, body: 'Our fee: £18,500 fixed fee', origin: 'copied', sources_used: [], flags: [] },
  ];
});

describe('changeSupporting', () => {
  it('removing the document behind a confirmed figure makes it block again, and voids the approval', async () => {
    await changeSupporting(sales, 'p1', 7, { action: 'remove', name: 'rates.txt' });
    const { patch, rows, event } = state.saved!;
    expect(patch).toMatchObject({ status: 'draft', approved_hash: null, pdf_path: null, supporting: [] });
    const flags = rows[0].flags as { kind: string; confirmed?: boolean; text: string }[];
    expect(flags.find((f) => f.kind === 'figure')).toMatchObject({ blocking: true });
    expect(flags.find((f) => f.kind === 'figure')!.confirmed).toBeFalsy();
    expect(flags.find((f) => f.kind === 'figure')!.text).toMatch(/not in the intake or the supporting material/);
    expect(flags.find((f) => f.kind === 'stale')!.text).toMatch(/drew on "rates.txt", which was removed/);
    expect(rows.map((r) => r.key)).toEqual(['proposed_solution']); // copied sections untouched
    expect(event.message).toMatch(/removed "rates.txt".*approval is void/);
  });
  it('adding a document keeps confirmations whose basis is unchanged, and marks sections for review', async () => {
    await changeSupporting(sales, 'p1', 7, { action: 'add', file: txt('org-chart.txt', words) });
    const { patch, rows, event } = state.saved!;
    expect((patch.supporting as { name: string }[]).map((d) => d.name)).toEqual(['rates.txt', 'org-chart.txt']);
    const flags = rows[0].flags as { kind: string; confirmed?: boolean; text: string }[];
    expect(flags.find((f) => f.kind === 'figure')!.confirmed).toBe(true);
    expect(flags.find((f) => f.kind === 'stale')!.text).toMatch(/added "org-chart.txt"/);
    expect(event.message).toMatch(/added "org-chart.txt"/);
  });
  it('refuses a sent proposal, an out-of-date page and an approver', async () => {
    state.proposal!.status = 'sent';
    await expect(changeSupporting(sales, 'p1', 7, { action: 'remove', name: 'rates.txt' })).rejects.toMatchObject({ status: 422 });
    state.proposal!.status = 'draft';
    await expect(changeSupporting(sales, 'p1', 6, { action: 'remove', name: 'rates.txt' })).rejects.toMatchObject({ status: 409 });
    const approver = { user: { id: 'u2', role: 'approver', full_name: 'Jo', email: 'jo@example.com' }, faults: '', proposalId: '' } as never;
    await expect(changeSupporting(approver, 'p1', 7, { action: 'remove', name: 'rates.txt' })).rejects.toMatchObject({ status: 403 });
    expect(state.saved).toBeNull();
  });
});
