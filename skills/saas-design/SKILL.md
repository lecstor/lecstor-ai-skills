---
name: saas-design
description: >-
  Design, write, and polish high-converting SaaS landing pages, public product
  interfaces, and try-before-signup onboarding flows without the generic "AI
  slop" look or copywriting cadence. Supports two modes: (1) Build/Redesign
  (establishing a tailored visual direction, DESIGN.md tokens, real-product
  tryouts, and direct human copy) and (2) Audit/Polish (critiquing an existing
  site visually and in code to remove first- and second-order AI tells and
  tighten conversion craft). Use when creating, rewriting, or polishing a SaaS
  marketing site, public app surface, pricing/signup page, or onboarding flow.
license: MIT
metadata:
  author: lecstor
  version: "1.0.0"
---

# SaaS Design, Copy & Onboarding Craft

Build and polish public-facing SaaS interfaces that look human-directed, read
like a sharp founder wrote them, and convert curious visitors into active,
paying users.

Most AI-generated SaaS sites fail in two waves:
- **First-order slop:** purple-to-indigo glows, default Inter everywhere, 3-column
  icon-box feature grids, and copy stuffed with *"supercharge"* and *"seamless"*.
- **Second-order slop:** even "clean" AI sites still *feel* AI because of uniform
  section rhythm, decorative eyebrows/badges on every heading, synthetic social
  proof, flat transitions, robotic copy cadence (binary reversals, forced triads,
  em-dash habits), and a wall of marketing prose hiding the actual product.

This skill eliminates both waves while optimizing every screen for **try -> sign
up -> pay**.

## Bundled References & Tools

Load these on demand as you move through the workflow:
- [`references/anti-slop-visual.md`](./references/anti-slop-visual.md) — First-
  and second-order visual tells, OKLCH color craft, typography discipline, subtle
  borders/shadows, tactile motion, and component polish.
- [`references/anti-slop-copy.md`](./references/anti-slop-copy.md) — Human SaaS
  copywriting rules, banned patterns & cadences, headline/CTA formulas, and a
  5-dimension anti-slop scoring rubric.
- [`references/onboarding-conversion.md`](./references/onboarding-conversion.md) —
  Product-led onboarding architecture, interactive try-before-signup patterns,
  state handoff from tryout to account, real proof, and pricing clarity.
- [`references/polish-audit.md`](./references/polish-audit.md) — Visual + code +
  copy critique protocol (`P0`–`P3` severity, `Before / After / Why` table,
  desktop + mobile viewport checks).
- [`scripts/slop-check.mjs`](./scripts/slop-check.mjs) — Zero-dependency Node
  18+ scanner that flags mechanical CSS, motion, copy, and placeholder tells in
  frontend source files.

---

## Choose Your Mode

Decide up front which mode fits the user's request:

1. **Build / Redesign Mode** — Creating a new landing page, public interface,
   pricing/signup flow, or doing a ground-up redesign. Follow **Steps 1–5**.
2. **Audit / Polish Mode** — Improving an existing site that is *"not bad, but
   still feels a bit AI / needs polish."* Read [`references/polish-audit.md`](./references/polish-audit.md),
   run `scripts/slop-check.mjs`, inspect rendered screenshots (desktop + mobile),
   deliver a prioritized critique, and apply surgical polish passes without
   breaking the existing brand identity unless asked.

---

## Step 1: Lock Product Truth & Visual Direction Before Writing Code

Never jump straight into JSX/HTML. First gather (from the repo, live site, or a
few crisp questions) and write down a short **Product & Design Brief** (or
create/update `DESIGN.md` in the project root so future sessions stay coherent):

1. **Product Truth (for conversion & copy):**
   - **What it actually does** in one plain sentence a skeptical user believes.
   - **Who uses it & the exact painful moment** right before they search for it.
   - **The fastest "Aha!" moment:** what can a visitor *try, inspect, or run* in
     under 30 seconds without creating an account?
   - **The upgrade / payment trigger:** why do free/trial users eventually pay?
   - **Real proof available:** real screenshots, live demos, benchmarks, real
     customer quotes, or founder credibility. **Never invent testimonials,
     company logos, or fake metrics.**

