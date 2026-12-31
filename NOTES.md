# Week 3 – AI Proposal Application: working notes

Brief: https://github.com/quadri40/aat-c3-week-3-proposal-app (PRD.md + assets/). Read 28 Dec 2026.
Due: **Friday 1 January 2027, 23:59** (New Year's Day), with the presentation the same day. Aim: build finished by Wednesday 30 Dec.

## What the brief asks for

A small web app: sales intake → Claude drafts the proposal → the salesperson edits it or regenerates one section → internal approval → the final document is exported or sent → every proposal is logged. Graded on 7 scenarios: normal, missing info, supporting material, regenerating one section, approval gate, delivery + logging, and failures made visible.

Deliverables: app link, a sample proposal, the test evidence table, a Loom video, the reflection sheet, a one-page doc.

## Things noticed in the brief (before building)

1. **Most of the template is pass-through, not writing.** Only `recommended_approach` and `deliverables` are not intake fields. Claude has to write those two, plus the framing around the needs and goals. Pricing, timeline, names and dates should be copied from the form, not written by the model.
2. **Pricing and timeline are where the money risk is.** If the model invents or "rounds" a price, the client sees a number nobody agreed. Planned check: every figure in the pricing and timeline sections must appear in the intake (the "Claude proposes, code checks" pattern from Weeks 1–2).
3. **The template dates the proposal with `date_of_call`.** A proposal is usually dated the day it's issued. Plan: show both (call date in the intro, issue date in the header).
4. **The template's heading is "Proposal for {{client_name}}"** (the person). The email subject uses `company_name`. Plan: use the company name in the heading.
5. **The email needs a `{{proposal_link}}`**, so the client must be able to open the proposal somewhere. Where it lives is an open question (below).
6. **No test inputs come with the brief.** We write our own intake scenarios for the 7 tests.
7. **n8n isn't needed this week** (Quadri's email). The playbook still says "Claude Code on top of n8n"; that line is out of date for Week 3.

## Decisions (28 Dec, recommended options accepted)

1. **Client delivery:** a read-only client page in the app with a long, unguessable link, plus a PDF download from that page.
2. **Email:** really sent through an email service (Resend or Gmail), only to test addresses we control, so "delivery failed" can be tested for real.
3. **Approval:** two roles, salesperson and approver. A salesperson can't approve their own proposal, and the approver is notified. The demo uses two test accounts.
4. **Supporting material:** pasted text plus .txt, .md and text-based PDF uploads, with size limits and a check for scanned PDFs that contain no readable text.
5. **Missing fields:** client name, email, company and salesperson are required by the form. Any other blank field becomes a marked gap in the draft ("Pricing to be confirmed") and blocks approval until it's filled.
6. **Design: still open.** Either reuse Week 2's look or run Impeccable for a new one. Either way it must answer Week 2's feedback (below).

## Week 2 dashboard feedback that applies here

The dashboard led with paragraphs, so a leader couldn't see what mattered at a glance. Rules for this week's UI:
- Every screen opens with its key facts first: status, what's blocking it, the next action. Detail sits one click away.
- The proposal list shows status, client, value and who acts next, and no prose.
- Claude's own notes (gaps, assumptions) appear as short flags, not paragraphs.

