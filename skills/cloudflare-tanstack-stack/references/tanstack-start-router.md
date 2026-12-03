# TanStack Start & Router on Cloudflare — Gotchas

## 1. 30-second HTTP/3 (QUIC) idle-timeout race (`net::ERR_CONNECTION_CLOSED`)

**Trap:** Cloudflare zones enable HTTP/3 (QUIC) by default, so browser
`/_serverFn/*` fetches run over QUIC while WebSockets run on a separate HTTP/1.1
TCP socket (meaning WebSocket `ping`s do **not** keep the HTTP/3 connection
alive). Both Chrome and Cloudflare negotiate a **30-second** QUIC idle timeout
(and many ISP/home NAT routers expire idle UDP mappings around 30s).

If a route runs a `30_000ms` background refresh tick (`setInterval` calling
`router.invalidate()`), the next tick fires ~29.4–29.7s after the previous
response finished — right as Cloudflare/NAT closes the QUIC session. Chrome
dispatches the parallel loader fetches onto the dying socket and aborts all of
them with `net::ERR_CONNECTION_CLOSED` → `TypeError: Failed to fetch`. Local dev
uses localhost HTTP/1.1 with no QUIC or NAT, so it never reproduces locally.

**Pattern / fix (two halves):**

1. **Single-shot `GET` transport retry in `src/start.ts`:**
   TanStack Start's `createClientRpc` reads `getStartOptions()?.serverFns?.fetch`
   on the client (SSR invokes handlers directly without `fetch`), and
   `serverFnFetcher` always passes `init.method` (`"GET"` or `"POST"`) and
   `init.signal`. Wire a thin wrapper in `src/lib/server-fn-fetch.ts`:
   - Retry **only** when `(init?.method ?? "GET").toUpperCase() === "GET"`.
     Never retry `POST` or any non-idempotent method.
   - Retry **only** when `fetch` **throws a `TypeError`** (transport drop).
     HTTP 4xx/5xx return a `Response` without throwing, so server errors are
     never masked or retried.
   - Retry **once** after ~`250ms` (Chrome evicts the dead socket on the first
     failure and opens a fresh one), honouring `init?.signal` before and during
     the delay; never retry `AbortError`.
   - Export `export const startInstance = createStart(() => ({ serverFns: { fetch: createServerFnFetch() } }))` from `src/start.ts`, and commit the updated `routeTree.gen.ts` footer emitted by the Vite plugin.
2. **Move background poll intervals off 30s:**
   Use e.g. `45_000ms` (cleanly past the 30s QUIC idle timeout so Chrome already
   closed the expired session locally) or `< 25_000ms` if sub-30s cadence is
   genuinely needed. Never park a timer right at `30_000ms`.

**Audit check & guard:**
- Check whether `src/start.ts` exists and configures `serverFns.fetch`.
- Grep for `30_000` / `30000` near `setInterval` or refresh hooks.
- Unit-test `createServerFnFetch` for: `GET` retry success, `GET` double-`TypeError`
  rethrow, `POST` no-retry, 401/500 `Response` no-retry, and `AbortSignal`
  cancellation before and during the delay.

---

## 2. `visibilitychange` catch-up racing wake-from-sleep sockets

**Trap:** Catching up stale timers immediately (`0ms`) when
`document.visibilityState` transitions to `"visible"` fires fetches at the exact
millisecond a laptop wakes from sleep or a frozen tab thaws — before the OS
flushes stale pooled sockets or finishes Wi-Fi reassociation, triggering
`ERR_CONNECTION_CLOSED`.

**Pattern / fix:**
Delay the `visibilitychange` catch-up by a short settle window (`250ms`), and
cancel the pending timer if the tab hides again, a regular interval tick runs
first, or the effect unmounts.

**Audit check & guard:**
- Inspect every `visibilitychange` listener calling `router.invalidate()` or a
  server function.
- Unit-test with fake timers: catch-up waits the settle delay, cancels on
  re-hide, and cancels on teardown.

---

## 3. Missing `defaultErrorComponent` makes transient errors a dead end

**Trap:** Without a custom `defaultErrorComponent` on `createRouter`, any thrown
loader error (including a dropped background `router.invalidate()`) replaces the
entire page with TanStack Router's default screen — no Retry button and no
distinction between a transport drop and a server error.

**Pattern / fix:**
- Pass `defaultErrorComponent` to `createRouter` (`src/router.tsx`).
- Classify `error instanceof TypeError || /failed to fetch/i.test(message)` as a
  connection problem and everything else as a server error.
