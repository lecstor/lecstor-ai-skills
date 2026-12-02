# better-auth & Security Posture on Cloudflare + TanStack Start — Gotchas

## 1. `better-auth` must never reach the client bundle

**Trap:** Importing `better-auth` (or any module instantiating it, such as
`src/lib/auth.ts` or `src/lib/auth-session.ts`) from client-reachable code pulls
server adapters, DB code, and secrets logic into the browser bundle. Worse, if
`better-auth` calls Zod 4 APIs (e.g. `.meta()`) while the app pins Zod 3, `tsc`,
`vitest`, and `vite build` all stay green while the client chunk throws at
module evaluation and crashes hydration on **every** page.

**Pattern / fix:**
- Delegate `/api/auth/$` to a server-only handler module.
- Client code posts to auth endpoints by URL or calls `createServerFn` handlers
  (whose bodies and imports TanStack Start strips from the client build).
- Split pure helpers (path constants, cookie/password helpers) into a separate
  file (`src/lib/auth-helpers.ts` / `src/lib/auth-paths.ts`) that never imports
  `better-auth`.
- Enforce with `clientBundleGuard()` in `vite.config.ts` (see
  [`references/vite-stylex-monorepo.md`](./vite-stylex-monorepo.md)).

---

## 2. `Referrer-Policy: no-referrer` causes `Origin: null` 403s on form POSTs

**Trap:** Setting `Referrer-Policy: no-referrer` on sensitive pages (such as an
OAuth consent or device approval page) causes real browsers to send
`Origin: null` on same-origin HTML form `POST` submissions. Server-side Origin /
CSRF validation then rejects every legitimate browser click with HTTP `403`,
even though `curl` and unit tests with a hand-set `Origin` header pass.

**Pattern / fix:**
- Send `Referrer-Policy: same-origin` (withholds referrers on cross-origin
  navigations while preserving the real `Origin` on same-origin `POST`s).
- Pin the exact `Referrer-Policy` header in route tests and verify consent/auth
  POST flows in a real browser.

---

## 3. `trustedOrigins` & custom-domain / `workers.dev` CSRF 403s

**Trap:** `better-auth` validates request origins against `trustedOrigins`.
Testing or serving an app from `*.workers.dev` or a preview hostname not listed
in `trustedOrigins` causes `better-auth` to reject every sign-in/sign-up POST
with `403`.

**Pattern / fix:**
Configure `trustedOrigins` explicitly per environment (custom domains + local
dev origin), and document any preview hostnames that need to be added.

---

## 4. Open registration = hostile auth surface

**Trap:** Apps with open sign-up expose account creation, credential stuffing,
address-enumeration oracles, and transactional email bombing (burning Cloudflare
Email Sending quota and domain reputation) on `/api/auth/*` and public
token/device endpoints.

**Pattern / fix:**
- Ship dedicated per-IP and per-account Cloudflare rate-limit bindings **in the
  same commit** as any new public POST endpoint, plus a catch-all auth POST
  limiter so unlisted/future `better-auth` routes default to limited rather than
  unlimited.
- Return the same neutral response on resend-verification / password-reset
  regardless of whether the email exists (never leak address existence).
- Require email verification before workspace/org actions; in local dev, use a
  `NullEmailAdapter` that logs the real verification URL to the dev-server
  console so tests exercise the exact production `better-auth` flow without a
  local auth bypass.

---

## 5. Multi-tenant authorization & outbound webhook SSRF

- **Single authorization seam + opaque refusals:** Resolve effective roles and
  capabilities in one helper (`can(role, capability)`), re-check server-side on
  every mutation (never trust client-passed flags), and fold "unknown resource",
  "not a member", and "insufficient role" into the same `404`/`403` so resource
  existence is never leaked.
- **Enforce tenant scoping in SQL:** Every repository query takes `orgId` /
  `projectId` / `userId` and filters in `WHERE` (including subqueries), pinned
  by two-tenant isolation tests.
- **SSRF protection on user-supplied webhook URLs:** Reject private, loopback,
  link-local, and cloud-metadata IP ranges plus non-HTTPS URLs in production
  before making outbound `fetch()` calls from Workers.
