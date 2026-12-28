---
name: Koya Talent proposals
description: Each proposal is a work on view; its wall label states the facts and the room stays quiet.
colors:
  gallery-white: "#fbfaf7"
  gallery-white-shade: "#f4f2ed"
  paper: "#ffffff"
  ink: "#141414"
  ink-soft: "#34312d"
  stone: "#66615a"
  faint: "#9c968c"
  hairline: "#e4e0d9"
  hairline-strong: "#cdc7bd"
  issued-red: "#c8102e"
  ochre-alert: "#8a4600"
  ochre-wash: "#f7eee2"
typography:
  display-price:
    fontFamily: "'Hanken Grotesk', 'Helvetica Neue', Helvetica, Arial, sans-serif"
    fontSize: "clamp(3rem, 21cqi, 5rem)"
    fontWeight: 400
    lineHeight: 1.05
    letterSpacing: "-0.025em"
    fontFeature: "'tnum', 'lnum'"
  display-price-long:
    fontFamily: "'Hanken Grotesk', 'Helvetica Neue', Helvetica, Arial, sans-serif"
    fontSize: "clamp(2.25rem, 12.5cqi, 3.5rem)"
    fontWeight: 400
    lineHeight: 1.05
    letterSpacing: "-0.025em"
    fontFeature: "'tnum', 'lnum'"
  headline:
    fontFamily: "'Newsreader', 'Iowan Old Style', Georgia, serif"
    fontSize: "clamp(1.875rem, 3vw, 2.5rem)"
    fontWeight: 400
    lineHeight: 1.08
    letterSpacing: "-0.015em"
  page-title:
    fontFamily: "'Newsreader', 'Iowan Old Style', Georgia, serif"
    fontSize: "clamp(1.75rem, 3vw, 2.375rem)"
    fontWeight: 400
    lineHeight: 1.1
    letterSpacing: "-0.01em"
  title:
    fontFamily: "'Newsreader', 'Iowan Old Style', Georgia, serif"
    fontSize: "1.375rem"
    fontWeight: 400
    lineHeight: 1.2
  reading:
    fontFamily: "'Newsreader', 'Iowan Old Style', Georgia, serif"
    fontSize: "1.0625rem"
    fontWeight: 400
    lineHeight: 1.6
  body:
    fontFamily: "'Hanken Grotesk', 'Helvetica Neue', Helvetica, Arial, sans-serif"
    fontSize: "0.9375rem"
    fontWeight: 400
    lineHeight: 1.5
  label:
    fontFamily: "'Hanken Grotesk', 'Helvetica Neue', Helvetica, Arial, sans-serif"
    fontSize: "0.8125rem"
    fontWeight: 500
    lineHeight: 1.4
rounded:
  none: "0px"
  hairline: "2px"
  dot: "50%"
spacing:
  gutter: "clamp(1.25rem, 3.5vw, 3rem)"
  column-gap: "clamp(1.5rem, 3vw, 2.5rem)"
  row: "1rem"
  section: "1.75rem"
  frame-max: "82rem"
components:
  button-primary:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.gallery-white}"
    rounded: "{rounded.hairline}"
    padding: "0.55rem 1.05rem"
    height: "2.5rem"
  button-primary-hover:
    backgroundColor: "{colors.ink-soft}"
  button-primary-next-action:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.gallery-white}"
    rounded: "{rounded.hairline}"
    padding: "0.55rem 1.4rem"
    height: "3rem"
  button-secondary:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.ink}"
    rounded: "{rounded.hairline}"
    padding: "0.55rem 1.05rem"
    height: "2.5rem"
  button-quiet:
    backgroundColor: "transparent"
    textColor: "{colors.stone}"
    padding: "0.55rem 0.4rem"
  button-danger:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.ochre-alert}"
    rounded: "{rounded.hairline}"
  input-ruled:
    backgroundColor: "transparent"
    textColor: "{colors.ink}"
    rounded: "{rounded.none}"
    padding: "0.45rem 0"
  textarea:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.ink}"
    rounded: "{rounded.hairline}"
    padding: "0.65rem 0.75rem"
  notice-alert:
    backgroundColor: "{colors.ochre-wash}"
    textColor: "{colors.ink}"
    padding: "1rem 1.15rem"
  notice-info:
    backgroundColor: "{colors.gallery-white-shade}"
    textColor: "{colors.ink}"
    padding: "1rem 1.15rem"
  issued-dot:
    backgroundColor: "{colors.issued-red}"
    rounded: "{rounded.dot}"
    size: "0.6rem"