- Provide **two** recovery buttons:
  - **Retry** → `void router.invalidate()` (clears the CatchBoundary in place
    when loaders succeed, preserving client state).
  - **Reload page** → `window.location.reload()` (necessary when a route's
    dynamic JS import failed while offline, because browsers cache failed ESM
    dynamic imports for the lifetime of the document).

**Audit check & guard:**
- Verify `createRouter` sets `defaultErrorComponent`, and re-verify Retry
  clears the boundary on any `@tanstack/react-router` version bump.

---

## 4. Unawaited `router.invalidate()` after mutations causes flicker & lost clicks

**Trap:** Writing `await mutation(); void router.invalidate(); setBusy(false);`
releases the UI *before* the invalidated loader commits. Two failures follow:
1. The old pre-mutation state flashes back until the refetch finishes.
2. Under `defaultStaleReloadMode: 'blocking'`, the old subtree stays clickable
   until the reload lands and then swaps out mid-click, silently swallowing a
   follow-up button press (especially visible in fast interactions and E2E tests).

**Pattern / fix:**
`await router.invalidate()` (bounded by a patience timeout if needed) before
clearing pending state or advancing a queue, and invalidate **only on success**.
In E2E tests, wait on the post-transition settled state, never on a button that
was already present before the transition.

---

## 5. Root loader (`__root.tsx`) re-runs on every `router.invalidate()`

**Trap:** `router.invalidate()` re-runs every active matched route's loader, so
a `loader` on `__root.tsx` (e.g., `loadNav` resolving the session) fires on
every background timer tick and WebSocket push. If it throws (malformed cookie,
transient D1 hiccup), it takes down every page — including public routes that
need no auth.

**Pattern / fix:**
- Wrap session/nav reads in `__root.tsx` in `try/catch`, degrading to signed-out
  nav rather than throwing from the root loader.
- Scope invalidations or configure `staleTime` / `shouldReload` where
  appropriate so unchanged root chrome isn't refetched on every sub-route burst.

---

## 6. Exporting route page components silently disables code-splitting

**Trap:** `@tanstack/router-plugin`'s auto code-splitter refuses to split any
route whose component is **exported** (`shouldSplit = !isExported`). Exporting a
page component (commonly done so a unit test can import it) silently moves that
entire route — and its static dependencies — into the shared **entry chunk**
every visitor downloads, including public landing pages.

**Pattern / fix:**
Never export page components from route files under `src/routes/`. Move
testable UI components into `src/ui/` and import them from both the route file
and the test.

**Audit check & guard:**
- Grep `src/routes/` for `export function` / `export const` other than `Route`
  (or intentional server functions).
- Enforce per-surface static bundle budgets in `clientBundleGuard` (see
  [`references/vite-stylex-monorepo.md`](./vite-stylex-monorepo.md)).

---

## 7. React 19 pre-hydration typing & clicks + E2E against `vite preview`

**Trap A — Pre-hydration typing passes naive E2E assertions:** Typing into an
SSR form before hydration leaves the DOM input displaying the typed text while
React 19 state still holds `''`. `expect(field).toHaveValue(...)` passes on the
broken code; the text vanishes on the next render or submits empty.

**Trap B — `load` and `networkidle` do not prove hydration:** Clicking a button
right after `page.goto` can fire before React attaches listeners.

**Trap C — Running E2E against `vite dev` hides prod bugs and freezes CI:**
`vite dev` runs unminified code, a different module graph, and on-demand SSR
transforms (`optimizeDeps` reloads) that can stall CI runners for minutes.

**Pattern / fix:**
- **Hold hydration deterministically** in hydration-window tests by intercepting
  `page.route` on `request.resourceType() === 'script'` (never a URL glob — dev
  serves `/src/`, prod serves `/assets/`), then force a re-render after
  hydration lands before asserting form values.
- **Wait on React's real container fiber** (`document` carrying a
  `__reactContainer$...` key, since TanStack Start hydrates at the document
  level) before the first interactive click in E2E helpers.
- **Run local E2E against `vite preview`** (built Worker + client assets served
  by `@cloudflare/vite-plugin`'s Miniflare against the same `.wrangler/state/v3`
  state) plus a `00-hydration-smoke.spec.ts` that runs first and fails on any
  `pageerror` / unexpected `console.error`.

---

## 8. Unit-testing inline TanStack Start API route handlers

**Trap:** TanStack Start defines API routes inline via
`createFileRoute(path)({ server: { handlers: { POST } } })`, where `handlers` is
typed as a union (record or factory) so direct `Route.options.server.handlers.POST`
fails TypeScript (`TS2339`). Teams either skip testing thin route shells
(letting mis-wired webhook delegates slip through) or spin up a full server.

