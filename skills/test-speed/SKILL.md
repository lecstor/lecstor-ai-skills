---
name: test-speed
description: >-
  Measure and reduce the wall-clock time of a project's automated tests (unit,
  integration and end-to-end) without reducing what they test. Instruments the
  runners to get deterministic timing data (per-file phase split, import cost,
  worker utilisation, retries, task-graph long poles), ranks levers by
  estimated saving, applies one lever at a time behind a benchmark and a
  coverage-diff gate, and records results in a ledger so later passes start
  from numbers. Ships zero-dependency Node scripts for Vitest, Jest, Playwright,
  JUnit (pytest, Go) and Turborepo output. Use when the user asks to speed up or
  optimise tests, says the test suite or CI is slow, asks why tests take so
  long, or asks for a periodic test-speed pass. Not for deduplicating tests or
  judging their correctness.
license: MIT
metadata:
  author: lecstor
  version: "1.0.0"
---

# Test Speed

Make the tests the team waits on finish sooner, with numbers to show it, and with no loss in what they check.

Scope is speed. Duplicate tests, vacuous assertions and missing coverage are separate passes: note them as follow-ups when you see them, and do not act on them here. A speed change that removes coverage is a coverage change and needs the user's decision.

## Hard rules

- Never skip, delete, `.only`, `.todo`, quarantine, or add retries to a test to save time.
- Never loosen an assertion, widen a timeout, or weaken a timing guard to save time. If the project documents its timing guards, follow that document.
- One lever per change. Measure before and after with `scripts/bench.mjs`. A change that is within noise is reverted and logged as tried.
- The suite is green before the change and after it. A flaky baseline is reported first, not optimised around.
- Coverage is the safety net. Run `scripts/coverage-diff.mjs` for any change that touches tests, test setup, mocks, isolation or source; a non-zero result blocks the change until each lost line is explained and the user accepts it. When the change edited source, pass `--base-ref <commit the before coverage ran on>` so lines are compared by content: code that moved within a file or to another file is then not reported as lost, and lines the change deleted or rewrote are listed as removed (information, not a failure). Without it, lines are compared by number and any moved code shows as a false loss.
- The test count from the runner is the same before and after, unless the change deliberately splits or merges files and the totals still match.
- Follow the repo's branch, commit and CI rules. Do not push or open PRs unless the user asks.

## Scripts

All scripts are read-only on the project (they write only their own output), need Node 18+, and print markdown by default or JSON with `--json`. Reference them by absolute path from the skill directory.

| Script | Purpose |
| --- | --- |
| `scripts/bench.mjs` | Time a command: warm-up, N runs, median and spread, machine load. `--compare a.json b.json` says faster, slower or within noise. |
| `scripts/vitest-timing-reporter.mjs` | Vitest >= 3.2 reporter: per-file environment / prepare / setup / collect / tests time, per-test durations, per-module import self and total time. |
| `scripts/analyze-timings.mjs` | Reads Vitest timings, Vitest/Jest JSON, Playwright JSON, JUnit XML and Turborepo run summaries. Reports parallelism, floor, phase split, slowest files and tests, repeated heavy imports, retries, worker timeline, task long poles, and rule-based findings. `--compare base -- head` diffs two runs. |
| `scripts/coverage-diff.mjs` | Lines and functions covered before and not after (Istanbul JSON, coverage.py JSON, LCOV). Exit 1 on any loss. `--base-ref <git-ref>` compares by line content, so moved code is not a false loss. |
| `scripts/e2e-lint.mjs` | Static scan of e2e specs and Playwright config: fixed sleeps, networkidle, serial mode, raised timeouts, UI logins (including through helper functions), per-test resets, API-only specs, `workers: 1`, retries, trace/video settings. |

Put generated files in a gitignored scratch directory. The reporter writes `.test-speed/` under each runner's working directory by default; add `.test-speed/` to the project's `.gitignore` if it is not there, and delete the directories when the pass is done.

## Workflow

### Step 0: Read the history

1. Find the ledger (`docs/test-speed.md` by default, or wherever the project keeps test docs). If it exists, read the last entry: baseline, levers kept, levers rejected and why, open candidates. Do not retry a rejected lever unless something it depended on changed.
2. Read the project's test documentation and agent instructions (`CLAUDE.md`, `AGENTS.md`, `docs/testing*`). Note decisions that constrain levers, such as a deliberate serial e2e setup, or timing-guard rules.

### Step 1: Inventory and target

1. List each test layer: runner and version, config files, how it is invoked locally (package scripts) and in CI (workflow files), what it needs (database, containers, dev server, browsers).
2. Pick the clock to reduce (see `references/measurement.md`, "Which clock"). Default: the CI job PR authors wait on, plus the local full run. If the user named a layer or a job, use that.
3. If the target is ambiguous and the choice changes which levers apply (for example local inner loop against CI e2e), ask the user once.

### Step 2: Baseline

