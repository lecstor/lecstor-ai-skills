#!/usr/bin/env node
/**
 * bench.mjs - time a test command the same way every time: warm-up runs that
 * are discarded, then N measured runs, reporting median / min / max / spread and
 * the machine load. A speed claim is the median of the measured runs, never a
 * single reading. Zero dependencies, Node 18+.
 *
 * Usage:
 *   node bench.mjs [--runs 3] [--warmup 1] [--label name] [--out file.json] -- <command ...>
 *
 * Examples:
 *   node bench.mjs --runs 5 -- pnpm test --filter @acme/core
 *   node bench.mjs --label after --out .test-speed/bench-after.json -- pnpm vitest run
 *
 * The command runs through the shell with inherited stdio suppressed (output is
 * kept in memory and printed only if a run fails). A failing run aborts the
 * benchmark: timing a red suite measures the wrong thing.
 *
 * Compare two results:
 *   node bench.mjs --compare before.json after.json
 */

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const argv = process.argv.slice(2);
const opts = { runs: 3, warmup: 1, label: "", out: "", compare: null };
let cmd = [];
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === "--") {
    cmd = argv.slice(i + 1);
    break;
  }
  if (a === "--runs") opts.runs = Number(argv[++i]);
  else if (a === "--warmup") opts.warmup = Number(argv[++i]);
  else if (a === "--label") opts.label = argv[++i];
  else if (a === "--out") opts.out = argv[++i];
  else if (a === "--compare") opts.compare = [argv[++i], argv[++i]];
  else {
    process.stderr.write(`unknown argument ${a}\n`);
    process.exit(1);
  }
}

if (opts.compare) {
  const [a, b] = opts.compare.map((p) => JSON.parse(fs.readFileSync(p, "utf8")));
  const delta = b.medianMs - a.medianMs;
  const rel = delta / a.medianMs;
  // A change is only real when it is bigger than the run-to-run spread of
  // both sides; otherwise it is reported as noise.
  const noise = Math.max(a.maxMs - a.minMs, b.maxMs - b.minMs);
  const verdict = Math.abs(delta) <= noise ? "within noise" : delta < 0 ? "faster" : "slower";
  const line = `${a.label || "before"} ${fmt(a.medianMs)} -> ${b.label || "after"} ${fmt(b.medianMs)}: ${delta < 0 ? "-" : "+"}${fmt(Math.abs(delta))} (${(rel * 100).toFixed(1)}%), spread ${fmt(noise)}, ${verdict}`;
  process.stdout.write(line + "\n");
  if (a.command !== b.command) process.stdout.write(`[NOTE] commands differ (expected when the change is a flag; otherwise check you timed the same thing):\n  ${a.command}\n  ${b.command}\n`);
  if (a.cwd !== b.cwd) process.stdout.write(`[WARN] runs were made from different directories: ${a.cwd} vs ${b.cwd}\n`);
  if (Math.abs((a.machine?.loadAvg1m ?? 0) - (b.machine?.loadAvg1m ?? 0)) > a.machine?.cpus / 2)
    process.stdout.write(`[WARN] machine load differed a lot between the runs (${a.machine.loadAvg1m} vs ${b.machine.loadAvg1m}); re-run both on a quiet machine.\n`);
  process.exit(0);
}

if (!cmd.length) {
  process.stderr.write("usage: bench.mjs [--runs N] [--warmup N] [--label L] [--out F] -- <command ...>\n");
  process.exit(1);
}

const command = cmd.join(" ");
const samples = [];
const loads = [];
for (let i = 0; i < opts.warmup + opts.runs; i++) {
  const warm = i < opts.warmup;
  loads.push(os.loadavg()[0]);
  const t0 = performance.now();
  const res = spawnSync(command, { shell: true, encoding: "utf8", maxBuffer: 256 * 1024 * 1024, env: process.env });
  const elapsed = performance.now() - t0;
  if (res.status !== 0) {
    process.stderr.write(res.stdout?.slice(-4000) || "");
    process.stderr.write(res.stderr?.slice(-4000) || "");
    process.stderr.write(`\nbench: run ${i + 1} exited ${res.status}; aborting (a red run is not a timing).\n`);
    process.exit(2);
  }
  process.stderr.write(`${warm ? "warm-up" : `run ${i + 1 - opts.warmup}/${opts.runs}`}: ${fmt(elapsed)}\n`);
  if (!warm) samples.push(elapsed);
}

const sorted = [...samples].sort((a, b) => a - b);
const median = sorted.length % 2 ? sorted[(sorted.length - 1) / 2] : (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2;
const result = {
  schema: "test-speed/bench@1",
  label: opts.label,
  command,
  cwd: process.cwd(),
  at: new Date().toISOString(),
  runs: opts.runs,
  warmup: opts.warmup,
  samplesMs: samples.map((s) => Math.round(s)),
  medianMs: Math.round(median),
  minMs: Math.round(sorted[0]),
  maxMs: Math.round(sorted[sorted.length - 1]),
  spreadPct: Math.round(((sorted[sorted.length - 1] - sorted[0]) / median) * 1000) / 10,
  machine: {
    platform: `${os.platform()}-${os.arch()}`,
    cpuModel: os.cpus()[0]?.model ?? null,
    cpus: typeof os.availableParallelism === "function" ? os.availableParallelism() : os.cpus().length,
    loadAvg1m: Math.round(Math.max(...loads) * 100) / 100,
    node: process.version,
    ci: Boolean(process.env.CI),
  },
};

process.stdout.write(`${opts.label ? opts.label + ": " : ""}median ${fmt(result.medianMs)} (min ${fmt(result.minMs)}, max ${fmt(result.maxMs)}, spread ${result.spreadPct}%, n=${opts.runs}, peak load ${result.machine.loadAvg1m} on ${result.machine.cpus} cpus)\n`);
if (result.spreadPct > 15) process.stdout.write(`[WARN] spread above 15%: the machine is noisy or the suite is unstable; add runs or quiet the machine before comparing.\n`);
if (result.machine.loadAvg1m > result.machine.cpus * 0.5) process.stdout.write(`[WARN] load average was above half the CPU count during the runs; other work is competing with the suite.\n`);
if (opts.out) {
  fs.mkdirSync(path.dirname(path.resolve(opts.out)), { recursive: true });
  fs.writeFileSync(opts.out, JSON.stringify(result, null, 2));
}

function fmt(ms) {
  return ms >= 1000 ? `${(ms / 1000).toFixed(2)}s` : `${Math.round(ms)}ms`;
}
