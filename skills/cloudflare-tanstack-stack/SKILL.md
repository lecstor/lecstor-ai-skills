---
name: cloudflare-tanstack-stack
description: >-
  Production gotchas, audit checklist, and regression guards for web apps built
  on Cloudflare Workers, TanStack Start/Router, Vite, StyleX, D1 + Drizzle,
  Durable Objects, and better-auth. Distilled from production incidents across
  multiple apps — covering traps that pass local dev and fail in production
  (30s HTTP/3 QUIC idle-timeout races, StyleX/Vite CSS aggregation & unminified
  output, Vitest StyleX Babel parity, Vite SSR lazy-import stubbing, exported
  route components breaking code-splitting, build-time Wrangler bindings &
  named-env non-inheritance, D1's 100-param cap & json_each, remote D1 table
  rebuilds & leading-PRAGMA Import API, Drizzle ADD COLUMN FK drift, client
  bundle server leaks, bfcache/pong DO WebSockets, and better-auth Origin/CSRF
  traps). Use when building, reviewing, auditing, or debugging apps on this
  stack, or when recording a new stack-wide gotcha.
license: MIT
metadata:
  author: lecstor
  version: "1.2.2"
---

# Cloudflare + TanStack Start Stack Gotchas

A living field guide of **production traps, defensive patterns, and regression
guards** for apps built on **TanStack Start/Router + Vite + StyleX + Cloudflare
Workers + D1 + Drizzle + Durable Objects + better-auth**.

Every item here was learned the hard way across multiple production apps: code
that looked clean and passed local tests (`vite dev`, Miniflare, local SQLite)
and broke only in production, CI builds, or real browsers.

## Bundled References

Load only the references relevant to the files or failure mode in front of you:

- [`references/tanstack-start-router.md`](./references/tanstack-start-router.md)
  — 30s HTTP/3 QUIC idle-timeout races, `GET`-only `serverFns.fetch` retry
  (`src/start.ts`), `visibilitychange` settle delays, `defaultErrorComponent`,
  unawaited `router.invalidate()`, `__root.tsx` loader resilience, exported
  route components breaking code-splitting, React 19 pre-hydration form/click
  testing, E2E against `vite preview`, unit-testing inline API route handlers,
  `POST`-only API & `/mcp` routes returning `200 text/html` or `406`
  (`defineApiHandlers` + `ANY`, stateless MCP `405` on SSE `GET`), and
  repeated query params (`ba_param`) / dotted virtual route paths.
- [`references/vite-stylex-monorepo.md`](./references/vite-stylex-monorepo.md)
  — StyleX Vite CSS aggregation (`app.css` entry), unminified production StyleX
  CSS (`lightningcssOptions`), Vitest `@stylexjs/babel-plugin` + matching
  `unstable_moduleResolution`, `::selection` / `caret-color` bridging,
  `clientBundleGuard` + per-surface budgets, SSR `lazy()` stubbing via
  `applyToEnvironment`, `environments.ssr.optimizeDeps.include`, React dedupe,
  `"sideEffects": false`, Turbo `transit`, worktree `pnpm install`, `devPort()`
  empty-string trap, and `vitest.coverage.config.ts` / `import.meta.dirname`.
- [`references/cloudflare-workers-wrangler.md`](./references/cloudflare-workers-wrangler.md)
  — `CLOUDFLARE_ENV` build-time binding bake-in, named-env non-inheritance,
  account-global rate-limit `namespace_id`s, Hibernatable DO WebSockets
  (bfcache `pageshow`, `online` gating, `"pong"` filtering, 128 KiB storage
  chunking + `await flush()`), build-time version stamps, Email Sending,
  Cloudflare Access blocking staging webhooks, RUM noise, Basin SQL quirks,
  self-zone `fetch()` error `1042`, and Workers Cache ignoring `Vary: Accept`.
- [`references/d1-drizzle.md`](./references/d1-drizzle.md)
  — D1's 100-bound-parameter cap, `json_each` single-param ID lists,
  `chunkRowsForD1` + capped local D1 test shim, remote D1 table rebuilds
  (`/query` vs Import API + leading-PRAGMA trick + populated-DB testing),
  Drizzle `ADD COLUMN` FK action drift, parallel-branch migration collisions,
  expand→migrate→contract, single conditional writes & `db.batch`,
  external-content FTS5, and `wrangler --json` stdout slicing.
