---
version: 1
slug: "src-pages-proposalpage-tsx"
primary_target: "src/pages/ProposalPage.tsx"
related_targets: ["src/pages/InTray.tsx","src/pages/ClientProposal.tsx"]
---

## Scope

Proposal workspace (one proposal: routing strip, commitments, six sections, editing, regeneration, approval, delivery) plus the in-tray list. Mode: Operate. The client proposal page is a related Read surface in the same world (the "white copy").

## Audience and task

Salesperson at a laptop after a call: get from intake to an approvable draft and fix what Claude got wrong. Approver at a desk or on a phone: see the commitments and gaps in seconds, then approve or send back. Constraint: Week 2 graders marked down text-first screens, so prose never leads.

## Direction contract

THESIS: A proposal is a document in transit. The screen shows whose desk it is on and what it commits the company to. It refuses the SaaS sidebar, card grid and status pills.

OWN-WORLD: Cool office-white ground, ink navy text. Ruled form fields with small printed caps labels and typed fills. Stage paper stock as a band: canary for draft, pink for review or changes, mint for approved, white for sent. Violet stamp ink for approved, red for blocked or void. Hairline modules, each with a header tab.

STORY: The salesperson sees where the proposal stands, what's missing and the one next step, and acts. The approver checks the commitments and stamps the proposal.

FIRST VIEWPORT: The KT reference number is the headline, top left. Beside it, the ruled routing strip, with the current box outlined and the next action at its right end. Below, a commitments band: price, timeline, deliverables and gaps, set at the large size. Then six one-line section modules. Signature: the approval stamp lands; an edit made after approval strikes the stamp through as VOID.

FORM: Interoffice routing slip, position 5 of 7, seed 51a8eeaa.

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance

## Raises kept

The reference number is the headline everywhere. Hairline modules with state tabs. Two type sizes in the working UI. Fixed stops, with a blocked stop shown as suspended along with its reason. Opening a section drops the others to one line.
