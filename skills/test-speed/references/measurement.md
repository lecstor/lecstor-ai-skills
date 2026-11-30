# Measuring test speed

How to get numbers that support a claim. Read before the baseline step.

## Which clock

Name the clock before measuring. They move independently.

| Clock | Who waits on it | How to read it |
| --- | --- | --- |
| Local full run | a developer before pushing | `bench.mjs -- <the project's test command>` |
| Local inner loop | a developer editing one area | `bench.mjs -- <runner> <one file or package>` |
| CI critical path | every PR author | the longest job chain in the workflow, from the CI API |
| E2E job | whoever waits for the e2e gate | Playwright JSON `stats.duration`, plus server boot |

A change that helps one can hurt another. Fewer, bigger CI jobs reduce queue and setup time and lengthen the critical path. More workers help a big local machine and can oversubscribe a 2-vCPU runner.

## Protocol

1. The suite is green before and after. `bench.mjs` aborts on a failing run, because a red run measures the wrong thing.
2. One warm-up run, discarded: it pays transform caches, disk cache and JIT warm-up.
3. At least 3 measured runs; 5 when spread is above 10%. Report the median.
4. Same command, same directory, same machine, same load. `bench.mjs` records load average and CPU count and warns when load exceeds half the CPUs. On a busy machine, note it in the result rather than discarding it.
5. A change is real only when the difference exceeds the run-to-run spread of both sides (`bench.mjs --compare` applies this rule). Otherwise report "within noise".
6. Gate for keeping a change: faster beyond noise, and at least 5% or 1s on the target clock, whichever is smaller. Smaller wins are kept only when they cost nothing in clarity.
7. A change that only removes work (imports, setup, fixtures) is also measured on the files it affects, run on their own. It is kept when their wall or summed collect/setup time drops beyond noise and by at least 5%, even if the target clock cannot resolve it. Example: moving one helper out of a module that eagerly loaded a large dataset cut five files from 5.7s to 2.9s wall and 25.8s to 12.5s summed collect, while the package wall clock (70s, 7s spread on a loaded machine) showed nothing.

## What each runner can emit

| Runner | Per-test | Per-file phases | Imports | Command |
| --- | --- | --- | --- | --- |
| Vitest >= 3.2 | yes | environment, prepare, setup, collect, tests | yes | `--reporter=default --reporter=<abs>/vitest-timing-reporter.mjs` |
| Vitest < 3.2 | yes | no | no | `--reporter=json --outputFile=x.json` |
| Vitest 4.1+ | | | | also `--experimental.importDurations.print` for a console table |
| Jest | yes | start/end only (overhead = total - tests) | no | `--json --outputFile=x.json` |
| Playwright | yes, per attempt, with worker index | no | no | `--reporter=json` with `PLAYWRIGHT_JSON_OUTPUT_NAME=x.json` |
| pytest | yes | no | `python -X importtime` | `--junitxml=x.xml --durations=0` |
| Go | yes | no | no | `go test -json ./... \| go-junit-report` |
| Turborepo | per package task | | | `turbo run test --summarize` -> `.turbo/runs/*.json` |

`analyze-timings.mjs` reads all of these and merges several files into one report.

Turborepo in strict env mode does not pass undeclared env vars to tasks, so `TEST_SPEED_OUT` may not reach the reporter. Leave it unset and collect each package's `.test-speed/vitest-timings.json`, or declare it in `passThroughEnv`.

CPU and heap profiles for one slow file: Vitest `test.execArgv: ['--cpu-prof', '--cpu-prof-dir=prof']` with `fileParallelism: false` (forks pool only; `--prof` does not work with threads). Main-process cost (Vite plugins, globalSetup): `node --cpu-prof ./node_modules/vitest/vitest.mjs --run`. Open `.cpuprofile` files in Chrome DevTools or speedscope.

Coverage conversion cost: `DEBUG=vitest:coverage vitest run --coverage` logs per-file conversion times.

## CI timings

GitHub Actions: list a run's jobs and steps with their `started_at` / `completed_at` (GitHub MCP `actions_get` / `actions_list`, or `gh run view <id> --json jobs`). Take the last 10 green runs of the target workflow and use the median per step; one run is one sample. Separate queue time (created -> started), setup (checkout, install, browser install, build) and test steps: setup is often the larger share on small suites.

## The maths that bounds wall time

For file-level parallelism with W workers:

    wall >= max(longest file, sum of file time / W) + serial phases

- `serial phases`: global setup, web-server boot, build steps, teardown, report merging.
- If the longest file exceeds `sum / W`, adding workers does nothing: split that file or parallelise inside it.
- If utilisation (`sum / (wall * W)`) is low, look for a serial phase or a cap on workers before optimising test bodies.

Estimate a lever's saving before trying it, so the ranking uses numbers:

- Per-file overhead removed: `overhead per file * files / W` (for example a 65ms import in 25 files on 7 workers saves about 0.23s of wall).
- Long pole split in two: `longest - max(longest / 2, sum / W)`.
- E2E from 1 worker to W: roughly `test span * (1 - 1/W)` if tests are independent, minus whatever stays serial.
- Removing a fixed sleep: its duration times how often it runs.

## Recording

Keep a ledger in the project so the next pass starts from numbers. Default location: `docs/test-speed.md` (use the project's docs folder convention). One entry per pass:

```
## 2026-11-30, <machine or CI runner>, <git sha>

Target: CI `check` job critical path. Baseline: 6m40s median of last 10 runs.
Local full run: 4m12s median (5 runs, load 3.1 on 8 cpus).

| Lever | Before | After | Coverage | Decision |
| --- | --- | --- | --- | --- |
| layout-engine: pool threads + isolate false | 3.70s | 2.24s | no loss | kept |
| split break-word.test.ts | 1.43s file | 0.9s file | no loss | rejected: within noise on wall |

Next candidates: ...
Not speed (follow-ups): ...
```

Keep raw timing JSON out of git unless the project wants it: it holds absolute paths and machine detail. A committed ledger plus the slowest-files table is enough to spot regressions on the next pass.