- [`references/better-auth-security.md`](./references/better-auth-security.md)
  — Keeping `better-auth` strictly server-only (Zod 3/4 hydration crashes),
  `Referrer-Policy: same-origin` (`Origin: null` 403s), `trustedOrigins`,
  open-registration rate-limit posture, multi-tenant SQL scoping + 404/403
  folding, outbound webhook SSRF checks, `cf-connecting-ip` rate-limit header
  on Workers, and MCP OAuth 2.1 CIMD over DCR (`disabledPaths: ["/token"]`,
  Workers-safe metadata fetch, in-process JWKS + DPoP).

## Companion Official Skills

This skill focuses on **cross-layer production gotchas** where these tools
interact. For general framework APIs, setup, and product docs, defer to the
upstream official skills rather than duplicating them here:

| Layer | Official source | How an agent reaches it |
| --- | --- | --- |
| **TanStack Start & Router** | Bundled inside installed `@tanstack/*` packages (TanStack Intent) | Read directly from `node_modules/@tanstack/{react-start,start-client-core,start-server-core,router-core,router-plugin,virtual-file-routes}/skills/**/SKILL.md` (version-matched to the repo, already on disk). |
| **Cloudflare** (Workers, D1, DO, Wrangler, Email, Frameworks) | `cloudflare/skills` (GitHub) | Use already-installed `cloudflare`, `workers-best-practices`, `workers-development`, `durable-objects`, `wrangler`, `frameworks-on-cloudflare`, `cloudflare-email-service`, `web-perf` skills when present. |
| **Better Auth** | `better-auth/skills` (GitHub) | Use already-installed `better-auth-best-practices` skill when present. |
| **React Aria** (if paired with StyleX) | React Aria official documentation | Use an already-installed React Aria skill if present, or consult Adobe's official React Aria docs. |
| **StyleX & Drizzle ORM** | No official vendor skill pack yet | Rely on `references/vite-stylex-monorepo.md`, `references/d1-drizzle.md`, and upstream docs. |

*(The Agent Skills spec does not auto-install transitive skill dependencies.
Agents should use only skills already installed or bundled in `node_modules/`
and leave installing additional vendor skills to the human operator.)*

---

## Choose Your Mode

### 1. Audit Mode (checking an existing app for known stack traps)

Use when asked to audit a repo against this stack's gotchas or after fixing a
class of bug in one app and sweeping sibling apps:

1. Identify which parts of the stack the repo uses (`wrangler.jsonc`/`.toml`,
   `vite.config.ts`, `vitest.config.ts`, `src/router.tsx`, `src/start.ts`,
   D1/Drizzle repositories & migrations, Durable Objects, `better-auth`,
   StyleX).
2. Read the matching `references/*.md` files.
3. Run through the **Quick Triage Checklist** below, verifying each item against
   actual code (never guess from filenames).
4. Report only **verified gaps** with `file:line`, concrete failure mode in
   production, and the minimal fix + guard test.

### 2. Build / Review Mode (writing or reviewing changes on this stack)

Before shipping a change that touches any of these surfaces, read the matching
reference file:

| Surface you are touching | Read first |
| --- | --- |
| `src/router.tsx`, `src/start.ts`, loaders, `router.invalidate()`, polling, `visibilitychange`, E2E hydration | [`references/tanstack-start-router.md`](./references/tanstack-start-router.md) |
| `vite.config.ts`, `vitest.config.ts`, StyleX tokens/CSS, `packages/*`, Turbo tasks, bundle size | [`references/vite-stylex-monorepo.md`](./references/vite-stylex-monorepo.md) |
| `wrangler.jsonc`, deploy scripts, bindings, env vars, rate limits, DO WebSockets, Email/Access/Basin | [`references/cloudflare-workers-wrangler.md`](./references/cloudflare-workers-wrangler.md) |
| Drizzle queries, `inArray`/`json_each`, batch inserts, migrations, table rebuilds, FTS5, concurrency writes | [`references/d1-drizzle.md`](./references/d1-drizzle.md) |
| `better-auth`, OAuth/consent forms, auth routes, multi-tenancy, outbound webhooks | [`references/better-auth-security.md`](./references/better-auth-security.md) |

