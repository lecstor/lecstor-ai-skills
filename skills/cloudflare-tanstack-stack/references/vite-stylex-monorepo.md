# Vite, StyleX & Monorepo Build — Gotchas

## 1. StyleX + Vite: missing CSS entry ships completely unstyled production pages

**Trap:** `@stylexjs/unplugin` aggregates compiled StyleX rules into an
*existing* CSS asset in Vite's module graph. If the app imports no `.css` file
at all, no asset exists — the plugin falls back to emitting an unlinked
`stylex.css`. `pnpm build` exits `0` and `vite dev` looks fine (via
`/virtual:stylex.css`), while **every production page ships completely
unstyled**.

**Pattern / fix:**
- Import a real CSS file once in `src/routes/__root.tsx` (e.g.,
  `import "../styles/app.css"`) to guarantee the CSS asset exists.
- Link `/virtual:stylex.css` in `__root.tsx`'s `head().links` **only** when
  `import.meta.env.DEV` is true.
- **Pin with a post-build check (`scripts/check-stylex.ts`) run after `vite
  build`:** read `dist/` to verify (1) the SSR manifest links a stylesheet, (2)
  that stylesheet defines your token CSS vars (both light and
  `prefers-color-scheme: dark` arms), (3) a compiled StyleX rule references the
  var, and (4) the server bundle renders that exact compiled class name.

---

## 2. StyleX production CSS is unminified unless `lightningcssOptions` is set

**Trap:** `@stylexjs/unplugin` appends its collected StyleX rules to the CSS
asset *after* Vite's esbuild CSS minifier has already run. Without explicit
minification options, every StyleX rule in the shipped production stylesheet
retains its source indentation and blank lines (~20–25% wasted raw bytes).

**Pattern / fix:**
Pass `lightningcssOptions` in `vite.config.ts`:

```ts
stylexPlugin.vite({
  dev: command === "serve",
  lightningcssOptions: command === "serve" ? undefined : { minify: true },
  unstable_moduleResolution: { type: "commonJS", rootDir: process.cwd() },
})
```

**Audit check & guard:**
- Check `vite.config.ts` for `lightningcssOptions: { minify: true }` on builds,
  and assert the built CSS asset is minified in CI (`check:client-css`).

---

## 3. Vitest + StyleX: Babel plugin required & `unstable_moduleResolution` must match

**Trap A — Uncompiled `stylex.create` throws at import:** In a standalone
`vitest.config.ts` (which deliberately does not load `vite.config.ts`'s
Cloudflare/Start plugins), importing any route or component using StyleX throws
`Styles must be compiled by '@stylexjs/babel-plugin'`.

**Trap B — Mismatched `unstable_moduleResolution` breaks `defineVars()` names:**
If `vitest.config.ts` omits `unstable_moduleResolution` or uses a different
`rootDir` than `vite.config.ts`, `defineVars()` generates different variable
hashes in tests vs production builds.

**Trap C — `unplugin` peer-dependency warning:** `@stylexjs/unplugin@0.17.x`
declares peer `unplugin@^2.3.11` while modern lockfiles resolve `unplugin@3.x`.
It works cleanly — do **not** "fix" the warning by installing a duplicate
`unplugin@2` copy.

**Pattern / fix:**
In `vitest.config.ts`, run `@vitejs/plugin-react` with `@stylexjs/babel-plugin`:

```ts
react({
  babel: {
    plugins: [
      [
        "@stylexjs/babel-plugin",
        {
          dev: false,
          runtimeInjection: false,
          genConditionalClasses: true,
          unstable_moduleResolution: { type: "commonJS", rootDir: process.cwd() },
        },
      ],
    ],
  },
})
```

---

## 4. StyleX global browser surfaces (`::selection`, `caret-color`, dark mode)

**Trap:** StyleX rules are class-scoped and cannot target global pseudo-elements
like `::selection`, and browser-painted chrome (scrollbars, form controls,
inherited text color on unstyled routes) ignores token vars unless set on
`<html>`.

**Pattern / fix:**
- Put `colorScheme: "light dark"`, `backgroundColor`, `color`, and `caretColor`
  on `<html>` via a root StyleX rule in `__root.tsx`.
- For `::selection`, declare literal custom properties (keys starting with `--`,
  e.g. `--app-selection-bg` / `--app-selection-fg`, which StyleX emits verbatim)
  on the `<html>` rule pointing to your tokens, and reference them in `app.css`'s
  `::selection` rule.
- For runtime per-node theme overrides (e.g., user-chosen tones/variants), pass
  `--app-*` custom properties inline via `style` and read them inside compiled
  StyleX rules with `var(--app-override, fallback)` — SSR-safe with zero class
  perturbation.

---

## 5. Vite SSR transforms `React.lazy()` client-only libraries (`applyToEnvironment`)

**Trap:** Even when a heavy or DOM-touching client library (`@xyflow/react`,
`elkjs`, chart/canvas libs) is behind `React.lazy()` and only mounted after
hydration, Vite's SSR build still transforms every dynamic `import()` it sees —
pulling CSS side-effect imports, DOM globals, or megabytes of layout code into
the Cloudflare Worker bundle. Worse, a per-environment `resolve.alias` is
**dropped** by the resolved SSR config.

