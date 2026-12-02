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

---

## 6. Better Auth rate limiting silently disabled on Cloudflare Workers without `cf-connecting-ip`

**Trap:** On Cloudflare Workers, the real client IP arrives in `CF-Connecting-IP`,
not `X-Forwarded-For`. Without overriding Better Auth's IP header resolver,
Better Auth cannot resolve an IP address and silently disables its built-in
`/api/auth/*` rate limiting in production (while local dev behaves normally).

**Pattern / fix:**
Set `ipAddressHeaders` outside local dev:

```ts
advanced: {
  ...(isLocal ? {} : { ipAddress: { ipAddressHeaders: ["cf-connecting-ip"] } }),
}
```

**Audit check & guard:**
- Inspect `createAuth` / `betterAuth({ ... })` for `ipAddressHeaders: ["cf-connecting-ip"]`
  in non-local environments, and keep Cloudflare `ratelimits` bindings in front
  of `/api/auth/*` as defense in depth.

---

## 7. MCP OAuth 2.1 on Workers: CIMD over DCR, Workers-safe fetch & `disabledPaths: ["/token"]`

**Trap:**
1. **Dynamic Client Registration (DCR)** is deprecated by the MCP spec and turns
   OAuth registration into an unauthenticated DB-write / phishing vector.
2. **`@better-auth/cimd`'s default Node transport** uses Node DNS pinning that
   does not run on Cloudflare Workers.
3. **Better Auth's `jwt()` plugin exposes `/token`**, which signs session JWTs
   with the same key used for OAuth access tokens unless disabled.
4. **Remote JWKS `fetch()`** to your own hostname hits Cloudflare error `1042`
   (see [`references/cloudflare-workers-wrangler.md`](./cloudflare-workers-wrangler.md)).

**Pattern / fix:**
- Use `@better-auth/mcp` + `@better-auth/cimd` (`metadataProfile: "mcp-2026-07-28"`)
  with `clientPrivileges: () => false` (no DCR), `refreshTokenReuseInterval: 0`,
  `jwt({ disableSettingJwtHeader: true })`, and `disabledPaths: ["/token"]`.
- Supply a Workers-safe `fetchClientMetadataResource`: HTTPS-only, no URL
  credentials, reject IP literals and `localhost` / `.localhost` / `.local` /
  `.internal` (strip trailing `.` on `url.hostname` first), `GET`/`HEAD` only,
  `redirect: "manual"`, bounded `AbortSignal.timeout(5_000)`, and `env.ASSETS`
  fallback for any self-hosted `/oauth/*` client metadata documents.
- Verify RFC 9068 `at+jwt` tokens in-process with `verifyJwsAccessToken` using
  `jwksFetch: async () => auth.api.getJwks()` + isolate-scoped `jwksCacheKey`,
  enforcing `issuer`, `audience`, `typ: "at+jwt"`, `requiredClaims: ["azp", "sub"]`,
  and `enforceDpopBinding` with `createDpopReplayStore`.

**Audit check & guard:**
- Verify `disabledPaths: ["/token"]` and `clientPrivileges: () => false` in
  `betterAuth(...)` config when `jwt()` + `mcp()` are mounted.
- Unit-test the CIMD fetch transport against `http://`, embedded credentials,
  `localhost`, `localhost.`, IP literals, `.internal`, and `POST`.