2. **Committed Visual Direction:**
   - Honor any existing brand system or explicit user direction. Otherwise derive
     palette, density, typography, and material feel from the **product's actual
     domain** (e.g., crisp print/paper ink and precision margins for a PDF tool;
     warm editorial craft for a publishing/bar/hospitality tool; crisp tactile
     utility for a productivity app) — not generic "SaaS dark neon" or default
     beige-and-terracotta.
   - Set three explicit dials before coding:
     - **Visual Density** (`airy` / `balanced` / `compact-tool`)
     - **Aesthetic Restraint** (`quiet-utilitarian` / `editorial-craft` / `bold-chromatic`)
     - **Motion Restraint** (`minimal-tactile` / `purposeful-guided` — default to
       `minimal-tactile` for SaaS utilities; save heavier choreography for launch
       storytelling)
   - Define concrete tokens in CSS custom properties or Tailwind `@theme`:
     - Surface hierarchy (page canvas, subtle raised surface, inset/well surface)
     - Ink hierarchy (primary text, secondary text, muted text — all passing
       WCAG AA `4.5:1` contrast, using **tinted neutrals** rather than pure `#000`
       or flat Tailwind grays)
     - **One** deliberate brand accent (plus semantic status colors reserved
       strictly for real interactive/validation state)
     - **At most 2 font families** (1 versatile sans across weights, or 1
       distinctive display/editorial face + 1 clean workhorse sans; add mono
       only for genuine code/CLI/technical data — use `tabular-nums` for prices
       and counters instead).

---

## Step 2: Architect for Onboarding First (Try -> Sign Up -> Pay)

Read [`references/onboarding-conversion.md`](./references/onboarding-conversion.md)
before structuring the page.

Every public SaaS page has one primary job: **shorten the distance between
landing and experiencing the product's core value.**

- **Lead with the real product, not an adjective wall:**
  - If the product is an interactive tool, utility, or generator, put a **working
    micro-tryout, live preview, or interactive artifact** above the fold or
    immediately visible on scroll. Let visitors click, paste, toggle, or upload
    before asking for an email.
  - If a live sandbox isn't feasible, show a **real, legible, crisp product
    interface** (real UI state with realistic domain data — never an abstract
    stock illustration or blurred decorative dashboard).
- **Break the 7-band SaaS conveyor belt:**
  - Do not mechanically stack `Hero -> Logo Strip -> 3-Col Icon Cards -> Bento
    -> Fake Testimonials -> 3-Tier Pricing -> Boxed CTA`.
  - Include only sections that **answer a real buyer objection or advance the
    user toward trying the product**. A sharp 4-section page with a live tryout
    outconverts a bloated 9-section template every time.
  - Vary visual rhythm across sections: pair a commanding opening viewport with a
    tight interactive workbench, an asymmetric workflow breakdown, a transparent
    pricing block, and a quiet, confident closing CTA.
