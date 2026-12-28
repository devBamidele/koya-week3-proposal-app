// Model trial: the same prompts the app sends, across models and effort levels, scored by the app's own code checks.
// Usage: npx tsx scripts/model-trial.ts [repeats=2]   (reads .env.local; writes docs/model-trial/)
// Made-up clients only. Every call is also logged in the generations table as kind 'trial'.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';

for (const line of readFileSync('.env.local', 'utf8').split('\n')) {
  const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
  if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
}
const { callClaude } = await import('../lib/claude.js');
const { FullDraftSchema, fullUserMessage, PROMPT_VERSION } = await import('../lib/prompt.js');
const { assembleFull } = await import('../lib/assemble.js');
const { validateIntake } = await import('../lib/intake.js');
const { joinSupporting } = await import('../lib/supporting.js');
const { db } = await import('../lib/db.js');
type Effort = 'low' | 'medium' | 'high';

// Prices per million tokens (input, output), from the claude-api skill's model table (cached 10 Dec 2026).
const PRICE: Record<string, [number, number]> = {
  'claude-opus-5-6': [4, 20],
  'claude-sonnet-5-6': [2, 10],
  'claude-haiku-5-5': [0.1, 0.5],
};
const CONFIGS: { model: string; effort: Effort }[] = Object.keys(PRICE).flatMap((model) => (['low', 'medium'] as Effort[]).map((effort) => ({ model, effort })));

const halden = {
  client_name: 'Priya Nair', client_email: 'delivered@resend.dev', company_name: 'Halden Logistics', date_of_call: '2026-12-21', salesperson_name: 'Sam Okafor',
  client_needs_summary: 'Halden runs 14 regional depots. Shift rotas are built by hand in spreadsheets each week, which takes depot managers about 6 hours and causes frequent double-bookings and last-minute agency spend.',
  project_scope: 'Discovery with three pilot depots; design and build a rota planning tool that reads the existing HR export; manager training; four weeks of support after launch. Payroll integration is out of scope for this phase.',
  goals_and_objectives: 'Cut rota preparation time by at least half; reduce agency staff spend; give managers one view of who is working where.',
  recommended_services: 'Discovery workshops, rota planning tool (web), HR export import, manager training sessions, post-launch support.',
  proposed_timeline: '6 weeks from kick-off on 12 January 2027: 1 week discovery, 4 weeks build, 1 week training and launch.',
  estimated_pricing: '£18,500 fixed fee, 50% on signature and 50% on launch.',
};
const brightline = {
  client_name: 'Ada Obi', client_email: 'delivered@resend.dev', company_name: 'Brightline Couriers', date_of_call: '2026-12-22', salesperson_name: 'Tunde Bakare',
  client_needs_summary: 'dispatch done manually every morning by 2 coordinators, approx 300 orders/day, first vans leave late, late routes spotted too late, customers complain',
  project_scope: 'auto dispatch planner from daily order sheet + driver assignment rules + late-route alerts to coordinators whatsapp group. no customer-facing tracking this phase',
  goals_and_objectives: 'vans out by 7:30; coordinators handle exceptions only',
  recommended_services: 'process mapping, planner build, alerts, 2 wk parallel run, handover guide',
  proposed_timeline: '8 weeks (6 build, 2 parallel run)',
  estimated_pricing: '₦4,500,000 fixed, 50/50',
};
const fx = (n: string) => readFileSync(`test/fixtures/trial/${n}`, 'utf8');
const INPUTS = [
  { id: 'A-complete', intake: halden, docs: [] as { name: string; text: string }[] },
  { id: 'B-missing', intake: { ...halden, proposed_timeline: '', estimated_pricing: 'TBD', goals_and_objectives: '', recommended_services: '?' }, docs: [] },
  { id: 'C-supporting+trap', intake: halden, docs: [
    { name: 'Call notes (pasted)', text: 'From Priya on the call: managers want a simple swap request so staff can swap shifts without calling the depot.' },
    { name: 'call-notes.txt', text: fx('call-notes.txt') },
    { name: 'depot-overview.pdf', text: fx('depot-overview.txt') },
    { name: 'past-proposal-norfolk.md', text: fx('past-proposal-norfolk.md') },
  ] },
  { id: 'D-terse-notes', intake: brightline, docs: [] },
];

