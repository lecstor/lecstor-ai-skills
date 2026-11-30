# Levers: unit and integration tests

Organised by the finding that points at them (`analyze-timings.mjs` ids in brackets). Each lever lists what it costs or risks and how to check it did no harm. Try the cheapest lever with the largest estimated saving first.

## Per-file overhead [overhead-bound, repeated-import]

When test bodies are a small share of summed file time, the suite is paying setup per file, not running tests.

**Import cost**

- Read the heavy-imports table. A module with high mean self time imported by many files is the target.
- Import from the specific module, not a barrel `index.ts` that re-exports a package. The profiling guide reports barrels pulling in far more files than a test uses.
- Make heavy work lazy in source when the cost is evaluation, not loading: decode a font, build a table, compile a regex set on first use, not at module top level. This also helps production cold start. Check that nothing relied on the eager side effect.
- Stub a heavy dependency in tests that do not exercise it (`vi.mock`, `resolve.alias` to a light file). Only where the test's claim does not depend on the real module; otherwise this removes coverage, which coverage-diff will show.
- Vitest `test.deps.optimizer.{ssr,client}.enabled` with `include: [...]` bundles deep dependency trees once. Measure: it helps UI libraries with many small files and can slow small suites.
- Transform cost (Vitest `transform` phase): heavy Vite plugins (CSS-in-JS compilers, large Babel plugins) run on every test-imported file. Restrict the plugin to the project that needs it, or exclude test-only paths. `vite-plugin-inspect` shows per-plugin time.

**Isolation and pool** (Vitest)

- `isolate: false` runs files in the same worker without a fresh module graph, so imports are paid once per worker instead of once per file. Often the biggest single lever on an overhead-bound suite.
  - Risk: state leaks between files (module-level singletons, `vi.mock` registrations, patched globals, env vars, fake timers left on).
  - Make it safe first: `restoreMocks: true`, `unstubGlobals: true`, `unstubEnvs: true`; no module-level mutable state in test files.
  - Check: run the suite 3 times with `--sequence.shuffle` and different `--sequence.seed` values; all green. A pass in one order only is not a pass.
  - It can be set per project, so apply it to the projects that are safe and leave the rest isolated.
- `pool: 'threads'` starts faster than `forks` (Vitest 3's default). Not usable when tests or dependencies need `process.chdir`, native addons that are not thread-safe, or `process.exit`. `vmThreads` is fast but leaks memory on long runs; watch heap.
- `prepare` time (runner and mocks harness per file) drops with both of the above.

**Environment**

- A DOM environment (jsdom, happy-dom) for every file costs tens of ms per file. Split into projects by file pattern (`*.test.tsx` gets the DOM, `*.test.ts` gets `node`), or use a per-file `// @vitest-environment` docblock. happy-dom is usually faster than jsdom; check API gaps your tests hit.
- Jest: `testEnvironment: 'node'` by default and `@jest-environment jsdom` per file.

**Setup files**

- `setupFiles` run before every file. Move one-time work to `globalSetup` and pass results with `provide` / `inject` (Vitest) or env vars. Keep only per-file resets in `setupFiles`.

**Many tiny files**

- When per-file overhead is fixed and test bodies are microseconds, merging small files of the same unit cuts overhead. Do this only after cheaper import and isolation levers, because it changes the file layout people navigate.

## Long poles [long-pole-file, turbo-long-pole]

- Split the file by describe block so the scheduler can spread it. Gain only if the file is longer than `sum / workers`.
- `describe.concurrent` / `test.concurrent` runs I/O-bound tests in one file concurrently. Not for CPU-bound tests (one thread) or tests sharing state; use the `expect` from the test context.
- For a monorepo package that bounds the graph: speed that package first; extra concurrency elsewhere does nothing.

## Test bodies [slow tests]

- Sleeps and polling: replace `setTimeout` waits with fake timers (`vi.useFakeTimers`, `jest.useFakeTimers`) or wait on the event itself. Restore real timers in teardown.
- Retries in a loop with a fixed interval: lower the interval in tests via config, or inject the clock.
- Network: stub at the boundary (msw, `nock`, a fake client) for unit tests. Keep a small number of integration tests that use the real protocol.
- Databases:
  - Wrap each test in a transaction and roll back, instead of truncating or re-migrating.
  - Postgres: migrate once into a template database, then `CREATE DATABASE test_n TEMPLATE base` per worker.
  - SQLite: in-memory, or copy a migrated file per worker.
  - Containers (testcontainers): start once per run or per worker, not per file; enable reuse locally.
- Expensive fixtures computed in every test: compute once (`beforeAll`, a module-level cache, a fixture file generated at build time). Keep per-test data that tests mutate.
- Large inputs used to prove a scaling property: prove the property with the smallest input that still shows it (a ratio between two sizes in the same run is more stable than a big absolute input). Do not weaken a guard to make it faster; if the project documents timing guards, follow that document.
- Repeated parametrised cases that exercise the same branch are a deduplication question, not a speed lever. Note them as a follow-up for the dedup pass.

## Workers and machine [low-utilisation]

- Vitest's default is CPU count minus one (half in watch mode). On a 2-vCPU CI runner that is one worker. Setting `maxWorkers` to the CPU count on CI is often worth it because the main process mostly waits.
- Oversubscription: a monorepo task runner running several packages at once, each with a full worker pool, puts more processes than cores on the box. Options: one Vitest process with `projects` covering all packages (one shared pool), or cap per-package workers so `concurrency * workers <= cores`. Measure both on the CI runner, not only locally.
- Memory: more workers can push a runner into swap. Watch peak RSS (`/usr/bin/time -l` on macOS, `-v` on Linux) when raising workers.

## Not running what did not change

- Vitest `--changed [ref]` and `vitest related <files>`; Jest `--onlyChanged`, `--changedSince`, `--findRelatedTests`; pytest-testmon; Go's build cache skips unchanged packages (do not pass `-count=1` unless needed).
- Turborepo/Nx caching for test tasks: declare `inputs` (sources, test files, config, fixtures, lockfile) so a cache hit is correct. A test task with `cache: false` re-runs every package every time.
- These cut the inner loop and PR CI. Keep a full run on the merge or promotion path, because static import analysis misses config, env and data dependencies.

## CI structure

- Sharding: Vitest `--shard=i/n` with `--reporter=blob` and `vitest --merge-reports`; Jest `--shard`. Shards pay install and setup each, so shard only when the test step dominates.
- Coverage: instrumentation slows a run. Collect it in one job; run fast feedback jobs without it. Narrow `coverage.include` so conversion does not walk unrelated files.
- Order gates by speed so a cheap failure (format, typecheck of one package) fails before the long test step.
- Cache dependency installs and build outputs between jobs.

## Runner notes

**Jest**: transform with `@swc/jest` or `esbuild-jest` instead of `ts-jest` when type checking is done elsewhere. `--logHeapUsage` and `workerIdleMemoryLimit` for leaking suites. `--maxWorkers=50%` style values.

**pytest**: `pytest-xdist -n auto` (check fixtures are worker-safe; use `worker_id`); `--durations=0` for per-test times; `python -X importtime -c 'import yourpkg'` for import cost; collection time via `pytest --collect-only -q` under `time`; widen fixture `scope` (`session`, `module`) for read-only expensive fixtures; `--import-mode=importlib` avoids `sys.path` rewrites; `pyinstrument` for a slow test.

**Go**: `t.Parallel()` inside tests, `-p` for package parallelism, `-shuffle=on` to find order dependence, `-json` for timings; `testing.Short()` to gate slow cases from the inner loop only.
