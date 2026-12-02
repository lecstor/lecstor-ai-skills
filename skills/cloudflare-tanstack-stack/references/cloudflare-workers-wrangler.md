# Cloudflare Workers, Wrangler & Durable Objects — Gotchas

## 1. Bindings resolve at BUILD time, not deploy time

**Trap:** `@cloudflare/vite-plugin` resolves Wrangler bindings during `vite
build` and bakes them into `dist/server/wrangler.json`; `wrangler deploy` then
ships that generated config. Running a plain `vite build` followed by
`wrangler deploy --env production` silently deploys the **local** bindings
(pointing production at the placeholder local D1/R2 or failing on deploy).

**Pattern / fix:**
Always build with `CLOUDFLARE_ENV` set for the target environment:

```bash
CLOUDFLARE_ENV=production vite build && wrangler deploy
```

Put these in package scripts (`deploy:staging`, `deploy:production`) and run
them from CI or operator-approved deploy flows (never run unprompted production
deploys from an agent) instead of raw `vite build && wrangler deploy --env ...`.

**Audit check & guard:**
- Inspect `package.json` and `.github/workflows/*.yml`: every non-local deploy
  must set `CLOUDFLARE_ENV=<env>` on the `vite build` step.

---

## 2. Named environments do NOT inherit bindings, vars, or DO migrations

**Trap:** In `wrangler.jsonc` / `wrangler.toml`, top-level `vars`,
`d1_databases`, `r2_buckets`, `queues`, `durable_objects`, `migrations`,
`send_email`, and `ratelimits` are **not inherited** by `env.staging` or
`env.production`. Omitting a binding under a named env is **not** a config
error — it deploys cleanly and silently arrives as `undefined` at runtime (e.g.,
an admin allowlist var fails closed and locks everyone out; a secret/var like an
IP-hash key fails silently; an R2/email/DO binding throws only when hit in prod).

**Pattern / fix:**
Redeclare every binding, var, and DO migration under every named env
(`staging`, `production`) in `wrangler.jsonc`.

**Audit check & guard:**
- Write a unit test parsing `wrangler.jsonc` and asserting every named env
  declares the same required binding names, required `vars`, and DO migration
  tags as top-level.
- Run `wrangler types` (`cf-typegen`) in CI and fail on uncommitted drift in
  `worker-configuration.d.ts`.

---

## 3. Rate-limit `namespace_id` is account-global across ALL Workers

**Trap:** Cloudflare Workers Rate Limiting `namespace_id` values are scoped to
the **entire Cloudflare account**, not to one Worker or environment. Two apps or
two envs sharing a `namespace_id` spend each other's rate-limit budget.

Additionally, production edge rate-limit counters are **eventually consistent
per colo**, whereas Miniflare enforces them strictly in local dev — a clean
local test proves the wiring, not an exact global ceiling in production.

**Pattern / fix:**
- Reserve non-overlapping `namespace_id` blocks per app and per environment
  (e.g., App A: 1101–1199; App B: 2101–2199; App C: 2301–2399, split into
  distinct local / staging / production sub-ranges).
- Document rate limits as abuse gates, not exact accounting ceilings.
- Add a catch-all backstop limiter on public auth POST routes so new endpoints
  default to limited rather than unlimited.

**Audit check & guard:**
- Add a config test asserting zero `namespace_id` overlap between `env.staging`
  and `env.production` in `wrangler.jsonc`.

---

## 4. Hibernatable Durable Object WebSockets: bfcache, `online`, `"pong"`, and storage limits

**Trap A — Back-Forward Cache (bfcache):** When a browser restores a page from
bfcache, React effects do **not** re-run, even though the browser killed the old
WebSocket when the page entered bfcache (`WebSocket connection ... failed: Page
entered Back-Forward Cache`). The thawed socket can still read
`readyState === OPEN` while its transport is dead, leaving the UI stale or stuck
in up to 30–45s of backoff.

**Trap B — `online` firing on healthy connections:** An unconditional
`window.addEventListener("online", forceReconnect)` tears down a healthy `OPEN`
socket on Wi-Fi handoff or laptop wake, dropping delta pushes during the gap.

**Trap C — Auto-response `"pong"` triggering full reloads:** With
`ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"))`,
the hub replies `"pong"` without waking the DO. If the client's `onmessage`
treats unparseable/non-JSON frames conservatively as "invalidate anyway", every
30s keepalive `"pong"` triggers a full multi-query route reload on every tab.

**Trap D — DO storage 128 KiB per-value ceiling & eviction mid-write:** Writing
a growing blob (e.g., Yjs document state) into a single DO storage key crashes
once it passes 128 KiB, and returning from `webSocketMessage` while a storage
write is still unawaited lets the DO hibernate/evict mid-write and lose edits.