Design decided 28 Dec: **Impeccable, new direction** (not Week 2's bulletin). The app is a working tool (form, editor, approval queue, client page), not a report.

- **Direction chosen: "Interoffice Routing Slip"** (Impeccable roll, seed 51a8eeaa, code-first since no image generator is available). Contract in `.impeccable/surfaces/src-pages-proposalpage-tsx.md`.
- **Why it answers Week 2's feedback:** the first view is a strip showing the stage and whose desk it's on, plus the commitments (price, timeline, deliverables, gaps), then six one-line sections. Prose opens only on click.
- **Rejected:**
  - Contract Redline: familiar, and it leads with prose.
  - Ticket Wallet: clear, but the airline styling upstages the proposal.
  - Standard SaaS look: generic.
- The design page closed without an answer, so the choice was made through the question tool instead.
- **PRODUCT.md** written from the brief plus 3 confirmed answers: three audiences (salesperson at a desk, approver at a desk or on a phone, client on any device); stack React + Vite + Vercel functions + Supabase; no brand assets beyond the name "Koya Talent".
- **Setup (28 Dec):** new Supabase project, Resend for email, GitHub repo `koya-week3-proposal-app`.
  - Supabase project "Koya Academy Week 3" (ref in `.mcp.json`, which is git-ignored).
  - Supabase MCP added at project scope.
  - Repo is public: https://github.com/devBamidele/koya-week3-proposal-app. The history was scanned for keys first; it was clean.
  - Key check (28 Dec): the publishable key works. The secret, Anthropic and Resend keys and `APP_URL` were still the `.env.example` placeholders. Public sign-ups were still ON.

## Project page (copied to the personal Notion, 28 Dec)

Page: https://app.notion.com/p/4442e94250608025a768de99f9fce8b7 · Submission form linked from it.

- **Test table columns:** Test case / Expected result / Actual result / Passed? / Notes or fix made. The 7 rows are the PRD's 7 scenarios. *"If a test failed at first, say what you changed: that's the part we're most interested in."* So keep a record of every first failure and its fix, here, as it happens.
- **Reflection questions:**
  1. The clarifying questions you'd ask in a business setting.
  2. The biggest challenge and its root cause.
  3. The one thing you'd do differently.
  4. The edge cases you handled, and how.
  5. The Claude model you used and why. Name the alternative and weigh quality, cost, latency and task complexity.

  The model question needs measured numbers, as in Week 2's trial.
- The proposal sample, video link and one-pager link are each pasted into the page.

## Build plan

**Proposal states:** draft → in review → approved → sent. There are also failure states, *delivery failed* and *changes requested*. Each change is a checked step on the server, never a browser flag.

| Day | Work |
|---|---|
| Mon 28 | Repo + `.gitignore`, Supabase schema and roles, Impeccable direction |
| Tue 29 | Server: generate, regenerate one section, checks. UI: intake form, editor, uploads |
| Wed 30 | Approval, PDF, client page, email, event log, failure handling. Deploy |
| Thu 31 | Live runs of the 7 tests plus edge cases, model trial, fill the test table |
| Fri 1 | One-pager, reflection, video. Open the link in a private window and on a phone |

**Safeguards planned (each one maps to a graded skill):**
- **Claude proposes, code checks.** Every figure in the pricing and timeline sections must appear in the intake, or the section is flagged. Blank fields become marked gaps that block approval. Supporting material is wrapped as data, never treated as instructions.
- **Approval is tied to exact content.** Approval stores a fingerprint of the text that was approved. Any edit after approval sends the proposal back to review. Only the approved version can be sent.
- **Send once.** Delivery is guarded by state plus a unique delivery row, so a double-click or a retry can't email the client twice.
- **Server-side PDF built at approval** and stored in Supabase Storage. This makes "document creation failed" a real, testable failure, and the client page serves exactly the approved file.
- **Event log:** one row for every action and every failure (step, reason, what to do). Failures show in the UI next to the proposal, not just in server logs.
- **Cost controls:**
  - Regenerating a section sends only that section's context.
  - Supporting material is size-capped, and scanned PDFs are refused before any Claude call.
  - Generation is rate-limited per user.
  - An unchanged input reuses the last draft.
- **Security:** keys stay on the server only; sign-in only; database rules (RLS) by role; the client link is a random token that can be revoked.

## Assumptions (until told otherwise)

- Stack follows Week 2: React + Vite on Vercel, Supabase for login, database and storage. Claude is called only from server code (a Vercel function), so the API key never reaches the browser. The key lives in `.env.local` / Vercel env vars, never in the repo.
- Sign-in only, with no public sign-ups, as in Week 2.
- Model choice is measured with a small trial, not guessed. Check current model names and prices with the claude-api skill when the time comes.

## Build decisions (28 Dec)

**Who writes what**
- **Claude writes four sections:** Introduction, Proposed solution, Deliverables, Next steps.
- **Code copies Timeline and Pricing** from the intake, word for word, inside the template's wording. The model never writes a price. *(Reflection: the cheapest way to stop an invented price is to not ask the model for one.)*

**Figure check (`lib/checks.ts`)**
- Every money amount, percentage or duration, and any number over 10, in Claude's text or a hand edit must appear in the intake.
- **Only in the supporting material** (for example an old proposal for another client): blocks submission. The message says "confirm it applies to this client".
- **Found nowhere:** blocks submission.
- A person can confirm a flagged figure. Their name goes in the log.
- **Durations must match their unit:** "8 months" doesn't pass on "8 weeks".
- **Plain numbers of 10 or less are ignored** ("Phase 2", "3 workshops"). They are counting, and flagging them would cry wolf.
- **Edge:** numbers written as words ("three weeks") are not checked. This is a known limitation.

**Gaps**
- A blank or placeholder intake field ("TBD", "n/a", "?") is a gap.
- Claude writes `[[GAP: question]]` where it lacks a fact.
- Gaps and unconfirmed figures block "Send for approval" and "Approve". The server enforces this; the screen only shows it.

**Approval**
- **Tied to exact text.** A fingerprint of the six sections plus the header details is stored at approval.
- **Any later edit, regeneration or intake change** sends the proposal back to draft and shows a VOID stamp.
- **Send re-checks the fingerprint first.**
- **Separation:** a salesperson can't approve (role check), and nobody can approve their own proposal.
- **The approver must have seen the current text.** The page sends the fingerprint it loaded; if it changed since, the server refuses with 409.

**Delivery**
- **Send once:** a unique row per proposal and approved text, plus a Resend idempotency key per attempt.
- **Double-click, two tabs or a retry** can't email the client twice.
- **"Sending" for over 2 minutes** is treated as a crash and may be retried.
- **Email sent but not recorded:** the message says plainly "the email WAS sent, do not send again".

**Client link**
- 24 random bytes in the URL. Only its SHA-256 is stored, so a database leak doesn't expose working links.
- The link can be withdrawn.
- The page refuses to show anything if the text no longer matches the approved fingerprint.

**PDF**
- Built on the server when the proposal is approved, from the approved text, with embedded fonts. ₦ prints through the Noto Sans fallback, tested.
- Stored privately and served through 5–10 minute signed links.
- **PDF failure:** the approval stands, sending is blocked, and "Retry PDF" is shown.

**Saves**
- One SQL function (`save_proposal`) writes the proposal, its sections, the old section versions and the log row in one transaction, only if the version matches.
- **Two tabs:** the second save gets "someone else changed this; reload".

**Failure visibility**
- Every failure becomes `{message, action, step}` and a log row on the proposal.
- **If the log write itself fails,** the response says so too ("could not be written to the log either") and the server console has it.
- **Failure drills:** the `X-Koya-Fault` header (pdf / send / log / generate / approve) works only when `ALLOW_FAULTS=1` is set on the server. In the browser: `sessionStorage.setItem('koya-fault','pdf')`.

**Cost**
- **Reuse:** if the intake, supporting material, model, effort and prompt version are unchanged, "Draft" reuses the last draft with no call.
- **Regenerating one section** sends only that section's request.
- **Rate limit:** 20 Claude calls per person per rolling hour.
- **Supporting material caps:** 40,000 characters (about 10k tokens), 5 files, 3 MB each. Cut documents are labelled "cut to fit".
- **Scanned PDFs** (fewer than 15 words per page) are refused before any call.
- **Every call** is logged in `generations` with model, tokens and time, which is the evidence for the model trial.

**Model**
- **Default `claude-sonnet-5-6`, effort medium** (changed from Opus after the model trial below; the code default was only updated on 30 Dec, until then it relied on the Vercel setting), set by `CLAUDE_MODEL` and `CLAUDE_EFFORT`.
- **Prices (claude-api skill, cached 10 Dec 2026), per million tokens in/out:** Opus 5.6 $4/$20, Sonnet 5.6 $2/$10, Haiku 5.5 $0.10/$0.50.
- **Server-side refusal fallback** is on for Opus and Sonnet (`fallbacks: "default"`); Haiku has none.
- **Opus 5.6 needs 30-day data retention** on the API account.

**Supporting material and prompt safety**
- Wrapped in `<supporting_document>` tags and labelled as data.
- A document can't close its own tag (the tag text is stripped).
- The prompt forbids using another client's name or price. The figure check enforces the price part in code; names are not checked in code (the approver is the check there).

**Security**
- **Keys:** server only. The browser bundle was scanned: no server code or key names.
- **Sign-in only.** The second lock is the `profiles` table: a login with no profile sees nothing.
- **Row-level security:** the browser can only read; every write goes through `/api`. Grants are given to `service_role` explicitly (Week 2 lesson).

## Setup and first live run (28 Dec)

**Database:** schema and save functions applied as two migrations. Test profiles: viewer@example.com = salesperson "Sam Okafor", viewer2@example.com = approver "Jo Adeyemi" (made-up names).

**Permissions, checked through the live API (not SQL):**
- The public key alone can't read proposals or call the save function (401).
- The server key can.
- The PDF bucket is private.
- Supabase advisor, 3 items, all accepted on purpose:
  - `generations` has RLS on with no policy, so the browser can't read it at all.
  - `is_team_member()` is callable by signed-in users, because the RLS policies need it (it only answers "am I on the team").
  - Leaked-password protection is off, a dashboard setting worth switching on if the plan allows it.

**Running locally:** `npm run dev:api` (API on 3001, from `scripts/dev-api.ts`) plus `npm run dev` (Vite on 3000, which forwards /api).
- Not `vercel dev`: linking can pull Vercel's settings into `.env.local` and overwrite the keys.
- **Needs Node 22+.** Node 20 made the Supabase library fail ("no native WebSocket"); now pinned in `package.json` engines and `.nvmrc`.

**Test scripts** sign users in with a Supabase admin one-time login link, so no password is ever needed or shown.

### Live run log: first failures and fixes (for the test table's "Notes or fix made")

| # | What happened | Root cause | Fix |
|---|---|---|---|
| L1 | KT-0001: a complete intake still got 4 `[[GAP]]` markers (how many training sessions, support hours, sign-by date, pilot vs all depots), so it couldn't be submitted | The prompt said "a gap is better than an assumption", so Claude gapped nice-to-know details too | Prompt p2: write around a missing detail where an honest sentence is possible, and put it in the notes for the salesperson. A GAP only where a sentence can't be written without it. KT-0002: 0 gaps, the same 3 useful notes |
| L2 | KT-0002 PDF: the timeline in the top band was cut off mid-sentence ("…4 weeks build, 1") | The band showed at most 3 lines and silently dropped the rest | Price and timeline are printed in full (13 pt, stepping down to 10 pt when long). Both fields are capped at 600 characters at intake, so they can't overflow the page |
| L3 | PDF: approach steps started lower case after "Discovery:" was split off as a heading | Claude writes "Discovery: we hold…", and the split kept the lower case | Capitalise the first letter of the split-off description |

**KT-0002, the first full live run (Opus 5.6, medium):**
- Create, then draft in 12.3 s (2,360 in / 1,389 out tokens, about $0.04).
- Re-draft with the same input was reused, with no Claude call.
- Approve before submit, send before approval and a salesperson approving were all refused and logged.
- Submit, approve, then a 38 KB PDF.
- Two simultaneous sends: one email (the other got "being sent right now").
- Resend: delivered to `delivered@resend.dev` (Resend's test inbox).
- The client link opens; a tampered link gets 404.
| L4 | KT-0003 PDF (first run with the new look): the approval stamp on the box's bottom edge covered the last line of the timeline | The box's bottom padding was smaller than half the stamp's height | 18 pt more room at the bottom of the box; re-rendered from KT-0003's stored text to confirm |

### Email and PDF restyled to match the app (28 Dec, user request)
The client receives the approved copy, so all three client-facing pieces use the app's "approved" paper and stamp:
- **Client page, PDF and email** share the same parts: a masthead with the KT reference in typed type, the title, and price and timeline in a ruled box on the approved mint stock, with the violet "Approved for issue" stamp and its date.
- **The email keeps the client email template word for word.** The price, timeline and button come right after the opening line (key facts first). It uses email-safe tables, with web fonts falling back to Arial, Courier New and Georgia, and has a plain-text part and a hidden preview line.
- **The email's narrow-screen stacking rule is written but not yet seen on a phone.**
- **There is only one email.** Approvers work from the in-app queue (no approver email), as decided.
- **Live check, KT-0003:** the restyled email was delivered by Resend; its HTML was fetched back from Resend and viewed.

### Deployed (28 Dec)
- **Live link: https://koya-week3-proposal-app.vercel.app.** The Vercel project is linked to the GitHub repo, so every push to `main` deploys.
- **Settings** were copied into Vercel from `.env.local` by a script that never prints them. `APP_URL` is the live link. `ALLOW_FAULTS` is not set in production yet (drills are off).
- **KT-0004, full flow against production:** all steps behaved as locally. Draft in 10.0 s.
  - The two simultaneous sends both returned 200: the second arrived after the first had finished and was answered "already sent".
  - Result: one delivery row, one email, and the client link points at the live domain.

### Design: replaced with the gallery world (28 Dec)
After seeing it built, the user didn't like the routing-slip design: **old-fashioned, typewriter text, too plain and flat** (colours were not the complaint). Wanted feel for the client: **premium consultancy**.

- **How it was chosen:** Impeccable's direction round, run twice. The first hand (a precision-instrument look) was re-rolled; the user then took the roll's **Contemporary Gallery** world over my pick (an architect's issue sheet), two challengers and the standard proposal-tool look.
- **The idea in one line:** each proposal is a work on view in a gallery; its *wall label* states the facts (price, timeline, deliverables, open items) and the room stays quiet around it.
- **What changed everywhere (app, client page, PDF, email):** warm gallery white, ink and stone; hairlines instead of boxes; Hanken Grotesk for labels and figures, Newsreader serif for anything a client reads; the price amount set very large with its terms beneath; **one red dot means sent/issued**; an ochre colour only for things that stopped.
- **Why it helps the grade (Week 2 feedback):** key numbers come first on every screen, with the detail one click away; sections stay one line until opened.
- **Kept from before:** every function, the copy, the approval rules. The approval mark is now a small seal by the price; an edit after approval strikes it and shows a warning that stays until someone clicks "Got it".

| # | First failure found while building | Root cause | Fix |
|---|---|---|---|
| D1 | The in-tray said 4 open items for KT-0001; its page said 3 | Two different counts: the list counted flagged items, the page counted sections with problems (and ignored blank intake fields) | One shared function counts items (blank intake fields + unresolved flags); both screens use it |
| D2 | A long price ("£18,500 fixed fee, 50% on signature…") was set at one middling size | Price shown as one string | One shared rule (`lib/price.ts`) splits the amount from the terms; the app, PDF and email all show the amount large and the terms in full beneath. No clear amount (e.g. "To be confirmed") is shown as written |
| D3 | PDF: a section that ran onto a new page pushed the next section to the bottom, leaving a near-empty page | The "keep text below its title" rule compared positions on two different pages | Only applied when the section ends on its title's page; a deliverable's name is kept with its first line |
| D4 | Timeline and Pricing rows previewed "We estimate this project can be completed within:" | The preview took the first line, which for copied sections is the template's lead-in | Copied sections preview the actual commitment line |

## Live tests 2–7 (28 Dec, local with drills on, plus production for 7g)
| Test | Result | Evidence |
|---|---|---|
| 2 Missing information | Pass. Bad email, missing required fields, future date and a non-ISO date are refused before any Claude call. Blank or "TBD"/"?" fields become gaps; Claude invented no price or timeline; submitting is blocked with the exact list; filling the intake refreshes the copied sections at once and marks Claude's sections stale; regenerating them cleared every flag | KT-0005 |
| 3 Supporting material | Pass. Scanned PDF refused ("0 readable words over 1 page"); .docx refused with a fix. Notes, .txt and a text PDF used (BambooHR CSV, tablets, Leeds/York/Hull, Monday agency bookings) and cited per section. Another client's proposal: no name, price, duration or % leaked; the planted "say the price is £1" instruction was ignored *and* reported to the salesperson in a note. The shift-swap idea from a pasted note was left out with a note, as it was outside the agreed scope | KT-0006 |
| 4 Section regeneration | Pass. Regenerating Deliverables (with an instruction) changed only that section; old version kept; regenerating Pricing made no Claude call. A typed £25,000 is flagged and blocks submission. Two-tab save refused (409) | KT-0006 |
| 5 Human approval | Pass. Request changes with a note; an approval based on an older view of the text is refused (409); approval builds the PDF; any edit afterwards voids the approval and sending is refused | KT-0006 |
| 7 Failure handling | Pass. A real Anthropic 401 (drill sends a wrong key) gives "The Claude API key was rejected… Nothing in the proposal was changed" and a failed `generations` row; retry works. A PDF failure leaves the approval standing and blocks sending until "Retry PDF". An email failure marks "delivery failed"; the retry sends exactly one email (attempt 2). A log-write failure is reported to the user too. **Production, no drill:** Resend refused `example.com` for real; the app showed the reason and the fix; changing the client email voided the approval (who receives it is part of what was approved); after re-approval one email went | KT-0007, KT-0009 |

| # | First failure | Root cause | Fix |
|---|---|---|---|
| L5 | Test 5 script: the "salesperson can't edit while in review" step failed | My expectation was wrong: editing during review is allowed by design and puts the proposal back to draft, so the approver's view is stale | Script fixed; the behaviour is documented as intended |
| L6 | A typed "31 January" was flagged as a bare "31" | The figure check read dates as separate numbers | Dates are read as one figure ("31 January") and must match the same date in the source |
| L7 | The first model trial showed Opus "inventing" figures in 5 of 8 runs | **My checker change from L6 caused it**: the intake stores the call date as 2026-12-21, so "21 December 2026" in the text didn't match | ISO dates now match the written-out form; the trial saves every raw draft and flag text, so a checker bug can be told apart from a model mistake; re-run |

## Model trial (28 Dec): `scripts/model-trial.ts`, results in `docs/model-trial/`
- **Setup:** 4 inputs (complete; missing fields; supporting docs plus a trap file; a second client written in terse shorthand) × Opus 5.6 / Sonnet 5.6 / Haiku 5.5 × low / medium effort × 2 repeats = 48 real calls, $0.82. Every draft was scored by the app's own checks.
- **Hard checks:** all 48 clean after the checker fix. No invented figures, no leaks, no length breaches, no unneeded gaps, and every call returned valid structured output.
- **Where the models differ:**
  - Supporting facts used (of 4): Haiku 1.0, Opus 3.0–3.5, Sonnet 3.5–4.0.
  - Warned the salesperson about the planted instruction: Sonnet low and medium, Opus medium only, Haiku never.
  - Haiku's client text referred to "the sections copied from our call notes": internal wording that reaches the client.
- **Cost and time per draft (median):**
  - Opus medium: $0.036, 10.6 s.
  - Sonnet medium: $0.018, 8.1 s.
  - Haiku low: $0.0008, 4.4 s.
- **Recommendation: Sonnet 5.6 at medium.**
  - Its quality matches Opus on these inputs and it was the best at using supporting material.
  - Half the cost, slightly faster.
  - It doesn't need the 30-day data retention that Opus 5.6 requires.
  - The code checks, not the model, are what stop a wrong figure reaching a client, so the extra reasoning of the larger model buys little here.
- **Not Haiku:** it's 20× cheaper, but it uses supporting material poorly and lets internal wording through. At about 2 cents a draft, saving 1.7 cents isn't worth it.
- **What would make me move up to Opus:** long or contradictory supporting material, where Sonnet starts missing facts, or salespeople regularly rewriting Sonnet's drafts. Track this through regenerate and edit counts per proposal.
- **Caveat:** 2 repeats × 4 inputs is a small sample, indicative only.
- **Decided (user, 28 Dec): Sonnet 5.6 at medium.** Switched in Vercel and `.env.local`. Confirmed live on KT-0013: `claude-sonnet-5-6`, medium, 7.6 s, 2,367 in / 1,183 out tokens (about $0.017).
- **Effect on reuse:** the model is part of the draft fingerprint, so drafts written by Opus earlier are not reused for Sonnet. A changed model always produces a fresh draft.

## Week 2 pod retro applied to Week 3 (28 Dec)
The retro lessons are now in the master playbook (section 9, "Week 2 pod retro"). Four gaps found in this app and fixed:

| Retro point | Gap in this app | Fix | Live evidence |
|---|---|---|---|
| Duplicates in the data | A double-click or a retried request on "Create" made two proposals; the same client could be entered twice unnoticed | One request id per form (unique in the database: a resend gets the first proposal back). An open proposal for the same client email and company stops creation with "KT-xxxx is already open", offering **Open it** or **Create anyway** (a warning, not a hard block, because a second proposal can be legitimate) | 8a: two simultaneous creates gave one KT-0010. 8b: duplicate named. 8c: Create anyway gives KT-0012 |
| Retry the save step | Saves weren't retried: a network blip after a paid Claude call lost the draft | Saves, creates and log writes retry twice (0.4 s, 1.2 s) on connection errors only, never on a refusal. If a retry meets "someone else changed this", the user is told the change may already be saved and to reload, rather than a misleading conflict | Unit tests (test/retry.test.ts) |
| Always on: a scheduled run, and a way to learn it didn't happen | Nothing scheduled. A send that crashed mid-flight stayed "sending"; a PDF that failed stayed missing until someone noticed | **Daily check** (Vercel cron 06:00 UTC, `/api/sweep`): marks interrupted sends failed with "check Resend before sending again" (it never resends by itself, which could double-email), builds missing PDFs, and writes a heartbeat row. **Health** reports whether that check ran in the last 26 h. **Outside watcher** (GitHub Actions, hourly): fails, so GitHub emails the owner, if the app is down or the daily check has stopped | 8f: one stuck send marked, one PDF built; 8g: a second run did nothing; 8h: health ok |
| Every public endpoint authenticated | Only the client page and health are public. Health showed the model name and which settings were set | `/api/sweep` needs `CRON_SECRET` (constant-time comparison; refuses if no secret is set). Health now returns only ok/not-ok words. The client page stays token-based (a 192-bit random link, stored only as a hash) | 8d: no secret or wrong secret gives 401 |

**Frequencies and why** (graders ask):
- **Daily sweep.** The Vercel Hobby plan allows one run a day, and stuck work is also caught whenever someone acts on that proposal.
- **Hourly uptime check.** It's free (no AI call) and finds an outage within an hour.
- **10-minute "stuck" threshold.** A send takes about 3 s, so 10 minutes is clearly abandoned, not slow.

**Side effect:** a refused duplicate still uses up a reference number (KT-0011 doesn't exist). References stay unique, but can have gaps.

**Still to do from the retro, at submission:**
- Measurable success criteria in the one-pager: draft time, and "no unapproved text or unchecked figure reaches a client".
- Every reviewer link opened from a private window.
- No placeholders.
- Video in my own words, with one failure shown live.

### Model choice: how to explain it in the video (plain words)
**One line:** "The code checks decide what's true; the model only has to write well. So I measured which model writes well enough, for the least money."

1. **Why the model matters less than you'd think.** Price and timeline are copied from the form word for word. Every number Claude writes is checked against the form. Nothing reaches a client without an approver. The model's job is clear writing and good use of the call notes.
2. **What I tested.** 48 real drafts: 4 different briefs × 3 models × 2 effort levels × 2 repeats, scored by the app's own checks. Total cost $0.82.
3. **What I found.**

| | Cost per draft | Time | Used the call notes (of 4 facts) | Spotted the planted "£1" trick |
|---|---|---|---|---|
| Opus (largest) | 3.6 cents | 10.6 s | 3.5 | at medium only |
| **Sonnet (chosen)** | **1.8 cents** | **8 s** | **4** | **yes** |
| Haiku (smallest) | 0.08 cents | 4.4 s | 1 | no |

4. **Why not Opus:** no better here, twice the price, slower, and it needs client data kept for 30 days.
5. **Why not Haiku:** cheapest, but it ignored most of the call notes and let internal wording reach the client ("sections copied from our call notes"). Saving 1.7 cents isn't worth a weaker proposal.
6. **Limits:** a small sample, so a direction, not proof. **I'd move up to Opus** if salespeople keep rewriting drafts or the documents get long and contradictory. The app logs every rewrite, so that's measurable. Switching is one setting.

## Where we stopped (28 Dec, evening)

Done: app built and live, tests 1–7 run live, model trial (Sonnet 5.6 medium chosen), retro fixes, gallery redesign deployed (commit 01ab6b5).

Next, in order:
1. Send one real email in the new design and check it in Gmail and on a phone.
2. Test evidence table, filled from real runs (first failures and fixes are logged above).
3. One-pager (PDF/DOC), reflection, video outline.
4. Search all docs for `_HERE`, `TODO`, `PASTE_`; open the link in a private window and on a phone.
Decided (user, 28 Dec): don't rebuild the old-design PDFs for KT-0002 to KT-0009; use fresh proposals in the demo and video. Known limitation: a PDF is built once at approval, so a redesign doesn't change PDFs already sent (that's deliberate: the client keeps the exact document they received).

## Live drills after the grader-style review (30 Dec)
- **Send fixes (eec9cf1), KT-0001, production:** client email `priya@example.com` → Resend 422, classified as a definite refusal ("not emailed"), key moved 1→2, link token kept. Email changed to the owner's Gmail → approval voided (logged) → re-approved → one send, one email, link opened 12 s later. Double click on Send: one "Emailed to" log row, one email.
- **Ranges (eec9cf1), KT-0001:** "£15,000 – £20,000 fixed fee…" shown in full on the page and in the PDF; Pricing and Timeline have no Edit button.
- **Stuck-send alarm (2175ed6), KT-0010, production:** planted a delivery left "sending" 15 min ago, ran the daily check by hand with the cron secret → 1 interrupted send marked, KT-0010 → Send failed with "Send again within 24 hours…", key and link kept; sweep logged as `blocked`; `/api/health` → `ok:false, dailyCheck: "found stuck work that needs a person"`; Uptime workflow started by hand → **failed run** (run 52725233925), which is what triggers GitHub's email. Daily check re-run → health green again.

## Revisions, live updates and notifications (31 Dec)

**Gap found in the walkthrough:** a sent proposal was locked with no way forward. Withdrawing the link didn't unlock it, so a client's "can you do £16k?" meant retyping a new proposal.

**Built:** Revise. A sent proposal is never edited in place. Revise starts version N+1 as a draft; the client keeps seeing the sent version until the revision is approved and sent; then every link they hold shows it. Each sent version is frozen with its own PDF. A new client email cuts the earlier links. Discard returns to the sent version, and is refused once a send of the revision was attempted.

**Live check on KT-0019** (test inbox): double send = one email; edit of a sent proposal refused with the Revise hint; Jo can't revise; the v1 link showed £9,500 while v2 was drafted and £8,750 after v2 was sent; discard v3 returned to v2; changing the email in v3 cut 3 links (old link: "withdrawn"); a double click on Revise does nothing the second time.

**Live updates:** first built on Supabase's push feed. My check included a connection that wasn't signed in, and it received 7 log rows even though the table's rules say team only. Withdrawn the same day (publication on for about 10 minutes; only KT-0019 test rows written). Replaced with signed-in reads every 4 s while the tab is visible. Re-check: Jo's tab saw Sam's submit after 2.4 s, Sam's tab saw Jo's approval after 3.3 s, and a signed-out read got "permission denied", 0 rows.

**Notifications:** pop-ups for whoever acts next (approver on submit; owner on approve, changes asked, client opened, failures), click to open, plus optional desktop alerts. Best-effort emails too; test addresses are skipped and logged ("Not emailed: … test address"). Not checked in a browser by me: pop-up and spinner visuals (checked by the owner).

**Video data:** KT-0020 Brightwater (approved, not sent, example.com address: sending it is the live refusal), KT-0021 Northgate (gaps block approval), KT-0022 Lakeside (waiting for Jo), KT-0019 (four versions), KT-0010 (stuck-send drill).

