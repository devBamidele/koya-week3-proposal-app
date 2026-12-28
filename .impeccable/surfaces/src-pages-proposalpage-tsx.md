---
version: 1
slug: "src-pages-proposalpage-tsx"
primary_target: "src/pages/ProposalPage.tsx"
related_targets: ["src/pages/InTray.tsx","src/pages/ClientProposal.tsx","src/pages/NewProposal.tsx"]
---

## Scope

Proposal workspace (one proposal: stage line, wall label of commitments, six sections, editing, regeneration, approval, delivery), the in-tray, the intake form and sign-in. Mode: Operate. The client proposal page, the PDF and the client email are a related Read surface in the same world.

## Audience and task

Salesperson at a laptop after a call: get from intake to an approvable draft and fix what Claude got wrong. Approver at a desk or on a phone: see the commitments and open items in seconds, then approve or send back. Client: read a calm, premium proposal and know price, timeline and deliverables first. Constraint: Week 2 graders marked down text-first screens, so prose never leads.

## Direction contract

THESIS: Each proposal is a work on view; its wall label states the facts and the room stays quiet. Refuses the SaaS sidebar, card grid, status pills and the old paper-office look.

OWN-WORLD: Warm gallery white #fbfaf7, ink #141414, stone #6f6a62, hairline #e3dfd8; one red dot (#c8102e) only for sent. Hanken Grotesk for labels, figures and UI; Newsreader serif for client reading and section text. No boxes: hairlines, scale and deep margins do the work.

STORY: Staff see stage, what blocks it and the one next action, then act. Clients see price, timeline and what they get, then read.

FIRST VIEWPORT: Left column (4/12): the wall label — KT ref, company in serif, price set very large, timeline, deliverables count, open items, then the single filled next-action button. Right (7/12): a thin stage line (Draft · Review · Approved · Sent) above the six sections as one-line rows. Signature: approval places a small seal beside the price; an edit after approval strikes it and holds an alert line until seen.

FORM: Contemporary gallery wall label and price list, position 5 of 7 (re-roll 1), seed 92fbe655.

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance

## Raises kept

Ground reads printed: warm near-white, ink never pure black, 1px hairlines only. Change stays lit until seen. One shared 12-column armature on every screen. Hierarchy by scale contrast: price very large, the rest small. In-tray reflows by whole rows, finished rows stay visible.