---

# Design System: Koya Talent proposals

## Overview

**Creative North Star: "The Contemporary Gallery"**

Each proposal is a work on view. Its wall label states the facts (reference, company, price, timeline, open items, the one next action) and the room around it stays quiet. The ground reads as printed gallery white, never screen white; ink is near-black, never pure black; every division is a 1px hairline. Hierarchy comes from scale contrast and deep margins, not from boxes, fills or colour: the price is set very large and almost everything else is small.

Two typefaces split the work cleanly. Hanken Grotesk carries labels, figures and controls; Newsreader carries anything meant to be read (company names, section text, the client document). The same world runs through the staff workspace, the in-tray (a gallery price list), the client page, the PDF and the client email, with the same palette values in each.

Colour is almost absent. There are two signals and they never trade roles: one small red dot means "sent / issued", and an ochre alert means anything that stopped (a gap, a failure, a voided approval, a blocking flag). The system rejects the SaaS sidebar, card grids, status pills and the earlier paper-office look.

**Key Characteristics:**
- Warm gallery white ground, near-black ink, stone secondary text, 1px hairlines.
- One shared 12-column armature: label in columns 1-4, content from column 6.
- Price as the single very large figure; tabular lining numerals everywhere numbers appear.
- Serif for reading, grotesk for labelling; no uppercase, no tracking-out.
- Red only as the issued dot; ochre as the only alert colour.
- Flat: no shadows, no cards, 2px corners at most.

## Colors

A near-monochrome gallery palette: warm whites and ink with two tiny, strictly separated signal colours.