---

## Quick Triage Checklist

Use this as a fast pass across any app on the stack:

1. **Client transport resilience:** Does `src/start.ts` wire a `GET`-only
   single-shot `TypeError` retry on `serverFns.fetch`, and does `createRouter`
   provide a retryable `defaultErrorComponent` (Retry + Reload)?
2. **Polling & wake timing:** Are background `setInterval` polls off the
   `30_000ms` QUIC/NAT idle boundary (e.g. `45_000ms`), and do
   `visibilitychange` catch-ups wait ~`250ms` before refetching?
3. **Vite + StyleX pipeline:** Does `__root.tsx` import a real `.css` file,
   does `stylexPlugin.vite` set `lightningcssOptions: { minify: true }` in
   production, does `vitest.config.ts` run `@stylexjs/babel-plugin` with the
   same `unstable_moduleResolution`, and does CI verify compiled CSS linkage
   against `dist/`?
4. **Client bundle & code-splitting:** Does a post-build `clientBundleGuard`
   block `better-auth` / DB modules from the browser? Do workspace packages
   declare `"sideEffects": false`? Are route page components un-exported so
   TanStack Start can code-split them? Are heavy `lazy()` client libs stubbed
   for SSR via `applyToEnvironment`?
5. **Build-time bindings & env inheritance:** Do deploy scripts build with
   `CLOUDFLARE_ENV=<env> vite build`, and does every named env in
   `wrangler.jsonc` redeclare *every* binding/var/migration with distinct
   account-global rate-limit `namespace_id`s?
6. **WebSocket & DO safety:** Do streams reconnect on `pageshow`
   (`ev.persisted`) and dead-socket `online`, ignore `"pong"` keepalives before
   invalidating, chunk DO storage under 128 KiB, and `await` storage flushes
   before returning from `webSocketMessage`?
7. **D1 parameter cap & migrations:** Are dynamic ID lists routed through
   `json_each` (or chunked <100 params) with `inArray` banned by lint, bulk
   inserts chunked inside `db.batch`, local test D1 shims enforcing the
   100-param cap, remote table rebuilds routed through D1 Import API with
   leading PRAGMAs, and `ADD COLUMN` FK actions verified by migration replay?
8. **Auth & security posture:** Are `Referrer-Policy: same-origin` (not
   `no-referrer`) used on form POST / OAuth consent pages, `ipAddressHeaders:
   ["cf-connecting-ip"]` set for Better Auth on Workers, rate limiters shipped
   in the same commit as public POST endpoints, and every repository query
   tenant-scoped with two-tenant isolation tests?
9. **API hygiene & MCP endpoints on Workers:** Do `POST`-only `/api/*` and
   `/mcp` routes return `405` with `Allow: POST` on `GET`/`HEAD`/`DELETE`
   (including `Accept: text/event-stream` SSE probes — never `200 text/html` or
   `406`, via `defineApiHandlers` with `ANY` or a `server.ts` intercept), and do
   unmatched `/api/*` paths return JSON `404`? For MCP OAuth, is CIMD used
   instead of DCR (`clientPrivileges: () => false`), `/token` disabled,
   `/oauth/consent` served outside TanStack Router, and JWKS verified in-process
   (no self-zone `fetch` error `1042`)?

---

## Recording New Gotchas

When a new stack-wide production bug or silent trap is discovered:

1. **Bar for inclusion:** Add it here *only* if it applies to the shared stack
   across apps (not one repo's business logic) and would realistically bite
   another app or agent.
2. **Required structure per entry:**
   - **Trap & why local dev misses it** (1–3 crisp sentences)
   - **Pattern / fix** (concrete code or config shape)
   - **Audit check & guard** (what to grep for + the test or build check that
     pins it permanently)
3. Place the entry in the matching `references/*.md` file (or add a new
   reference file and link it from **Bundled References**), add a one-liner to
   the **Quick Triage Checklist** if high-severity, and bump `metadata.version`
   in this file's frontmatter.
