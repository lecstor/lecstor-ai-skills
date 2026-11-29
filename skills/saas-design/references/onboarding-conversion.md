# Onboarding-First SaaS Architecture (Try -> Sign Up -> Pay)

A SaaS landing page is not a brochure; it is **Step 0 of product onboarding**.
Every design and layout choice should reduce time-to-value so visitors
experience the product, trust it, create an account, and naturally hit a reason
to pay.

---

## 1. The Conversion Funnel as One Continuous Surface

Most AI-generated SaaS sites break the funnel into two disconnected worlds: a
flashy marketing homepage followed by a clunky, unrelated login wall and an
empty dashboard. Design them as **one continuous visual and functional flow**:

```text
Land on page (0–5s: understand what it does)
  -> Touch the real product (5–45s: interactive tryout / live preview, zero signup)
    -> Reach first "Aha!" output (user sees real result with their data or 1-click sample)
      -> Soft value-capture gate (save, export clean, share, sync, or run more)
        -> Frictionless signup (carries over tryout state!)
          -> Populated first-run workspace -> Natural upgrade trigger -> Paid plan
```

---

## 2. Put the Product Front & Center (Try-Before-Signup Patterns)

Choose the lightest-friction proof pattern that fits the product:

### Pattern A: Live Interactive Workbench in or Right Below the Hero
*Best for generators, converters, editors, formatters, calculators, and developer utilities (e.g., PDF generators, template tools, calculators).*
- Pre-load a **realistic, high-craft sample** on load (never an empty textarea
  telling the user to figure out what to type).
- Give 2–3 **one-click preset pills/tabs** (e.g., *Invoice*, *Receipt*, *Report*)
  using a clean segmented control so visitors can see range in one click.
- Show **live input -> live real output** side by side (or toggleable on mobile).
- Let the user run the core action **immediately without signing up**.

### Pattern B: Interactive Guided Sandbox / Clickable Product Stage
*Best for multi-screen apps, operational tools, or dashboards (e.g., venue/bar ops, team trackers, workflow apps).*
- Embed a real, stripped-down interactive preview seeded with believable domain
  data where clicking 2–3 real controls (filtering, logging an item, toggling a
  view, checking a live margin/status) demonstrates the core loop in 30 seconds.
- Keep it focused on **one** core "Aha!" loop — do not expose every settings
  menu.
- On narrow mobile viewports (`< 640px`), either adapt into a crisp touch-friendly
  mini-flow or fall back gracefully to annotated real-product frames (never a
  squished 1200px iframe!).

### Pattern C: Annotated Real-Product Walkthrough + Instant Demo Account
*Best when backend auth/data makes an embedded widget impractical.*
- Show crisp, high-DPI, real UI frames (light/dark matched to the site, clean
  concentric border radius, layered shadow) with 1–2 concise callouts per frame.
- Offer a zero-friction **"Explore live demo"** button (signed into a pre-seeded
  read/sandbox session) alongside **"Start free account"**.

---

## 3. Page Architecture: Only Sections That Earn Their Keep

Do not default to the 7-band AI template. Pick only the sections that move a
skeptical visitor closer to trying or paying:

1. **Compact Single-Row Navigation:**
   - Brand wordmark (clear visual anchor), 2–4 real links (*Demo/Try*, *How it
     works*, *Pricing*, *Docs* if relevant), subtle *Log in* link, and 1 primary
     CTA (*Try free* / *Start free*).
2. **Commanding Hero + Product Stage:**
   - Clear benefit/capability `<h1>` + `<= 25` words subhead + 1 primary CTA
     (plus at most 1 quiet secondary action if genuinely needed, e.g., *"See
     pricing"* or *"Read API docs"*).
   - Real interactive workbench or crisp live product interface visible above
     the fold (or peeking cleanly into the opening viewport so the visitor
     immediately sees the real tool).
   - Zero bottom KPI stat strips, zero fake user-count badges.
3. **Concrete "How It Works" / Core Capabilities (2–4 focused moments):**
   - Instead of a 6-card icon grid, use 2–4 **asymmetric proof blocks** or a
     clean interactive switcher where each point pairs a concrete visual of the
     product doing that exact job with 2–3 lines of plain copy.
4. **Honest Proof & Trust Signals:**
   - **Rule: Never fabricate testimonials, logos, or metrics.**
   - What to use when real customer logos/quotes don't exist yet:
     - **Output proof:** Real downloadable/inspectable sample artifacts created
       by the product.
     - **Technical/operational transparency:** Exact formats supported, privacy/
       data handling (e.g., *"Files are deleted after 1 hour"* — only if true),
       uptime/stack honesty, founder contact/support commitment.
     - **Real testimonials (when available):** Full name, role, specific outcome
       (not *"Great product, 10/10!"*).
5. **Clear, Friction-Free Pricing (or Teaser to `/pricing`):**
   - 2 or 3 tiers max (e.g., *Free / Hobby*, *Pro*, *Team*).
   - Subtle highlight on the recommended plan — never loud neon borders.
   - Monthly/annual toggle if annual discount exists, with `tabular-nums` prices.
   - Show the **3–5 limits that actually matter** in plain language and state
     what triggers an upgrade.
   - Short FAQ (4–6 real buyer objections: cancellation, free limits, refunds,
     data privacy, commercial use).
6. **Quiet, Confident Closing CTA & Clean Footer:**
   - Restate the core action once cleanly with the same primary CTA verb used in
     the hero. Avoid repeating the entire hero inside a giant neon gradient box.

---

## 4. Designing the Tryout -> Signup -> First-Run Handoff

This is where most SaaS apps silently lose 50%+ of interested visitors:

- **Trigger signup at value capture, not arrival:**
  - Good soft-gate moments: *"Save this template"*, *"Export without watermark"*,
    *"Get your API key"*, *"Share live link"*, *"Sync across devices"*.
  - Explain *why* an account is needed in one plain sentence (*"Create a free
    account to keep your templates and grab an API key."*).
- **Never discard tryout work:**
  - Persist the visitor's in-progress state (e.g., `localStorage` or signed
    draft token) across signup/OAuth redirect so the first screen inside the app
    opens directly on the document/item they just worked on.
- **Minimal signup form:**
  - Ask only for what is needed right now (email + magic link / Google or
    GitHub OAuth / single-field password). Do not ask for company size, phone
    number, and job title before the user has succeeded once.
- **Zero-dead-end first-run state:**
  - If the user skips the tryout and signs up directly, greet them with a
    **populated starter example** or a 1-click template picker — never an empty
    white table with *"No data found"*.
- **Honest upgrade moments (Free -> Paid):**
  - When a user hits a free limit, show clearly what they accomplished, what
    Pro unlocks, and a clean 1-click upgrade path — never a broken error toast
    or surprise lock-in that hides work they already created.