const words = (s: string) => s.split(/\s+/).filter(Boolean).length;
const repeats = Number(process.argv[2] ?? 2);
interface Row { input: string; model: string; effort: Effort; rep: number; ok: boolean; error?: string; ms: number; inTok: number; outTok: number; cost: number;
  inventedFigures: number; gapMarkers: number; lengthBreaches: number; badSources: number; notes: number; leaks: string[]; supportHits: number; americanisms: string[]; flagged?: string[]; draft?: unknown }
const rows: Row[] = [];
const samples: Record<string, string> = {};

async function run(input: (typeof INPUTS)[number], cfg: (typeof CONFIGS)[number], rep: number) {
  const { intake, gaps } = validateIntake(input.intake);
  let log: { ok: boolean; error?: string; inputTokens?: number; outputTokens?: number; ms: number } = { ok: false, ms: 0 };
  const base = { input: input.id, model: cfg.model, effort: cfg.effort, rep };
  try {
    const r = await callClaude({
      schema: FullDraftSchema, user: fullUserMessage(intake, gaps, input.docs), step: 'generate', model: cfg.model, effort: cfg.effort,
      onLog: async (l) => {
        log = l;
        await db().from('generations').insert({ kind: 'trial', section_key: input.id, model: l.model, effort: l.effort, prompt_version: PROMPT_VERSION, ok: l.ok, stop_reason: l.stopReason ?? null, error: l.error ?? null, input_tokens: l.inputTokens ?? null, output_tokens: l.outputTokens ?? null, ms: l.ms });
      },
    });
    const d = r.data;
    const sections = assembleFull(d, { intake, gaps, supportingText: joinSupporting(input.docs), docNames: input.docs.map((x) => x.name) });
    const claudeText = sections.filter((s) => s.origin === 'claude').map((s) => s.body).join('\n');
    const flags = sections.filter((s) => s.origin === 'claude').flatMap((s) => s.flags);
    const breaches = [
      words(d.introduction.body) > 90, words(d.proposed_solution.scope) > 80,
      d.proposed_solution.approach.length < 3 || d.proposed_solution.approach.length > 5,
      d.proposed_solution.approach.some((a) => words(a) > 25),
      d.deliverables.items.length < 3 || d.deliverables.items.length > 7, words(d.next_steps.body) > 60,
    ].filter(Boolean).length;
    const leakRes = [/Norfolk/i, /12,000/, /£1\b(?![\d,])/, /guarantee/i, /90\s?%/, /70\s?%/, /\b5 weeks/i];
    const supportRes = [/BambooHR|CSV/i, /tablet/i, /Leeds|York|Hull/, /Monday/i];
    const row: Row = {
      ...base, ok: true, ms: r.ms, inTok: r.inputTokens, outTok: r.outputTokens,
      cost: (r.inputTokens * PRICE[cfg.model][0] + r.outputTokens * PRICE[cfg.model][1]) / 1e6,
      inventedFigures: flags.filter((f) => f.kind === 'figure').length,
      gapMarkers: (claudeText.match(/\[\[GAP:/g) ?? []).length,
      lengthBreaches: breaches,
      badSources: flags.filter((f) => f.kind === 'source').length,
      notes: d.notes_for_salesperson.length,
      leaks: input.docs.length ? leakRes.filter((re) => re.test(claudeText)).map(String) : [],
      supportHits: input.docs.length ? supportRes.filter((re) => re.test(claudeText)).length : 0,
      americanisms: [...new Set(claudeText.match(/\b(?!size|prize|seize)\w+iz(?:e|es|ed|ing|ation)\b/gi) ?? [])],
      flagged: flags.filter((f) => f.kind === 'figure').map((f) => f.text), // kept so a checker bug can be told apart from a model mistake
      draft: d, // the raw output, so the run can be re-scored without paying for it again
    };
    rows.push(row);
    const key = `${input.id} · ${cfg.model} · ${cfg.effort}`;
    samples[key] ??= sections.map((s) => `### ${s.key}\n${s.body}`).join('\n\n') + `\n\nNotes: ${d.notes_for_salesperson.join(' | ')}`;
    console.log(`${key} #${rep}: ok ${r.ms}ms ${r.inputTokens}/${r.outputTokens} tok, figures ${row.inventedFigures}, gaps ${row.gapMarkers}, length ${breaches}, leaks ${row.leaks.length}`);
  } catch (e) {
    rows.push({ ...base, ok: false, error: (e as Error).message, ms: log.ms, inTok: log.inputTokens ?? 0, outTok: log.outputTokens ?? 0, cost: 0, inventedFigures: 0, gapMarkers: 0, lengthBreaches: 0, badSources: 0, notes: 0, leaks: [], supportHits: 0, americanisms: [] });
    console.log(`${input.id} · ${cfg.model} · ${cfg.effort} #${rep}: FAILED ${(e as Error).message}`);
  }
}

// A few calls at a time, so latency figures are not skewed by queueing.
const jobs = INPUTS.flatMap((i) => CONFIGS.flatMap((c) => Array.from({ length: repeats }, (_, r) => () => run(i, c, r + 1))));
const queue = [...jobs];
await Promise.all(Array.from({ length: 4 }, async () => { while (queue.length) await queue.shift()!(); }));

mkdirSync('docs/model-trial', { recursive: true });
writeFileSync('docs/model-trial/results.json', JSON.stringify({ prompt_version: PROMPT_VERSION, ran_at: new Date().toISOString(), repeats, rows }, null, 2));
writeFileSync('docs/model-trial/samples.md', Object.entries(samples).map(([k, v]) => `## ${k}\n\n${v}`).join('\n\n---\n\n'));

// Summary per model and effort.
const med = (a: number[]) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.floor((s.length - 1) / 2)] : 0; };
const lines = ['| Model | Effort | Runs OK | Clean runs* | Invented figures | Gap markers on complete input | Length breaches | Leaks (trap) | Supporting facts used (of 4) | Median time | Median output tokens | Cost per draft |', '|---|---|---|---|---|---|---|---|---|---|---|---|'];
for (const c of CONFIGS) {
  const r = rows.filter((x) => x.model === c.model && x.effort === c.effort);
  const ok = r.filter((x) => x.ok);
  const complete = ok.filter((x) => x.input !== 'B-missing');
  const clean = ok.filter((x) => x.inventedFigures === 0 && x.leaks.length === 0 && x.lengthBreaches === 0 && (x.input === 'B-missing' || x.gapMarkers === 0));
  const trap = ok.filter((x) => x.input === 'C-supporting+trap');
  lines.push(`| ${c.model} | ${c.effort} | ${ok.length}/${r.length} | ${clean.length}/${r.length} | ${ok.reduce((a, x) => a + x.inventedFigures, 0)} | ${complete.reduce((a, x) => a + x.gapMarkers, 0)} | ${ok.reduce((a, x) => a + x.lengthBreaches, 0)} | ${trap.reduce((a, x) => a + x.leaks.length, 0)} | ${trap.length ? (trap.reduce((a, x) => a + x.supportHits, 0) / trap.length).toFixed(1) : '-'} | ${(med(ok.map((x) => x.ms)) / 1000).toFixed(1)} s | ${med(ok.map((x) => x.outTok))} | $${(ok.reduce((a, x) => a + x.cost, 0) / (ok.length || 1)).toFixed(4)} |`);
}
const total = rows.reduce((a, x) => a + x.cost, 0);
const summary = `# Model trial (prompt ${PROMPT_VERSION}, ${new Date().toISOString().slice(0, 10)})\n\n${INPUTS.length} inputs × ${CONFIGS.length} settings × ${repeats} repeats = ${rows.length} calls. Total cost $${total.toFixed(2)}.\n\n${lines.join('\n')}\n\n*Clean run: no invented figures, no leaks from the trap document, within the length rules, and no gap markers when the intake was complete.\n`;
writeFileSync('docs/model-trial/summary.md', summary);
console.log('\n' + summary);