**Pattern / fix:**
- On `pageshow`: if `ev.persisted`, detach handlers on the old socket before
  `close()`, reset backoff `attempt = 0`, and connect immediately.
- On `online`: no-op when `socket?.readyState === WebSocket.OPEN && !reconnectTimer`.
- In `onmessage`: filter out the shared keepalive `"pong"` constant **before**
  parsing or coalescing activity.
- Reconnect with capped exponential backoff **with jitter** so deploys/evictions
  don't thundering-herd one DO.
- Split large DO values across **64 KiB chunks** and always `await flush()`
  inside `webSocketMessage` before returning; propagate save errors as error
  frames so clients never claim "saved" on a failed write.
- Keep WebSocket URLs stable across page URL refactors (moving a page path
  without keeping its socket endpoint drops every live open tab on deploy).

**Audit check & guard:**
- Unit-test the imperative WebSocket controller against fakes (`pageshow`
  persisted vs non-persisted, `online` with `OPEN` vs closed socket, `"pong"`
  ignored, listener/timer cleanup on unmount) and unit-test DO chunked save/load
  above 128 KiB.

---

## 5. Build-time version stamps (`resolveBuildVersion`)

**Trap:** Checking `/health` to verify "is the commit I just merged live?" fails
if the commit SHA is read from a runtime env var or D1 row — those describe
whoever configured the env, not the deployed bundle.

**Pattern / fix:**
Resolve the commit SHA and build timestamp once at `vite build` time (preferring
`GITHUB_SHA` in CI, falling back to `git rev-parse HEAD` suffixed `-dirty` when
`git status --porcelain` is non-empty) and inject via Vite `define` (shared with
`vitest.config.ts` so tests exercise the real mechanism, not the `unknown`
fallback). Keep the resolver script Node-only (never imported by Worker code)
and verify the built artifact with a post-build `check-build-stamp` script.

---

## 6. Out-of-band Cloudflare prerequisites & platform quirks

- **Cloudflare Email Sending (`send_email`):** Requires one-time domain
  onboarding (`wrangler email sending enable <domain>`) to publish SPF/DKIM DNS
  records; until then, sign-up/verification fails in prod while local dev's null
  adapter logs links cleanly.
- **Cloudflare Access on staging blocks third-party webhooks:** If staging sits
  behind Cloudflare Access, Stripe/GitHub/external webhook POSTs get `403`'d
  unless an Access bypass policy explicitly covers `/api/*/webhooks/*`.
- **Auto-installed Cloudflare Web Analytics (RUM):** When `auto_install: true`
  is enabled on the account/zone, Cloudflare injects its beacon and fires
  `/cdn-cgi/rum?` on every SPA navigation; browser content blockers log
  `ERR_BLOCKED_BY_CONTENT_BLOCKER` spam on every click (harmless, unrelated to
  app transport errors).
- **Cloudflare Basin (Pipelines + Basin SQL):** Pipeline schemas are immutable
  once active (store variable event properties in a `props_json` column). Basin
  SQL has no Worker binding (query via `fetch()`), performs no implicit casts,
  and requires RFC3339 timestamps with explicit timezone (`2026-12-01T00:00:00Z`),
  tenant + time-range filters, and a `LIMIT`.

---

## 7. Self-zone subrequests fail with error `1042` & Workers Cache ignores `Vary: Accept`

**Trap A — Cloudflare error `1042` on self-zone `fetch()`:** A Worker calling
`fetch()` against a hostname on its own Cloudflare zone is refused in staging
and production with error `1042`, while local dev (`vite dev` / Miniflare)
allows loopback fetches to self. This breaks OAuth JWKS verification pointing at
`https://<own-host>/api/auth/jwks` and CIMD fetches pointing at self-hosted
`/oauth/*/client-metadata.json` files.

**Trap B — Workers Cache ignores `Vary: Accept` for non-images:** Cloudflare's
edge cache does not vary non-image responses on `Accept`. A single URL that
serves HTML to browsers and `405` (or Markdown) to API/SSE `Accept` headers can
poison the edge cache for the other caller type.

**Pattern / fix:**
- Read JWKS in-process from Better Auth (`jwksFetch: async () => auth.api.getJwks()`)
  with a stable isolate-scoped `jwksCacheKey`, never via a self-URL `fetch()`.
- Read own-origin static files (e.g. hosted CIMD client metadata under `/oauth/`)
  from `env.ASSETS.fetch(...)` instead of outbound `fetch()`.
- Send `Cache-Control: no-store` alongside `Vary: Accept` on any endpoint whose
  response format or status branches on the `Accept` header (e.g. `GET /mcp`).

**Audit check & guard:**
- Grep for `jwksUrl` or `fetch(` targeting the app's own canonical origin.
- Assert `Cache-Control: no-store` in tests for `Accept`-branched handlers.
