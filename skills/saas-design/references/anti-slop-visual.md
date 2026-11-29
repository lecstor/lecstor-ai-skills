# Anti-Slop Visual & Interaction Craft

Most AI design checklists stop at banning purple gradients and Inter. That removes
the *obvious* tells, yet the resulting page can still feel unmistakably AI-made.
Use this reference to catch both **first-order** and **second-order** visual
tells and replace them with deliberate human craft.

---

## 1. First-Order vs. Second-Order Visual AI Tells

### First-Order Tells (Instant Red Flags)
Eliminate these immediately unless an existing brand explicitly requires them:
- **Cliché "AI startup" palette:** `#6366f1` / `#8b5cf6` violet-to-indigo glows
  floating over dark `#09090b` slate with radial spotlight blobs behind every card.
- **Unexamined default fonts:** Plain `Inter`, `Roboto`, or `Poppins` applied at
  default letter-spacing with zero display contrast.
- **Symmetric 3-column icon-box grids:** Three identical cards, each with a
  rounded-square tinted icon tile on top, a 3-word bold heading, and a 2-line
  paragraph.
- **Side-tab accent borders:** Colored `border-l-4` stripes slapped onto every
  callout, card, or quote.
- **Generic decorative illustrations or fake floating 3D blobs** where the actual
  product interface belongs.

### Second-Order Tells (Why "Good" AI Sites Still Feel Like AI)
Even clean, modern AI designs trigger the uncanny valley because of these subtle
patterns:
1. **Metronomic section rhythm:** Every band has identical `py-24`, identical
   centered heading + centered 2-line subhead, identical card radius, and zero
   density contrast. Human designers alternate tight, focused moments with wide
   breathing room.
2. **Decorative micro-chrome everywhere:**
   - An `ALL CAPS` eyebrow/kicker perched above every `<h2>` (`FEATURES`, `HOW IT WORKS`, `TRUSTED BY`).
   - Non-interactive rounded pill badges (`New`, `Fast`, `AI-Powered`, `v2.4`) stuck
     above headings or inside cards.
   - Decorative `01` / `02` / `03` or `[ 01 / 04 ]` prefixes on non-sequential
     feature blocks.
   - Fake green pulsing `"LIVE"` dots or `"SCROLL TO EXPLORE"` prompts.
   - A 3–4 column KPI/spec strip bolted to the bottom of the hero (`99.9% Uptime | 10ms Latency | SOC2 | 24/7`).
3. **Card-in-card cages & heavy borders:** Wrapping bordered cards inside
   bordered sections inside bordered containers using harsh opaque borders
   (`border-gray-200`, `border-zinc-700`).
4. **The "safe beige / terracotta" overcorrection:** When told not to use dark
   neon, models reflexively snap to warm cream `#faf7f2` + rust terracotta + a
   generic serif. Derive the palette from the *product's real domain* instead.
5. **Orphaned headlines & sloppy optical alignment:** Giant headings that wrap a
   single word onto a third line, icons visually off-center inside circular
   buttons, or mismatched corner radii between outer and inner containers.
6. **LLM-drawn schematic SVGs next to real visuals:** Basic geometric `<svg>`
   illustrations (blob shapes, crude anatomy diagrams, or boxes with colliding
   text labels) placed beside real product screenshots or photography instantly
   signal AI authorship. Prefer real annotated product frames/photos, and when
   a technical schematic is genuinely needed, verify label spacing and match the
   page's palette/stroke craft cleanly.
7. **Responsive `aspect-ratio` broken by HTML `height`:** Setting HTML
   `width`/`height` attributes for CLS prevention without `img { height: auto; }`
   causes `aspect-ratio` to be ignored and stretches responsive photos vertically.

---

## 2. Color & Surface System

### Tinted Neutrals Over Flat Grays (OKLCH Mindset)
Pure black (`#000000`), pure white cards on pure `#f9fafb`, and untinted grays
look sterile. Tint your neutral scale subtly toward your brand hue (very low
chroma, e.g., `0.005–0.015` in OKLCH):
- **Light canvas:** Crisp warm paper (`oklch(0.99 0.004 85)`), cool stone
  (`oklch(0.985 0.004 240)`), or clean studio white (`#ffffff`) paired with a
  distinct secondary surface (`oklch(0.96 0.006 <hue>)`) rather than random gray
  boxes.
- **Dark canvas (only when earned by the product):** Deep ink, charcoal, or
  slate with subtle hue (`oklch(0.14 0.01 <hue>)`) — never neon bloom on `#000`.
- **Ink contrast:** Primary text `>= 10:1`, secondary/body text `>= 7:1`, muted
  captions `>= 4.5:1` (WCAG AA minimum — never put muted gray text directly on a
  colored or gradient background).
- **One deliberate accent:** Commit to one primary action color for CTAs, focus
  rings, and active states. Reserve green/amber/red strictly for real semantic
  states (success, warning, destructive).

### Subtle Borders, Concentric Radii & Layered Shadows
- **Replace harsh solid borders with translucent hairlines:**
  - On light surfaces: `rgba(15, 23, 42, 0.08)` (or `border-black/[0.08]`) for
    resting edges, `0.14` on hover.
  - On dark surfaces: `rgba(255, 255, 255, 0.08)` (or `ring-1 ring-white/10`)
    plus an optional subtle top-edge inner highlight `inset 0 1px 0 rgba(255,255,255,0.06)`.