### Primary
- **Gallery Ink** (#141414): body text, primary buttons, focus outlines, selection, and the heavier top rule that opens a list or form (`border-top: 1px solid ink`). It is the system's only "accent" in the usual sense.
- **Soft Ink** (#34312d): primary-button hover, notice body copy, price terms beneath the lead figure, field labels, readonly values.

### Secondary
- **Ochre Alert** (#8a4600): the single alert colour. Gaps ("Missing"), blocking flags, failed log lines, suspended stage, voided-approval text, error messages, the danger button, and the 2px top border of an alert notice.
- **Ochre Wash** (#f7eee2): background of alert notices and of highlighted gaps inside prose (`mark`).

### Tertiary
- **Issued Red** (#c8102e): one 0.6rem dot meaning "sent / issued". Appears beside the "Sent" stage word in the in-tray, beside the issued date on the client page, in the PDF and in the email, and in the favicon.

### Neutral
- **Gallery White** (#fbfaf7): page ground on every surface, including the PDF page fill and email background; also the text colour on ink buttons and the `theme-color`.
- **Gallery White Shade** (#f4f2ed): row hover in the price list and the info-notice background.
- **Paper** (#ffffff): the face of secondary buttons and textareas only, so an editable surface reads one step lighter than the wall.
- **Stone** (#66615a): secondary text: labels, hints, dates, placeholders, nav at rest, stage sub-lines. Shipped at #66615a (darker than the contract's #6f6a62) to hold text contrast on the warm ground.
- **Faint** (#9c968c): list markers and other non-text marks only.
- **Hairline** (#e4e0d9): the default 1px divider between rows, facts, modules, drawers.
- **Hairline Strong** (#cdc7bd): input underlines, button and textarea borders, completed stage segments, scrollbar thumb.

### Named Rules
**The One Red Dot Rule.** Red means sent or issued and nothing else. It is always a small round dot, never text, never a fill, never an error.

**The Single Alert Rule.** Ochre is the only colour for anything that stopped or needs a person. Never introduce a second warning hue, and never use red for errors.

**The Printed Ground Rule.** The ground is #fbfaf7 and ink is #141414; neither pure white (outside Paper's editable faces) nor pure black appears.

## Typography

**Display / Label Font:** Hanken Grotesk (with 'Helvetica Neue', Helvetica, Arial, sans-serif)
**Reading Font:** Newsreader (with 'Iowan Old Style', Georgia, serif)

**Character:** A plain, slightly warm grotesk for the label and the figures, against a contemporary book serif for anything read at length. The grotesk names and counts; the serif speaks.

### Hierarchy
- **Display Price** (400, clamp(3rem, 21cqi, 5rem) sized to the wall-label container, 1.05, -0.025em): the lead amount of the price only. Leads longer than 8 characters drop to clamp(2.25rem, 12.5cqi, 3.5rem). In the PDF the lead is 46pt (34pt long); in the email 56px (40px long).
- **Headline** (Newsreader 400, clamp(1.875rem, 3vw, 2.5rem), 1.08, -0.015em): the company name on the wall label; followed by "for [client]" in Newsreader italic 1.0625rem, stone.
- **Page Title** (Newsreader 400, clamp(1.75rem, 3vw, 2.375rem), 1.1): screen titles; sign-in heading 2.25rem; empty-state heading 1.75rem.
- **Title** (Newsreader 400, 1.375rem, 1.2): form legends; client document section headings at 500, 1.5rem.
- **Reading** (Newsreader 400, 1.0625rem, 1.6, max 68ch): section text, editor, client document (1.125rem on the client page).
- **Body** (Hanken Grotesk 400, 0.9375rem, 1.5; 1rem under 640px): interface text, fact values.
- **Label** (Hanken Grotesk 500, 0.8125rem): fact names, table headers, hints, field labels, log lines. Sentence case, no tracking.

### Named Rules
**The Scale Contrast Rule.** One figure is very large (the price lead); everything else is small. Don't add intermediate display sizes to compete with it.

**The Reading/Labelling Split Rule.** Newsreader for reading and names; Hanken Grotesk for labels, figures and controls. Numbers are always tabular lining (`tabular-nums lining-nums`).

**The Sentence Case Rule.** Labels are sentence case at normal tracking. No uppercase labels, no small-caps kickers.

## Layout

One 12-column armature on every screen, inside a frame of max 82rem with a fluid gutter (clamp(1.25rem, 3.5vw, 3rem)) and column gap clamp(1.5rem, 3vw, 2.5rem). On the proposal workspace and client page the wall label takes columns 1-4 (sticky at top 2rem) and the sheet takes columns 6-12, leaving column 5 as an empty margin. Forms use the same split: legend in 1-4, fields in 6-12 as a two-up grid. In-tray columns are set in twelfths so the Stage column starts at 6/12, matching where the workspace's section list begins.

Rhythm is ruled lists: rows of about 1rem vertical padding separated by hairlines, with a heavier ink rule opening each list (facts, sections, price list, first fieldset, sign-off, submit bar). Sections are one line each until opened. The top bar is 4.5rem tall with a hairline beneath.

At 960px the label and sheet stack to full width and the label stops being sticky. At 640px the stage line goes to two columns, the price list reflows into whole-row blocks (client and ref on one line, price full width, secondary columns hidden), field grids go single-column and body text rises to 1rem.

## Elevation & Depth

Flat. There are no box shadows as elevation anywhere. Depth is conveyed by hairline weight (hairline, hairline strong, ink), by the two near-white tones (ground vs. paper vs. shade), and by opacity (closed modules dim to 0.5 while another is open). The only box-shadow in the system is a 1px ink focus ring on fields.

### Named Rules
**The No Boxes Rule.** Hairlines, scale and margins do the work. No cards, no panels with shadows, no filled section containers; notices are the only tinted blocks.

## Shapes

Square by default. Buttons, textareas and the file button have barely-softened 2px corners; single-line inputs have no box at all, only a 1px underline. The only round form is the issued dot. Icons are an authored 16px set, 1.5 stroke, square caps and mitred joins, matching the ruled forms. The drawer disclosure is a drawn 1px chevron, not a glyph.

## Components

### Buttons
Restrained and exact; one filled button per view states the next action.
- **Shape:** gently squared (2px), min height 2.5rem; the next-action button is 3rem with wider padding.
- **Primary:** ink fill, gallery-white text, Hanken Grotesk 500 0.875rem; hover shifts to soft ink.
- **Secondary:** paper face with a hairline-strong border; hover darkens the border to ink.
- **Quiet:** no border or fill, stone text; hover goes ink with an underline.
- **Danger:** secondary shape with ochre text and an ochre border on hover (e.g. withdrawing a link).
- **Disabled:** 0.45 opacity, not-allowed cursor. Focus everywhere: 2px ink outline, 3px offset.
- **Link-button:** 0.8125rem 500 ink with a 1px underline at 0.2em offset, for inline actions such as "Got it".

### Notices
- **Alert:** ochre wash, 2px ochre top border, ochre icon; a bold line saying what failed, then soft-ink text saying what to do, actions on the right.
- **Info:** shade background, 1px hairline-strong top border, stone icon.

### Inputs / Fields
- **Style:** single-line inputs are an underline only (1px hairline strong, no radius, transparent); textareas and the section editor are paper boxes with a 1px hairline-strong border and 2px corners. The editor sets in Newsreader 1.0625rem.
- **Hover / Focus:** border goes stone on hover, ink on focus with a 1px ink ring.
- **Error / Readonly:** errors turn the border ochre with an ochre 0.8125rem message; readonly fields use a dashed border and soft-ink text.

### Navigation
Top bar: wordmark "Koya Talent" (600) with "Proposals" in stone; nav links in stone, ink on hover, ink with a 1px ink underline when active. Filters in the in-tray follow the same underline-when-pressed pattern.

### Wall Label (signature)
The proposal's facts as a gallery label: reference in tabular grotesk, company in serif headline, "for [client]" in italic stone, then a facts list opened by an ink rule and divided by hairlines (label above, value below). The price fact shows the lead amount at display size with the terms beneath in soft ink. Missing values show as ochre "Missing". Ends with the single next-action button and a short stone "why" line (max 30ch).

### Approval Line
A quiet line in label type beneath the facts: "✓ Approved" in 600 with approver and date in stone; it settles in with a short 4px rise. An edit after approval strikes "Approved" with an ochre strike, adds ochre "no longer counts", and holds an ochre explanation with a "Got it" link-button until seen.

### Stage Line
Four stops (Draft, Review, Approved, Sent) on a hairline, each with a 1px segment above it. Current: ink segment and 600 ink word. Done: hairline-strong segment, ink word. Suspended: ochre segment and text. Sub-lines in stone 0.8125rem, truncated.

### Price List (in-tray)
A full-width table opened by an ink rule, rows divided by hairlines, row hover in shade. Company in Newsreader 1.125rem; the price shows only the lead as a right-aligned tabular figure (words-only prices drop to stone 0.875rem). Stage words carry their tone (the issued dot for Sent, ochre 600 for stopped).

### Client Email and PDF
Same palette values and the same wall-label order (company headline, italic "for", price lead and terms, timeline, issued dot). The email is inline-styled tables with web-font stacks falling back to Helvetica and Georgia, because email clients don't load web fonts; its CTA is an ink 2px-corner button. The PDF embeds Hanken Grotesk and Newsreader with Noto Sans as a glyph fallback so a currency sign never drops, on an A4 page filled with gallery white. Sign-offs follow Koya's own templates verbatim ("Warm regards" on the PDF and client page, "Best regards" in the email).

## Do's and Don'ts

### Do:
- **Do** open every list, form and document block with a 1px ink rule and divide rows with 1px hairlines (#e4e0d9).
- **Do** keep the 12-column split: labels in columns 1-4, content from column 6.
- **Do** set the price lead with `splitPrice` and show it identically in app, PDF and email, with terms beneath.
- **Do** use tabular lining numerals for every figure, date and count.
- **Do** keep a change lit until it has been seen (voided approval, alerts), then let it go quiet.
- **Do** use stone (#66615a) for secondary text on the gallery ground; keep faint (#9c968c) for non-text marks.

### Don't:
- **Don't** use red for anything but the issued dot, and don't add a second alert colour beside ochre.
- **Don't** use cards, sidebars, status pills, shadows or filled section containers.
- **Don't** put a stamp or badge on approval; it is a line of label type.
- **Don't** use uppercase labels, eyebrows or kickers above headings.
- **Don't** use pure white grounds or pure black text.
- **Don't** let prose lead a staff screen; facts and the next action come first.
