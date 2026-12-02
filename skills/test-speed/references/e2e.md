# Levers: end-to-end tests

Playwright first, with Cypress notes at the end. Organised by the `e2e-lint.mjs` rule or `analyze-timings.mjs` finding that points at each lever.

## Parallelism [single-worker, not-fully-parallel, serial-mode, low-utilisation]

Running on one worker is usually the largest e2e cost, and it is usually a workaround for tests that share state. Removing that workaround is the main lever, and it needs isolation work first.

1. Find what the tests share: one seeded user, one tenant, a database reset between tests, fixed IDs or emails, a global counter, an external sandbox account.
2. Give each test its own data:
   - Create users, tenants and records per test through the API, keyed by `testInfo.testId` or a random suffix.
   - Where creation is expensive, make it per worker with a worker-scoped fixture (`{ scope: 'worker' }`) keyed by `testInfo.parallelIndex` (stable across worker restarts; `workerIndex` changes after a failure).
   - Replace "reset the database before each test" with "each test creates what it needs and never reads what it did not create".
3. Tests that truly need exclusive access (a global setting, a singleton external sandbox) go in a separate project with `workers: 1` or `test.describe.configure({ mode: 'serial' })`, and the rest run in parallel. Keep that group small.
4. Turn on `fullyParallel: true` so tests within a file spread across workers and sharding balances by test rather than file.
5. Raise `workers` step by step (2, 4, CPU count) with `--repeat-each=3` at each step. Any new failure is a sharing bug to fix, not a reason to stay serial.

`serial` mode also turns one failure into skipped tests and retries the whole group, so it costs retry time as well.

The app under test limits parallelism too: a dev server that compiles on first request, a rate limiter, a single-connection database. Check the server's CPU and logs when adding workers stops helping.

## Authentication [ui-login, ui-login-helper-calls, no-storage-state]

- Log in once per role in a setup project, save `storageState`, and load it in the test projects (`dependencies: ['setup']`, `use: { storageState }`). `storageState({ indexedDB: true })` (1.51+) when the app keeps tokens in IndexedDB. sessionStorage is not captured; restore it with `addInitScript`.
- If tokens rotate or live in memory so a saved state goes stale, log in through the API per test or per worker and inject cookies (`context.addCookies`). Cost is one HTTP call instead of a page flow.
- Tests that change account state get a fresh account; read-only tests share one.
- Keep one or two specs that drive the real login and sign-up UI.

## Waiting [fixed-sleep, networkidle, force-wait-load]

- Replace `waitForTimeout` and `setTimeout` sleeps with the condition: web-first assertions (`await expect(locator).toBeVisible()`), `page.waitForResponse(...)`, `page.waitForURL(...)`, `expect.poll(fn)` for backend state.
- A sleep that is a deliberate backoff (rate limit, a "timestamps must differ" check) is legitimate; check whether the condition can be observed instead (wait for the server to report a new timestamp).
- `networkidle` waits for 500ms of no requests and never settles with polling, analytics or HMR. Wait for what the test needs.
- `goto(url, { waitUntil: 'domcontentloaded' })` when the test does not need images and fonts loaded.
- Polling helpers (mail inbox, job status): poll at a short interval with an overall timeout, and make the interval configurable.

## Setup through the API [reset-per-test, api-only-spec]

- Create preconditions with the `request` fixture or direct API calls, and use the browser only for the behaviour under test.
- Specs that use only `request` never start a browser, but they still run through the e2e stack (server boot, serial workers). If they test handler behaviour, they may belong in integration tests against the handler in-process, which are faster and run with the unit suite. Moving them is a coverage-preserving refactor: check with coverage-diff on the server code.
- Mock third-party services at the network layer (`page.route(...).fulfill(...)`) when the test is not about that integration. Block analytics and ad domains for all tests. Do not block CSS, fonts or images in tests that check layout or visibility.

## Slow individual tests [raised-timeout, slow tests]

- A raised `test.setTimeout` marks a known long test. Read where its time goes: Playwright JSON gives per-attempt duration; `test.step` blocks show per-step time in the HTML report and trace.
- Long backend waits (queues, containers, external jobs): check whether the environment can run that work faster in test mode (shorter poll intervals, a smaller input, a pre-warmed container) without changing what is asserted.

## Runs, retries, artifacts [retries, outside-tests]

- `retries` re-run a failing test at full cost. Count them from the JSON report on CI; each one is a flake to fix. `--repeat-each=20` on a suspect test reproduces flakes locally.
- `trace: 'on'` and `video: 'on'` cost on every test; use `trace: 'on-first-retry'` (or `'retain-on-failure'`) and `video: 'retain-on-failure'`.
- Time outside tests: `globalSetup`, `webServer` boot and teardown. Use `reuseExistingServer: !process.env.CI` locally. On CI, a production build served by a preview server is often faster per request than a dev server that compiles on demand; measure both, including build time.
- `--only-changed=<ref>` (1.46+) runs specs that import changed files; static analysis only, so keep a full run on the merge path. `--last-failed` re-runs failures during a fix.
- PRs can run a tagged smoke subset (`--grep @smoke`) with the full suite on merge, if the project accepts that trade.

## CI

- Cache the browser download (`~/.cache/ms-playwright`, keyed by the Playwright version) and still run `playwright install-deps` on a hit.
- Install only the browsers the projects use (`playwright install chromium`).
- Shard with `--shard=i/n`, `reporter: 'blob'`, then `playwright merge-reports`. Sharding by file is unbalanced when files differ in length; `fullyParallel: true` shards by test. Each shard pays install, build and server boot, so shard after the per-job setup is lean.

## Cypress notes

`cy.wait(<ms>)` is the fixed-sleep pattern; `cy.session()` caches login; `cy.intercept` stubs network; `cy.request` seeds state. Cypress runs one spec per process; parallelism comes from CI machines (Cypress Cloud or split specs by recorded duration).