**Pattern / fix:**
Write a small Vite plugin scoped strictly to the SSR environment:

```ts
export function clientOnlySsrStub(): Plugin {
  return {
    name: "app:client-only-ssr-stub",
    enforce: "pre",
    applyToEnvironment: (env) => env.name === "ssr",
    resolveId(id) {
      return isClientOnlyPkg(id) ? STUB_PATH : null;
    },
  };
}
```

Include package subpath CSS imports (e.g. `@xyflow/react/dist/style.css`) in
the matcher so the SSR build emits no unused CSS.

---

## 6. Vite SSR `optimizeDeps`, React dedupe, and `devPort()` empty-string bug

- **Pre-optimize SSR dependencies (`environments.ssr.optimizeDeps.include`):**
  With `@cloudflare/vite-plugin`, the Worker runs as Vite's `"ssr"` environment.
  List CJS/heavy server dependencies (`better-auth`, `better-auth/adapters/drizzle`,
  `drizzle-orm`, `drizzle-orm/sqlite-core`, `drizzle-orm/d1`, etc.) in
  `environments.ssr.optimizeDeps.include` so the first dev request does not
  trigger an on-demand program reload that breaks in-flight Miniflare requests.
- **Dedupe React (`resolve.dedupe: ["react", "react-dom"]`):** Pre-bundled
  packages (e.g., `@tanstack/ai-react`) can otherwise load a second React copy,
  breaking `useId` and hook internals.
- **Validate `E2E_PORT` rather than coercing:**
  `Number(process.env.E2E_PORT ?? 8787)` turns an empty string (`E2E_PORT=`)
  into `0`, which Vite treats as falsy and silently replaces with `5173` — even
  when `strictPort: true` is set. Check `raw === undefined || raw.trim() === ''`
  and validate an integer in `1..65535`.

---

## 7. Client-bundle leak guard & per-surface size budgets

**Trap:** `tsc` and `vitest` never run the Vite/Rollup client bundler. A single
accidental import of a server module (e.g., `better-auth` pulling Zod 4 `.meta()`
into a Zod 3 client build) or an untree-shakeable barrel silently breaks browser
hydration or adds hundreds of kilobytes to public landing pages while
`typecheck`, `lint`, `test`, and `vite build` all exit `0`.

**Pattern / fix:**
- Wire a post-plugin `clientBundleGuard()` into `vite.config.ts` that inspects
  the **resolved Rollup module IDs** in the finished client bundle (source greps
  false-positive on imports TanStack Start strips from `createServerFn`, and
  minified text greps miss mangled names).
- Enforce three layers:
  1. **Global server-only denylist** (`better-auth`, `src/lib/auth.ts`,
     `src/lib/auth-session.ts`, etc.).
  2. **Per-surface denylist** over each public route's static chunk closure (not
     just the shared entry chunk — Rollup can move leaks into an eagerly-loaded
     route chunk). Fail loudly if a watched route matches no chunk.
  3. **Per-surface raw byte budgets** so new un-denylisted bloat (e.g., admin
     controls registered in a shared form kit) trips the build immediately.
- Run `pnpm build` in PR CI **and** before migrations in deploy workflows —
  never rely on `typecheck` + `test` alone.

---

## 8. Monorepo packaging, Turborepo `transit`, worktrees, and Vitest paths

- **Workspace packages exporting source need `"sideEffects": false`:** When
  `packages/@app/*` exports `./src/index.ts` directly for Vite/Vitest without a
  build step, Rollup cannot tree-shake wide barrels unless `"sideEffects": false`
  is declared (one missing flag dragged 257 kB raw / 72 kB gz of DB/sandbox
  code onto a landing page). *Caveat:* if a UI package later publishes a `dist/`
  with StyleX `runtimeInjection: true`, remove or narrow `"sideEffects"` at
  publish time so consumers don't drop `_inject()` calls.
- **Turborepo `transit` task for source-exporting packages:** When `test` /
  `typecheck` / `e2e` do not depend on `^build`, add a no-op `"transit": {
  "dependsOn": ["^transit"] }` task and make those tasks depend on `["transit"]`.
  Without it, changing a workspace package's source replays dependents' stale
  green Turbo cache logs.
- **Fresh git worktree + `pnpm add --filter <pkg>`:** Adding a dependency with
  `--filter` in a fresh worktree links *only* that package, leaving sibling
  workspace packages with empty `node_modules` and `any` types across unrelated
  files. Always run plain `pnpm install` (and always run `pnpm install` after
  any lockfile change before trusting a local build).
- **Root Vitest coverage config naming:** Name a workspace-wide coverage config
  `vitest.coverage.config.ts` (never `vitest.config.ts`) so config-less packages
  under Turbo don't walk up and execute the whole monorepo suite N times.
- **Anchor test file reads on `import.meta.dirname` / `import.meta.url`**, never
  `process.cwd()` — otherwise tests pass under per-package Turbo runs and fail
  under root-level coverage or IDE runs.