- **Concentric corner radii:** When a panel holds an inner box or button, match
  curvature mathematically: `innerRadius = max(0, outerRadius - padding)`.
  Mismatched radii (`rounded-2xl` outer + `rounded-2xl` inner with `p-3`) look
  subtly amateurish.
- **Layered, diffuse shadows instead of flat `shadow-md`:**
  Combine a crisp contact shadow (tight, low blur) with a soft ambient shadow:
  ```css
  /* Example elevated product frame on light canvas */
  box-shadow:
    0 0 0 1px rgba(15, 23, 42, 0.06),
    0 2px 4px -1px rgba(15, 23, 42, 0.04),
    0 12px 32px -8px rgba(15, 23, 42, 0.08);
  ```

---

## 3. Typography & Optical Discipline

- **Font budget:** Maximum **2 font families** (1 strong multi-weight sans, or 1
  purposeful display face + 1 clean body sans). Add a monospace family *only*
  for actual code blocks, API payloads, CLI commands, or technical tokens.
- **Intentional pairings by product personality (examples, not rigid rules):**
  - *Technical / precision SaaS (PDF engines, APIs, dev tools):* `Geist` /
    `Plus Jakarta Sans` / `Satoshi` / `IBM Plex Sans` + `JetBrains Mono` (code only).
  - *Editorial / human craft SaaS (writing, hospitality, creative tools):*
    `Instrument Serif` or `Newsreader` or `Fraunces` (display only) + `Instrument Sans`
    or `DM Sans` or `Public Sans`.
  - *Crisp modern utility:* Single versatile neo-grotesk (`Sohne`-like, `Manrope`,
    `Switzer`, `Inter Display` + tight tracking) carried by weight and scale.
- **Scale discipline:** Lock **3–4 body scale steps** below the hero (`heading`,
  `body`, `small`, and optionally `micro` for dense app tables). Differentiate
  subheadings and labels via **weight and ink tone**, not by inventing random
  `19px`, `21px`, `23px` sizes.
- **Optical typography polish:**
  - `text-wrap: balance` on `<h1>`, `<h2>`, `<h3>` to prevent ugly single-word
    trailing lines.
  - `text-wrap: pretty` on body paragraphs.
  - Tight tracking on display type (`-0.025em` to `-0.04em`), tight display
    leading (`1.02`–`1.15`).
  - Body prose measure `<= 65ch` (`max-w-prose` or ~580–640px) with comfortable
    leading (`1.55`–`1.65`).
  - `font-variant-numeric: tabular-nums` on every price, timer, counter, and
    table column so numbers align and never jitter on update.
  - Sentence case for UI labels, nav links, buttons, and table headers.
  - Zero `< 13px` (`0.8125rem`) text anywhere above the fold.

---

## 4. Layout Rhythm & Composition

- **Match the opening screen to the product:**
  - Don't trap the `<h1>` inside a cramped 50/50 split beside a floating stock
    box if a **centered command headline + wide interactive product stage** or an
    **immediate live workspace** shows value faster.
  - Keep desktop navigation on a single clean row (`height: 56–68px`), with the
    brand wordmark visually stronger than nav links and at most 3–5 top-level
    destinations + 1 primary CTA.
- **Vary structure below the fold:**
  - Alternate full-width interactive stages, asymmetric 40/60 visual breakdowns,
    clean borderless hairline lists/tables, and focused reading blocks.
  - Use **whitespace and subtle surface shifts** to group related ideas instead
    of boxing every paragraph in a card.
- **No decorative badges or eyebrows:** Let the heading carry the section. If a
  metadata note truly helps the user (e.g., *"Runs locally in your browser"* or
  *"PDF/A-2b compliant"*), state it plainly in clean body/muted typography.

---

## 5. Tactile Motion & Component Polish

Borrowed from design-engineering craft (Emil Kowalski's animation framework &
compositor-only guardrails):

- **The Animation Decision Rule:** Before animating anything, ask: *How often
  will a user see this, and what spatial or feedback job does it perform?*
  - High-frequency UI interactions (dropdowns, tabs, toggles): fast or instant
    (`120ms–180ms`), never theatrical.
  - One-time landing emphasis: subtle and restrained; never apply identical
    `fade-in-up` scroll reveals to every single block on the page.
- **Physics & timing:**
  - Default UI easing: `cubic-bezier(0.22, 1, 0.36, 1)` (crisp `ease-out`).
  - **Never use `ease-in` for entrances** (it feels sluggish and hesitant).
  - Duration cap: `150ms–240ms` for interactive state changes; `<= 300ms` for
    overlays/drawers.
  - Animate compositor-only properties (`transform`, `opacity`, `clip-path`).
    **Never use `transition: all` / `transition-all`.**
- **Tactile micro-details that separate pro interfaces from templates:**
  - Buttons get subtle press feedback (`active:scale-[0.98]`) and instant hover
    surface response.
  - Popovers, menus, and tooltips scale from `0.96 -> 1` with `transform-origin`
    anchored to their trigger — never scaling from `0` at screen center.
  - Minimum `44x44px` effective touch targets on mobile (use padding or pseudo-element
    hit area expansion if the visual icon is smaller).
  - Clean keyboard focus rings (`:focus-visible` with `2px` offset in brand
    accent; never remove focus outlines without replacing them).
  - Always honor `@media (prefers-reduced-motion: reduce)` by collapsing
    movement to instant or opacity-only transitions.
  - Design **all real component states** on interactive tryouts and forms:
    default, hover, focus-visible, active, loading/pending, empty, success, and
    helpful error.
