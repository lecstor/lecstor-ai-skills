/**
 * vitest-timing-reporter.mjs - a Vitest reporter that writes per-file phase
 * timings, per-test durations and per-module import costs as JSON, so the
 * test-speed analysis reads numbers instead of guessing them.
 *
 * Requires Vitest >= 3.2 (the TestModule.diagnostic() reporter API). For older
 * Vitest use `--reporter=json` (per-test durations only) or `--reporter=junit`;
 * analyze-timings.mjs reads both.
 *
 * Usage (no config change needed; pass an absolute path):
 *   vitest run --reporter=default --reporter=/abs/path/vitest-timing-reporter.mjs
 *
 * Output: $TEST_SPEED_OUT, default <cwd>/.test-speed/vitest-timings.json.
 * In a monorepo each package run writes its own file under its own cwd; point
 * analyze-timings.mjs at all of them.
 *
 * Read-only with respect to the project: it only writes the output file.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const SCHEMA = "test-speed/vitest-timings@1";

export default class TestSpeedTimingReporter {
  constructor(options = {}) {
    this.outFile =
      options.outFile ||
      process.env.TEST_SPEED_OUT ||
      path.join(process.cwd(), ".test-speed", "vitest-timings.json");
    this.startedAt = 0;
    this.vitest = undefined;
  }

  onInit(vitest) {
    this.vitest = vitest;
    this.startedAt = performance.now();
  }

  onTestRunEnd(testModules, unhandledErrors, reason) {
    const wallMs = performance.now() - this.startedAt;
    const config = this.vitest?.config ?? {};
    const files = [];

    for (const mod of testModules) {
      const d = safe(() => mod.diagnostic()) ?? {};
      const tests = [];
      for (const t of safe(() => [...mod.children.allTests()]) ?? []) {
        const td = safe(() => t.diagnostic());
        const r = safe(() => t.result());
        tests.push({
          name: t.fullName,
          state: r?.state ?? "unknown",
          durationMs: round(td?.duration),
          retryCount: td?.retryCount ?? 0,
          flaky: Boolean(td?.flaky),
        });
      }

      const imports = Object.entries(d.importDurations ?? {})
        .map(([id, v]) => ({ id, selfMs: round(v.selfTime), totalMs: round(v.totalTime) }))
        .filter((i) => i.totalMs >= 1)
        .sort((a, b) => b.selfMs - a.selfMs)
        .slice(0, 50);

      const phases = {
        environmentMs: round(d.environmentSetupDuration),
        prepareMs: round(d.prepareDuration),
        setupMs: round(d.setupDuration),
        collectMs: round(d.collectDuration),
        testsMs: round(d.duration),
      };
      files.push({
        file: path.relative(process.cwd(), mod.moduleId),
        project: mod.project?.name || "",
        state: safe(() => mod.state()) ?? "unknown",
        ...phases,
        totalMs: round(Object.values(phases).reduce((a, b) => a + (b || 0), 0)),
        heapBytes: d.heap ?? null,
        tests,
        imports,
      });
    }

    const out = {
      schema: SCHEMA,
      runner: "vitest",
      runnerVersion: this.vitest?.version ?? null,
      generatedAt: new Date().toISOString(),
      cwd: process.cwd(),
      reason,
      wallMs: round(wallMs),
      machine: machineInfo(),
      config: {
        pool: config.pool ?? null,
        isolate: config.isolate ?? null,
        maxWorkers: config.maxWorkers ?? null,
        fileParallelism: config.fileParallelism ?? null,
        environment: config.environment ?? null,
      },
      unhandledErrors: unhandledErrors?.length ?? 0,
      files,
    };

    fs.mkdirSync(path.dirname(this.outFile), { recursive: true });
    fs.writeFileSync(this.outFile, JSON.stringify(out, null, 2));
    process.stderr.write(`[test-speed] wrote ${this.outFile} (${files.length} files)\n`);
  }
}

function machineInfo() {
  const cpus = os.cpus();
  return {
    platform: `${os.platform()}-${os.arch()}`,
    cpuModel: cpus[0]?.model ?? null,
    cpus: typeof os.availableParallelism === "function" ? os.availableParallelism() : cpus.length,
    loadAvg1m: round(os.loadavg()[0], 2),
    node: process.version,
    ci: Boolean(process.env.CI),
  };
}

function round(n, digits = 1) {
  if (typeof n !== "number" || !Number.isFinite(n)) return 0;
  const f = 10 ** digits;
  return Math.round(n * f) / f;
}

function safe(fn) {
  try {
    return fn();
  } catch {
    return undefined;
  }
}
