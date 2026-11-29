# Visual, Code & Copy Polish Audit Protocol

Use this protocol in **Audit / Polish Mode** when improving an existing SaaS
site that is *"already decent, not bad, just needs polish / still feels a bit
AI."*

The goal of a polish pass is **surgical craft elevation** — keep what already
works in the product's identity, strip away subtle AI tells, tighten visual
hierarchy and tactile polish, and sharpen onboarding conversion.

---

## Step 1: Gather Live Visual & Mechanical Evidence

Never audit a site purely from reading source files. Run three checks first:

1. **Run the mechanical slop scanner:**
   ```bash
   node <skill-dir>/scripts/slop-check.mjs <frontend-src-dir>
   ```
   Collect hits across CSS/visual, motion, copy, and placeholder/fake proof.
2. **Render & inspect the live site** (local dev server or target URL via
   browser tools):
   - Capture **Desktop (`1440x900`)** at `y = 0` AND scrolled through every
     section down to the footer.
   - Capture **Mobile (`390x844`)** at `y = 0` and key below-the-fold sections.
   - Check console errors, broken fonts (verify actual loaded `font-family`),
     and horizontal overflow (`document.documentElement.scrollWidth > window.innerWidth`).
3. **Walk the onboarding flow like a skeptical first-time visitor:**
   - Start at the landing page. Time how many seconds and clicks it takes to
     understand what the product does, try it, and reach signup.

---

## Step 2: Score Across 6 Polish Lenses

Evaluate the site concretely across these six dimensions:

1. **First-5-Seconds & Onboarding Clarity:**
   - Is the real product visible or tryable right away?
   - Does the headline explain the real job in plain language?
   - Is there one unmistakable primary CTA whose verb matches what happens next?
2. **First- & Second-Order AI Visual Tells:**
   - Eyebrow kickers above every heading? Non-interactive pill badges? `01/02/03`
     prefixes? Bottom hero KPI strips? Card-in-card nesting? Metronomic section
     padding? Harsh solid borders? Generic purple glow or reflexive beige?
3. **Typography & Optical Polish:**
   - Are font families intentional and actually loading (`<= 2` families)?
   - Are body sizes disciplined (`3–4` steps) with `tabular-nums` on numbers,
     `text-wrap: balance` on headings, readable line lengths (`<= 65ch`), and
     zero awkward single-word orphans?
   - Does contrast pass WCAG AA (`4.5:1`) on every surface and muted label?
4. **Surface Depth, Spacing & Alignment:**
   - Are borders translucent/subtle rather than harsh solid lines?
   - Are nested corner radii concentric?
   - Are shadows layered and soft rather than muddy default drop shadows?
   - Are responsive images keeping their intended `aspect-ratio` (`height: auto`
     set when HTML `width`/`height` attributes are present), and are any inline
     SVG labels collision-free?
   - Are icons, buttons, nav items, segmented controls, and grid tracks optically
     aligned?
5. **Tactile Motion & Interactive States:**
   - Any `transition-all` or slow/janky `ease-in` entrances?
   - Do buttons have crisp hover, active (`scale-[0.98]`), and `:focus-visible`
     states?
   - Are loading, empty, error, and `prefers-reduced-motion` states handled?
6. **Copy Authenticity (Score out of 50):**
   - Score using the 5-dimension rubric in `references/anti-slop-copy.md`.
   - Flag every banned buzzword, binary reversal (*"Not just X, it's Y"*),
     forced triad, em-dash habit, and fabricated metric or testimonial.

---

## Step 3: Present a Crisp, Actionable Critique

Group findings by severity so the user can decide what to fix immediately:

- **`P0` — Trust / Conversion / Broken UX:** Broken mobile overflow, unreadable
  contrast, fake testimonials/metrics, dead/confusing CTA, signup wall blocking
  any sense of the product.
- **`P1` — Strong AI Tells & Onboarding Friction:** Generic hero/card-grid
  template, AI buzzword/cadence copy, missing interactive tryout or weak product
  proof, decorative eyebrows/badge clutter.
- **`P2` — Craft & Tactile Polish:** Harsh borders, flat shadows, mismatched
  nested radii, orphan headings, `transition-all` / sluggish easing, missing
  `tabular-nums` or `:focus-visible` polish.
- **`P3` — Subtle Refinement:** Fine optical alignment, section rhythm pacing,
  microcopy tightening.

For concrete code/copy changes, present a **Before / After / Why** table
(inspired by Emil Kowalski's design-engineering review format):

| Sev | Location | Before | After | Why |
| --- | --- | --- | --- | --- |
| `P1` | `Hero.tsx:18` | *"Supercharge your PDF workflow effortlessly"* + eyebrow pill `AI-POWERED` | Remove pill; H1: *"Turn HTML into print-ready PDFs in one click"* | Drops AI cliché and eyebrow clutter; tells the buyer the exact capability immediately. |
| `P2` | `PricingCard.tsx:42` | `border border-gray-300 shadow-md transition-all` | `ring-1 ring-black/8 shadow-[...] transition-[transform,box-shadow] duration-150` | Replaces harsh solid line and `transition-all` with subtle hairline and crisp tactile response. |

---

## Step 4: Execute Polish in Focused Passes & Re-Verify

When applying fixes:
1. **Fix `P0` and `P1` first** (structure, onboarding flow, copy voice,
   removing AI chrome).
2. **Apply `P2` visual & tactile craft pass** (tokens, typography wrapping,
   borders/shadows, transitions, interactive states).
3. **Re-run `slop-check.mjs`** and **re-capture desktop + mobile screenshots**
   to verify that the polish actually elevated the rendered page without
   introducing regressions or horizontal overflow.
