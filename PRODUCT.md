# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

React + Vite front end on Vercel. Vercel serverless functions (`/api`) do everything that needs a secret: Claude calls, PDF creation, email via Resend, state changes. Supabase provides login, the database (with row-level security by role) and file storage. Agreed 28 Dec 2026.

## Users

- **Salesperson** (primary): at a laptop right after a discovery call. Their job: turn call notes into a client-ready proposal quickly, fix what the AI got wrong, and get it approved and sent.
- **Approver** (sales lead): at a desk, or on a phone between meetings. Their job: see in seconds what a proposal commits the company to (price, timeline, deliverables, open gaps), then approve it or send it back.
- **Client** (external, read-only): opens the proposal link from an email on any device. Their job: understand the offer and its cost, and download the PDF.
- **Koya Academy graders** judge it as if they were this sales team.

## Product Purpose

After discovery calls, proposals are slow to write and vary in quality depending on who writes them. The app turns structured call inputs and supporting material into a structured proposal drafted by Claude. A person stays in control: edit, regenerate one section, internal approval, then delivery. Every proposal and every failure is logged. Success means a complete intake becomes an approvable draft in minutes, nothing reaches a client unapproved, and any failure says what broke and what to do.

## Positioning

Claude writes; code checks. Price, timeline, names and dates are copied from the intake, never written by the model. Any figure that doesn't match the intake is flagged. Missing information appears as a marked gap that blocks approval, never as an invented assumption. Approval is tied to the exact approved text, and any later edit sends the proposal back to review.

## Operating Context

- Proposal lifecycle: draft → in review → approved → sent. Side states: changes requested, delivery failed.
- Six proposal sections, from the Koya template: Introduction, Proposed Solution (scope + recommended approach), Deliverables, Timeline, Pricing, Next Steps.
- Intake fields: client name, client email, company name, date of call, salesperson name, client needs summary, project scope, goals and objectives, recommended services, proposed timeline, estimated pricing. Supporting material can be pasted text or .txt, .md or text-based PDF files.
- Client delivery: an email built from the Koya client email template, linking to a read-only proposal page (a revocable link with a random token) that offers a PDF download.

## Capabilities and Constraints

- No secret keys in the browser. Sign-in only, with no public sign-up. A salesperson can't approve their own proposal.
- Test data is fictional; email goes only to test addresses the owner controls.
- Prices are shown exactly as the salesperson entered them (any currency or range); the app never converts them or adds a currency.

## Brand Commitments

Company name "Koya Talent" (from the templates). No logo, colours or fonts exist; don't invent a logo.

## Evidence on Hand

The brief's templates (`assets/` in the brief repo): intake fields, proposal template, client email template. There are no real clients, testimonials or past proposals, and none may be invented.

## Product Principles

1. **Commitments first.** Every screen leads with status, what's blocking it, and the next action. Price, timeline and gaps come before prose. (Week 2's graders marked down a dashboard that led with paragraphs.)
2. **Detail on request.** Claude's prose and the full logs sit one click away, never on first view.
3. **Visible gaps beat confident guesses.** A missing or doubtful fact is labelled, never smoothed over.
4. **Failures say what broke, why, and what to do,** next to the proposal they affect.
5. **The client sees only approved work,** and it reads as a finished document.

## Accessibility & Inclusion

No set standard; aim for WCAG 2.2 AA (contrast, keyboard, reduced motion). Never use colour as the only signal for status.