- **Design the tryout -> signup handoff:**
  - Soft-gate at the moment of **value capture** (saving, exporting clean/HD,
    sharing a link, syncing, or running a second job) — never before the visitor
    has seen what the product does.
  - Preserve whatever the visitor built or configured during the tryout when
    they sign up so they land in a populated workspace, not a blank screen.
  - Keep signup forms minimal (email + magic link / OAuth / 1-step password) and
    state clearly next to the CTA what happens on click (e.g., *"No credit card
    needed"* — only when true).

---

## Step 3: Execute Visual & Interaction Craft Without AI Tells

Read [`references/anti-slop-visual.md`](./references/anti-slop-visual.md) while
building or refining components.

Non-negotiable visual standards:
- **Typography discipline:** At most 2 font families; lock 3–4 consistent body
  scale steps below the hero; apply `text-wrap: balance` on headings and
  `text-wrap: pretty` on paragraphs; keep prose `<= 65ch`; tighten display
  tracking (`-0.02em` to `-0.04em`); use sentence case for UI labels and table
  headers; never put `< 13px` text above the fold.
- **Zero decorative chrome:** Start sections directly with `<h1>` or `<h2>` —
  drop eyebrow kickers (`ALL CAPS` mini-labels above every heading), drop
  non-interactive pill badges/tags above headings or inside cards, drop
  decorative `01 / 02 / 03` numbering unless truly sequential, and drop fake
  `"LIVE"` dots or `"SCROLL"` cues.
- **Refined surfaces over heavy boxes:** Avoid card-in-card nesting and harsh
  solid `1px` borders everywhere. Separate surfaces with tonal shifts, generous
  whitespace, subtle semi-transparent hairlines (e.g., `rgba` / `white/10` /
  `black/8`), and soft multi-layered shadows (tight occlusion + diffuse ambient).
- **One primary CTA per section:** Avoid button walls. Use segmented controls,
  tabs, or direct manipulation for modes/options rather than rows of bordered
  buttons.
- **Tactile micro-polish:** Fast, explicit transitions (`150ms–220ms`,
  `cubic-bezier(0.22, 1, 0.36, 1)` — never `transition: all` and never `ease-in`
  on entrances), subtle press feedback (`active:scale-[0.98]`), popovers scaling
  from `0.96` at their trigger origin, clean `:focus-visible` rings,
  `tabular-nums` on prices/counts, and full `@media (prefers-reduced-motion:
  reduce)` support.

---

## Step 4: Write Direct, Human SaaS Copy

Read [`references/anti-slop-copy.md`](./references/anti-slop-copy.md) before
finalizing any headline, subhead, feature block, CTA, or onboarding microcopy.

- **Sound like a capable maker explaining their tool to a peer, not a press
  release.**
- **Cut AI vocabulary and cadence ruthlessly:**
  - Zero filler verbs/adjectives (*supercharge, streamline, elevate, empower,
    unlock, revolutionize, seamless, effortless, next-gen, game-changer,
    reimagined, delve, tapestry*).
  - Break the *"It's not just X — it's Y"* reversal habit, forced three-item
    lists in every paragraph, and em-dash crutches in marketing copy.
  - Mix short punchy sentences with concrete, specific explanations.
- **Show specifics, not vibes:** Replace *"Generate stunning PDFs effortlessly"*
  with *"Turn HTML or Markdown into print-ready PDFs with exact margins and
  headers in one API call."*
- **Action-matched CTAs:** Name the actual next step (*"Try the editor"*,
  *"Generate a sample PDF"*, *"Start 14-day free trial"*) instead of vague
  *"Get started"* / *"Learn more"* everywhere.
- **Score your copy** against the 5-dimension rubric in
  [`references/anti-slop-copy.md`](./references/anti-slop-copy.md) (Directness,
  Specificity, Rhythm, Credibility, Action Clarity) and revise anything scoring
  below `40/50`.

---

## Step 5: Verify Visually & Mechanically Before Finishing

Never declare a design or polish task done from code alone.

1. **Run the mechanical slop check** on changed/target frontend paths:
   ```bash
   node <skill-dir>/scripts/slop-check.mjs <path-to-frontend-src>
   ```
   Triage every hit: fix real slop tells, ignore intentional exceptions only
   with a clear reason.
2. **Inspect the real rendered page** (start the local dev server and capture or
   inspect via browser tools):
   - **Desktop (`1440x900`)**: above-the-fold opening screen AND every scrolled
     section down to the footer.
   - **Mobile (`390x844`)**: verify zero horizontal overflow, clean wrapping on
     display headlines, tap-friendly controls (`>= 44px` hit targets), and a
     usable tryout/CTA flow.
   - **Interactive states**: hover, keyboard focus, active press, toggle/tab
     switches, form validation, and tryout-to-signup handoff.
3. **Final Gut Check ("The Founder Test"):**
   - Look at the rendered screenshots with fresh eyes: *If a developer or buyer
     landed here from Hacker News or a Google search, would they spot an AI
     template in 2 seconds, or would they immediately understand the tool and
     click to try it?*
   - Fix any remaining rough edges in one focused polish pass.

---

## Influences & Attribution

This skill synthesizes and builds on open design-engineering, anti-slop, and
SaaS conversion work from the community — recombined with onboarding-first SaaS
patterns:
- **Anthropic `frontend-design`** (`anthropics/skills`) — upfront aesthetic
  commitment and anti-template critique before coding.
- **Google Gemini `gemini-frontend-design`** — 3-size body typography
  discipline, zero eyebrow/badge clutter, opening-format fit, and full-page
  visual verification.
- **Paul Bakaus `impeccable`** (`pbakaus/impeccable`, `impeccable.style`) —
  structured critique/polish vocabulary, OKLCH tinted neutrals, `DESIGN.md`
  project memory, and mechanical anti-pattern detection.
- **Emil Kowalski `emil-design-eng`** (`emilkowalski/skills`) — tactile
  micro-interactions, animation decision framework, layered shadows, subtle
  hairline borders, and `Before / After / Why` polish reviews.
- **Leonxlnx `taste-skill`** (`Leonxlnx/taste-skill`) — explicit density,
  variance, and motion dials to calibrate aesthetic restraint.
- **Dammy Jay `interface-design`** (`Dammyjay93/interface-design`) & **ibelick
  `ui-skills`** (`ibelick/ui-skills`) — persistent system tokens and strict
  compositor-only baseline UI guardrails.
- **Hardik Pandya `stop-slop`** (`hardikpandya/stop-slop`) & **Siqi Chen
  `humanizer`** (`blader/humanizer`) — mechanical detection of AI writing
  cadences and quantitative anti-slop prose scoring.
- **Corey Haines `marketingskills`** (`coreyhaines31/marketingskills`) — SaaS
  page CRO, signup flow friction reduction, and activation-focused onboarding.