1. Benchmark the target command: `node <skill>/scripts/bench.mjs --runs 3 --label base --out .test-speed/bench-base.json -- <command>`. Use the project's package scripts as the command.
2. Collect timing data for each layer in scope:
   - Vitest >= 3.2: add `--reporter=default --reporter=<skill>/scripts/vitest-timing-reporter.mjs` to the run. In a monorepo, each package writes `<package>/.test-speed/vitest-timings.json`.
   - Older Vitest and Jest: `--reporter=json` / `--json` with an output file.
   - Playwright: `--reporter=json` with `PLAYWRIGHT_JSON_OUTPUT_NAME`.
   - pytest, Go, others: JUnit XML.
   - Turborepo: add `--summarize` to the test run.
   - CI: per-step timings of the last 10 green runs of the target workflow (`references/measurement.md`, "CI timings").
3. For e2e, also run `node <skill>/scripts/e2e-lint.mjs` from the repo root.
4. Collect a coverage baseline for the layers whose tests you may change (Istanbul JSON for JS runners, `coverage json` for Python, LCOV otherwise). Write it to the scratch directory.
5. Record any red or flaky tests in the baseline and stop to report them if they affect the target.

### Step 3: Analyse and rank

1. Run `node <skill>/scripts/analyze-timings.mjs <files...>` over everything from Step 2.
2. For each finding, look up its levers: `references/unit-integration.md` for unit and integration, `references/e2e.md` for end-to-end.
3. For each candidate, estimate the wall-time saving from the numbers (`references/measurement.md`, "The maths that bounds wall time") and the risk (what could break, what could lose coverage).
4. Rank by estimated saving, then by low risk. Drop candidates whose estimate is below the benchmark noise.
5. Show the user the ranked list with the numbers behind each estimate before making changes, unless they asked for an unattended pass.

### Step 4: Apply one lever at a time

For each candidate, in order:

1. Make the change on a working branch.
2. Run the affected tests; all green.
3. For isolation, pool or parallelism changes, run 3 more times in shuffled order (`--sequence.shuffle --sequence.seed=<n>` in Vitest, `--repeat-each=3` in Playwright, `-shuffle=on` in Go). Any new failure is a shared-state bug: fix it as part of the lever, or revert.
4. Benchmark: `bench.mjs --label <lever> --out .test-speed/bench-<lever>.json -- <same command>`, then `bench.mjs --compare .test-speed/bench-base.json .test-speed/bench-<lever>.json`. Also time the files the lever affects on their own (the files that import a module it removes, or that use the setup it changes), before and after, with the timing reporter: their wall time and summed `collect`/`setup` time. A file that is not on the long tail cannot move the package wall clock however much it improves, and on a noisy machine the package clock cannot resolve a few seconds either.
5. When the lever touched tests, setup, mocks, isolation or source: collect coverage again and run `coverage-diff.mjs <before> <after>`, adding `--base-ref <baseline commit>` when source changed.
6. Keep the change when it has no coverage loss, the same test count, and either:
   - it is faster beyond noise on the target clock and meets the gain gate (at least 5% or 1s, whichever is smaller), or
   - it only removes work (an import, a setup step, a fixture build) without changing what any test asserts, and it cuts the affected files' wall or summed collect/setup time beyond noise and by at least 5%. Summed CPU time matters on CI runners with fewer cores, and the saving reaches the target clock once the long tail is fixed.

   Otherwise revert it and log it as tried, with the numbers. Record which clock the decision used.
7. A kept lever becomes the new baseline for the next one.
8. Commit per lever when the user wants commits, with the before and after medians in the message body.

Stop when the remaining candidates' estimates are below noise, when the user's time box is reached, or when the next lever needs a decision only the user can make (for example removing a deliberate serial setup).

### Step 5: Record

1. Append an entry to the ledger (format in `references/measurement.md`, "Recording"): date, machine or runner, git SHA, target clock, baseline, each lever tried with before, after, coverage result and decision, remaining candidates, and non-speed follow-ups noticed.
2. Where a kept lever changes a config value that carries a rationale comment or a project doc, update that comment or doc in the same change.

### Step 6: Report

Give the user:

- The target clock, the baseline and the result, as medians with run counts and machine load.
- A table of levers: estimated saving, measured before and after, coverage result, kept or rejected.
- The ranked candidates not yet tried, with estimates and what each needs.
- Follow-ups outside speed (duplicate tests, vacuous tests, flaky tests), listed for a separate pass.
- Anything that was not verified (for example a CI-only effect measured only locally).

## Periodic passes

When the user asks for another optimisation pass:

1. Re-run Step 2 on the current tree.
2. Compare against the last ledger entry first. Use `analyze-timings.mjs --compare` when the previous timing files are still available. Anything that got slower since the last pass is the first candidate: a regression is cheaper to fix while its cause is recent.
3. Continue with Step 3 for new candidates.