**Pattern / fix:**
Write one small `routeHandler(Route, 'POST', params?)` helper that performs the
type narrowing in one place and invokes the handler directly inside
`setEnv(fakeEnv, () => POST(request))` (`AsyncLocalStorage` env, no router or
dev server needed). Give even thin delegating route shells one wiring test so a
copy-pasted handler calling the wrong delegate/secret fails immediately.

---

## 9. `POST`-only API & `/mcp` routes fall through to `200 text/html` or `406` on unhandled methods

**Trap:** In TanStack Start, any route whose `server.handlers` defines only
`POST` (or `POST` + `OPTIONS`) — **including non-`/api/*` protocol routes like
root `/mcp` or `/mcp/$slug`, with or without `component`** — falls through to
SSR `executeRouter` on `GET`, `HEAD`, or `DELETE`:
- Requests with `Accept: text/html` or `*/*` return **`200 text/html`** (an
  empty app shell).
- Requests with a non-HTML `Accept` header (such as an MCP client's `GET` SSE
  probe with `Accept: text/event-stream`, or `DELETE` with `Accept:
  application/json`) return **`406 Not Acceptable`** (`{"error":"Only HTML
  requests are supported here"}`) instead of **`405 Method Not Allowed`**.
- Unmatched `/api/*` paths similarly fall through to HTML (or `406`) instead of
  returning JSON `404`.

For stateless MCP Streamable HTTP servers, the spec requires `GET` (SSE probe)
to return `405` when SSE streaming is unsupported; answering `406` or `200
text/html` breaks compliant MCP clients.

**Pattern / fix:**
- Wrap every `POST`-only API/protocol route's `server.handlers` in a client-safe
  helper (`defineApiHandlers`) that registers `GET`, `HEAD`, **and `ANY`**
  fallbacks returning HTTP `405` JSON (`Cache-Control: no-store`,
  `Allow: <declared methods>`) so `DELETE` and other unhandled methods are
  covered too.
- For stateless `/mcp` endpoints, **either** intercept `/mcp` in `server.ts`
  ahead of TanStack Router (handing all methods to the MCP SDK transport or an
  `Accept`-aware handler) **or** wrap the route in `defineApiHandlers` (with
  `ANY`).
- **Do not replace `405` with `200` JSON/HTML on `Accept: text/event-stream`:**
  keep `405` (`Allow: POST`) whenever `Accept` includes `text/event-stream`. If
  you serve a setup page on plain non-SSE `GET`, send `Cache-Control: no-store`
  + `Vary: Accept` (see
  [`references/cloudflare-workers-wrangler.md`](./cloudflare-workers-wrangler.md)
  §7) and publish the SEP-2127 Server Card at `<endpoint>/server-card`.
- Add a JSON `404` catch-all for unmatched `/api/*` paths (excluding
  `/api/auth/*`).

**Audit check & guard:**
- Check **every** route under `src/routes/` (not just `src/routes/api/` —
  explicitly include `mcp*.tsx`) for `POST`-only `server.handlers` without
  `defineApiHandlers` (with `ANY`) or a `server.ts` pre-router intercept.
- Add route/worker tests asserting `GET` (both `*/*` and
  `Accept: text/event-stream`) and `DELETE` on every `POST`-only API/MCP route
  return `405` with `Allow: POST` (never `200 text/html` or `406`), and
  `GET /api/does-not-exist` returns `404` JSON.

---

## 10. Repeated query params (`ba_param`) mangled on hydration & bare dots in virtual routes

**Trap A — Repeated query params break signed OAuth queries:** Better Auth's
OAuth consent redirect signs repeated `ba_param` query parameters. TanStack
Router parses and re-serializes search params on hydration, collapsing repeated
keys into a JSON array so posting the query back fails `invalid_signature`.

**Trap B — Bare dots in `@tanstack/virtual-file-routes`:** A bare `.` in
`route("/llms.txt", ...)` is a path separator to the route generator and
silently builds and deploys at `/llms/txt` instead of `/llms.txt`.

**Pattern / fix:**
- Serve `/oauth/consent` directly from `server.ts` ahead of TanStack Router (or
  read raw `request.url` / `window.location.search` verbatim via an isomorphic
  helper, never `location.searchStr`).
- For dotted machine-readable endpoints (`/llms.txt`, `/llms-full.txt`,
  `/robots.txt`, `/sitemap.xml`, `/openapi.json`, `/.well-known/*`), either
  intercept them in a fast path in `server.ts` ahead of TanStack Router or
  escape every literal dot as `[.]` (`route("/llms[.]txt", ...)`).

**Audit check & guard:**
- Grep `src/routes.ts` for unescaped `.` in `route("...", ...)` patterns.
- Unit-test `/oauth/consent` with repeated `ba_param` query params and assert
  discovery paths resolve at their exact dotted URLs.
