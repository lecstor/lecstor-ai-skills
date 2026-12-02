#!/usr/bin/env node
/**
 * analyze-timings.mjs - turn test-run timing output into a ranked, deterministic
 * report: where the wall-clock time goes, what bounds it, and which levers the
 * numbers point at. Zero dependencies, Node 18+. Read-only.
 *
 * Inputs (format auto-detected, several files merge into one report):
 *   - test-speed/vitest-timings@1   (vitest-timing-reporter.mjs, Vitest >= 3.2)
 *   - Vitest `--reporter=json` / Jest `--json` output
 *   - Playwright JSON reporter output (`--reporter=json`, PLAYWRIGHT_JSON_OUTPUT_NAME)
 *   - JUnit XML (pytest --junitxml, go-junit-report, any runner's junit reporter)
 *   - Turborepo run summary (`turbo run test --summarize` -> .turbo/runs/*.json)
 *
 * Usage:
 *   node analyze-timings.mjs <file ...> [--top N] [--workers N] [--json]
 *   node analyze-timings.mjs --compare <base ...> -- <head ...> [--json]
 *
 * --workers overrides the worker count used for the parallelism maths when the
 * input does not record it (JUnit, Jest).
 */

import fs from "node:fs";
import path from "node:path";

// ---------------------------------------------------------------- arguments

const argv = process.argv.slice(2);
const opts = { top: 15, json: false, workers: null, compare: false };
const inputs = [];
const headInputs = [];
let target = inputs;
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === "--top") opts.top = Number(argv[++i]);
  else if (a === "--workers") opts.workers = Number(argv[++i]);
  else if (a === "--json") opts.json = true;
  else if (a === "--compare") opts.compare = true;
  else if (a === "--") target = headInputs;
  else if (a === "-h" || a === "--help") usage(0);
  else target.push(a);
}
if (inputs.length === 0) usage(1);
if (opts.compare && headInputs.length === 0) usage(1);

function usage(code) {
  process.stderr.write(
    "usage: analyze-timings.mjs <file ...> [--top N] [--workers N] [--json]\n" +
      "       analyze-timings.mjs --compare <base ...> -- <head ...> [--json]\n",
  );
  process.exit(code);
}

// ---------------------------------------------------------------- loading

/**
 * Normalised run: { sources[], runner, wallMs, workers, files[], tasks[] }
 * file: { file, project, totalMs, phases|null, tests[], imports[] }
 * test: { name, durationMs, retryMs, retries, flaky, status, workerIndex, startMs }
 */
function loadRun(paths) {
  const run = { sources: [], runners: new Set(), wallMs: 0, workers: null, files: [], tasks: [], notes: [] };
  for (const p of paths) {
    const text = fs.readFileSync(p, "utf8");
    const kind = detect(text);
    run.sources.push({ path: p, kind });
    const part = PARSERS[kind](text, p);
    part.runner && run.runners.add(part.runner);
    // Separate invocations (e.g. per-package runs) are summed for wall time:
    // that is what a serial `pnpm test` would cost. Turbo summaries give the
    // true concurrent makespan for the graph instead.
    if (kind === "turbo") run.turboWallMs = part.wallMs;
    else {
      run.wallMs += part.wallMs || 0;
      run.independentRuns = (run.independentRuns || 0) + 1;
    }
    if (part.workers) run.workers = Math.max(run.workers || 0, part.workers);
    if (part.cpus) run.cpus = Math.max(run.cpus || 0, part.cpus);
    if (typeof part.load === "number") run.peakLoad = Math.max(run.peakLoad || 0, part.load);
    const prefix = paths.length > 1 && part.cwd ? relCwd(part.cwd, paths) : "";
    for (const f of part.files || []) run.files.push({ ...f, file: prefix ? path.join(prefix, f.file) : f.file });
    run.tasks.push(...(part.tasks || []));
    run.notes.push(...(part.notes || []));
  }
  // Several separate runner invocations (one per package): their walls overlap
  // when a task runner ran them concurrently, so the sum is not a wall time.
  // With a turbo summary alongside, use its makespan and the machine's CPU count;
  // without one, report the sum but skip the parallelism maths.
  if (run.independentRuns > 1) {
    if (run.turboWallMs) {
      run.wallMs = run.turboWallMs;
      run.workers = run.cpus || run.workers;
      run.notes.push(`${run.independentRuns} runner invocations merged; wall time is the turbo makespan and workers is the CPU count (${run.workers}).`);
    } else {
      run.skipParallelism = true;
      run.notes.push(`${run.independentRuns} runner invocations merged; wall time is their sum, which overstates a concurrent run. Pass the turbo --summarize file too for parallelism maths.`);
    }
  } else if (!run.wallMs && run.turboWallMs) run.wallMs = run.turboWallMs;
  if (opts.workers) run.workers = opts.workers;
  run.runner = [...run.runners].join("+") || "unknown";
  return run;
}

function relCwd(cwd, _paths) {
  const root = process.cwd();
  const rel = path.relative(root, cwd);
  return rel.startsWith("..") ? path.basename(cwd) : rel;
}

function detect(text) {
  const t = text.trimStart();
  if (t.startsWith("<")) return "junit";
  let j;
  try {
    j = JSON.parse(text);
  } catch {
    throw new Error("input is neither JSON nor XML");
  }
  if (j.schema === "test-speed/vitest-timings@1") return "vitestTimings";
  if (Array.isArray(j.suites) && j.config && j.stats) return "playwright";
  if (Array.isArray(j.tasks) && j.execution) return "turbo";
  if (Array.isArray(j.testResults)) return "jestLike";
  throw new Error("unrecognised JSON timing format");
}

const PARSERS = {
  vitestTimings(text) {
    const j = JSON.parse(text);
    return {
      runner: `vitest ${j.runnerVersion || ""}`.trim(),
      cwd: j.cwd,
      wallMs: j.wallMs,
      cpus: j.machine?.cpus ?? null,
      load: j.machine?.loadAvg1m ?? null,
      workers: typeof j.config?.maxWorkers === "number" ? j.config.maxWorkers : j.machine?.cpus ? Math.max(1, j.machine.cpus - 1) : null,
      notes: [
        `vitest config (${j.cwd ? path.basename(j.cwd) : "run"}): pool=${j.config?.pool} isolate=${j.config?.isolate} maxWorkers=${j.config?.maxWorkers ?? "default"} cpus=${j.machine?.cpus} load1m=${j.machine?.loadAvg1m}`,
      ],
      files: j.files.map((f) => ({
        file: f.file,
        project: f.project || "",
        totalMs: f.totalMs,
        phases: {
          environment: f.environmentMs,
          prepare: f.prepareMs,
          setup: f.setupMs,
          collect: f.collectMs,
          tests: f.testsMs,
        },
        tests: f.tests.map((t) => ({
          name: t.name,
          durationMs: t.durationMs,
          retryMs: 0,
          retries: t.retryCount,
          flaky: t.flaky,
          status: t.state,
        })),
        imports: f.imports || [],
      })),
    };
  },

  jestLike(text) {
    const j = JSON.parse(text);
    const files = j.testResults.map((r) => {
      const start = r.perfStats?.start ?? r.startTime;
      const end = r.perfStats?.end ?? r.endTime;
      const tests = (r.assertionResults || r.testResults || []).map((t) => ({
        name: t.fullName || [...(t.ancestorTitles || []), t.title].join(" > "),
        durationMs: t.duration || 0,
        retryMs: 0,
        retries: Array.isArray(t.retryReasons) ? t.retryReasons.length : 0,
        flaky: false,
        status: t.status,
      }));
      const testSum = tests.reduce((a, t) => a + t.durationMs, 0);
      const total = start && end ? end - start : testSum;
      return {
        file: path.relative(process.cwd(), r.name || r.testFilePath || "?"),
        project: "",
        totalMs: total,
        phases: start && end ? { overhead: Math.max(0, total - testSum), tests: testSum } : null,
        tests,
        imports: [],
      };
    });
    const wallMs = j.startTime && files.length ? Math.max(...j.testResults.map((r) => r.perfStats?.end ?? r.endTime ?? 0)) - j.startTime : 0;
    return { runner: "jest/vitest-json", wallMs: wallMs > 0 ? wallMs : 0, files };
  },

  playwright(text) {
    const j = JSON.parse(text);
    const byFile = new Map();
    const walk = (suite, trail) => {
      for (const spec of suite.specs || []) {
        const file = spec.file || suite.file || "?";
        if (!byFile.has(file)) byFile.set(file, { file, project: "", totalMs: 0, phases: null, tests: [], imports: [] });
        const entry = byFile.get(file);
        for (const t of spec.tests || []) {
          const results = t.results || [];
          const last = results[results.length - 1];
          const all = results.reduce((a, r) => a + (r.duration || 0), 0);
          const lastMs = last?.duration || 0;
          entry.totalMs += all;
          entry.tests.push({
            name: [...trail, spec.title].filter(Boolean).join(" > ") + (t.projectName ? ` [${t.projectName}]` : ""),
            durationMs: lastMs,
            retryMs: all - lastMs,
            retries: Math.max(0, results.length - 1),
            flaky: t.status === "flaky",
            status: t.status,
            workerIndex: last?.parallelIndex ?? last?.workerIndex,
            startMs: last?.startTime ? Date.parse(last.startTime) : undefined,
            attempts: results.map((r) => ({
              worker: r.parallelIndex ?? r.workerIndex,
              startMs: Date.parse(r.startTime),
              durationMs: r.duration || 0,
            })),
          });
        }
      }
      for (const s of suite.suites || []) walk(s, s.title && !s.title.endsWith(".ts") ? [...trail, s.title] : trail);
    };
    for (const s of j.suites) walk(s, []);
    const workers = j.config?.metadata?.actualWorkers || j.config?.workers || null;
    const notes = [
      `playwright config: workers=${j.config?.workers} fullyParallel=${j.config?.fullyParallel ?? "n/a"} retries=${(j.config?.projects || []).map((p) => p.retries).join(",")}`,
    ];
    return { runner: `playwright ${j.config?.version || ""}`.trim(), wallMs: j.stats?.duration || 0, workers, files: [...byFile.values()], notes };
  },

  junit(text) {
    const files = new Map();
    let wallMs = 0;
    const attrs = (s) => Object.fromEntries([...s.matchAll(/([\w:.-]+)="([^"]*)"/g)].map((m) => [m[1], decode(m[2])]));
    const root = text.match(/<testsuites\b([^>]*)>/);
    if (root) wallMs = Number(attrs(root[1]).time || 0) * 1000;
    let suiteName = "";
    let suiteFile = "";
    const re = /<testsuite\b([^>]*?)\/?>|<testcase\b([^>]*?)(\/>|>([\s\S]*?)<\/testcase>)/g;
    let m;
    while ((m = re.exec(text))) {
      if (m[1] !== undefined) {
        const a = attrs(m[1]);
        suiteName = a.name || "";
        suiteFile = a.file || a.filepath || "";
        if (!root) wallMs += Number(a.time || 0) * 1000;
        continue;
      }
      const a = attrs(m[2]);
      const body = m[4] || "";
      const file = a.file || suiteFile || a.classname || suiteName || "?";
      if (!files.has(file)) files.set(file, { file, project: "", totalMs: 0, phases: null, tests: [], imports: [] });
      const e = files.get(file);
      const ms = Number(a.time || 0) * 1000;
      e.totalMs += ms;
      e.tests.push({
        name: a.classname && a.classname !== file ? `${a.classname} > ${a.name}` : a.name,
        durationMs: ms,
        retryMs: 0,
        retries: (body.match(/<(flakyFailure|rerunFailure)\b/g) || []).length,
        flaky: /<flakyFailure\b/.test(body),
        status: /<(failure|error)\b/.test(body) ? "failed" : /<skipped\b/.test(body) ? "skipped" : "passed",
      });
    }
    return {
      runner: "junit",
      wallMs,
      files: [...files.values()],
      notes: ["JUnit has no per-file phase split or worker count; pass --workers N for the parallelism maths."],
    };
  },

  turbo(text) {
    const j = JSON.parse(text);
    const tasks = j.tasks.map((t) => ({
      id: t.taskId,
      startMs: t.execution?.startTime ?? 0,
      endMs: t.execution?.endTime ?? 0,
      durationMs: (t.execution?.endTime ?? 0) - (t.execution?.startTime ?? 0),
      cache: t.cache?.status ?? (t.cacheState?.local ? "HIT" : "MISS"),
      exitCode: t.execution?.exitCode ?? null,
      deps: t.dependencies || [],
    }));
    const wallMs = (j.execution?.endTime ?? 0) - (j.execution?.startTime ?? 0);
    const failed = tasks.filter((t) => t.exitCode);
    const notes = failed.length ? [`[WARN] ${failed.length} turbo task(s) failed (${failed.map((t) => t.id).join(", ")}): a failing package's time is not a timing of its suite.`] : [];
    return { runner: "turbo", wallMs, files: [], tasks, notes };
  },
};

function decode(s) {
  return s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");
}

// ---------------------------------------------------------------- analysis

function analyse(run) {
  const files = run.files.filter((f) => f.tests.length || f.totalMs);
  const tests = files.flatMap((f) => f.tests.map((t) => ({ ...t, file: f.file })));
  const sumFileMs = sum(files.map((f) => f.totalMs));
  const workers = run.workers || null;
  const wall = run.wallMs || null;

  const out = {
    runner: run.runner,
    sources: run.sources,
    notes: run.notes,
    counts: { files: files.length, tests: tests.length, failed: tests.filter((t) => /fail|unexpected|timedOut/.test(t.status)).length },
    wallMs: r(wall),
    sumFileMs: r(sumFileMs),
    workers,
    findings: [],
  };

  if (run.peakLoad && run.cpus) {
    out.peakLoad = { load: run.peakLoad, cpus: run.cpus };
    if (run.peakLoad > 2 * run.cpus) {
      out.findings.push({
        id: "oversubscribed",
        severity: "high",
        text: `Load average reached ${run.peakLoad} on ${run.cpus} CPUs. Either other work shared the machine (re-measure on a quiet one) or the suite runs more processes than cores, e.g. a task runner starting several packages at once, each with a full worker pool. Per-file timings from this run are inflated, and the fix may be fewer concurrent processes rather than faster tests.`,
      });
    }
  }

  // Parallelism: how much of the available worker capacity the run used.
  if (wall && sumFileMs && !run.skipParallelism) {
    out.effectiveParallelism = r(sumFileMs / wall, 2);
    if (workers) out.utilisation = r(sumFileMs / (wall * workers), 2);
    const longest = Math.max(...files.map((f) => f.totalMs));
    const idealFloor = workers ? Math.max(longest, sumFileMs / workers) : longest;
    out.floorMs = r(idealFloor);
    out.longestFileMs = r(longest);
    if (workers && longest > sumFileMs / workers) {
      out.findings.push({
        id: "long-pole-file",
        severity: "high",
        text: `The slowest file (${ms(longest)}) is longer than an even share of the work (${ms(sumFileMs / workers)} = sum / ${workers} workers). Wall time cannot drop below it at file-level parallelism: split it, or parallelise inside it.`,
      });
    }
    if (out.utilisation !== undefined && out.utilisation > 1) {
      out.findings.push({
        id: "contended",
        severity: "medium",
        text: `Summed file time is ${pct(out.utilisation)} of the available core time: files were time-sharing CPUs, so per-file timings include waiting for a core. Compare files within this run, not against a quieter run.`,
      });
    }
    if (out.utilisation !== undefined && out.utilisation < 0.6) {
      out.findings.push({
        id: "low-utilisation",
        severity: "high",
        text: `Workers were busy ${pct(out.utilisation)} of the wall time. Look for a serial phase (global setup, a serial project, a long tail of one big file, or workers capped below the CPU count).`,
      });
    }
  }

  // Phase split (vitest-timings / jest perfStats).
  const phased = files.filter((f) => f.phases);
  if (phased.length) {
    const totals = {};
    for (const f of phased) for (const [k, v] of Object.entries(f.phases)) totals[k] = (totals[k] || 0) + (v || 0);
    const all = sum(Object.values(totals));
    out.phases = Object.fromEntries(Object.entries(totals).map(([k, v]) => [k, { ms: r(v), share: r(v / all, 3) }]));
    const testsShare = (totals.tests || 0) / all;
    if (all && testsShare < 0.5) {
      out.findings.push({
        id: "overhead-bound",
        severity: "high",
        text: `Only ${pct(testsShare)} of summed file time is test bodies; the rest is per-file overhead (${Object.entries(totals)
          .filter(([k]) => k !== "tests")
          .sort((a, b) => b[1] - a[1])
          .map(([k, v]) => `${k} ${ms(v)}`)
          .join(", ")}). Levers: fewer/cheaper imports per file, environment per file only where needed, isolation/pool settings, merging tiny files.`,
      });
    }
    out.overheadFiles = phased
      .map((f) => ({ file: f.file, totalMs: r(f.totalMs), overheadMs: r(f.totalMs - (f.phases.tests || 0)), testsMs: r(f.phases.tests || 0) }))
      .filter((f) => f.overheadMs > f.testsMs)
      .sort((a, b) => b.overheadMs - a.overheadMs)
      .slice(0, opts.top);
  }

  out.slowFiles = [...files]
    .sort((a, b) => b.totalMs - a.totalMs)
    .slice(0, opts.top)
    .map((f) => ({ file: f.file, totalMs: r(f.totalMs), tests: f.tests.length, share: sumFileMs ? r(f.totalMs / sumFileMs, 3) : null }));

  out.slowTests = [...tests]
    .sort((a, b) => b.durationMs - a.durationMs)
    .slice(0, opts.top)
    .map((t) => ({ file: t.file, name: t.name, durationMs: r(t.durationMs) }));

  // Pareto: how few files make up 50% / 80% of the time.
  if (sumFileMs) {
    const sorted = files.map((f) => f.totalMs).sort((a, b) => b - a);
    let acc = 0;
    const at = {};
    sorted.forEach((v, i) => {
      acc += v;
      for (const p of [0.5, 0.8]) if (!at[p] && acc >= p * sumFileMs) at[p] = i + 1;
    });
    out.pareto = { filesFor50pct: at[0.5], filesFor80pct: at[0.8], ofFiles: files.length };
  }

  // Imports shared across files (vitest-timings only): the per-file import cost
  // multiplied by isolation is often the biggest single lever.
  const imp = new Map();
  for (const f of files)
    for (const i of f.imports || []) {
      const e = imp.get(i.id) || { id: i.id, files: 0, selfMs: 0, totalMs: 0 };
      e.files++;
      e.selfMs += i.selfMs;
      e.totalMs += i.totalMs;
      imp.set(i.id, e);
    }
  if (imp.size) {
    const cwd = process.cwd() + path.sep;
    out.heavyImports = [...imp.values()]
      .sort((a, b) => b.selfMs - a.selfMs)
      .slice(0, opts.top)
      .map((e) => ({ module: e.id.startsWith(cwd) ? e.id.slice(cwd.length) : e.id, files: e.files, sumSelfMs: r(e.selfMs), meanSelfMs: r(e.selfMs / e.files) }));
    const top = out.heavyImports[0];
    if (top && top.files > 1 && top.sumSelfMs > 0.05 * sumFileMs) {
      out.findings.push({
        id: "repeated-import",
        severity: "high",
        text: `${top.module} costs ${ms(top.meanSelfMs)} of self time per file and is re-evaluated in ${top.files} files (${ms(top.sumSelfMs)} summed, ${pct(top.sumSelfMs / sumFileMs)} of file time). Levers: lazy-load it, stub it where tests do not need it, or stop re-evaluating it per file (isolate:false / a shared worker cache).`,
      });
    }
  }

  // Retries and flakiness: time that bought nothing on a green run.
  const retryMs = sum(tests.map((t) => t.retryMs || 0));
  const retried = tests.filter((t) => t.retries > 0);
  if (retried.length) {
    out.retries = { tests: retried.length, retryMs: r(retryMs), flaky: tests.filter((t) => t.flaky).length, list: retried.slice(0, opts.top).map((t) => ({ file: t.file, name: t.name, retries: t.retries, retryMs: r(t.retryMs || 0) })) };
    out.findings.push({ id: "retries", severity: "medium", text: `${retried.length} tests were retried${retryMs ? `, costing ${ms(retryMs)}` : ""}. Each retry is wall time plus a flake to fix.` });
  }

  // Worker timeline (Playwright): busy time per worker and the idle tail.
  const attempts = tests.flatMap((t) => (t.attempts || []).filter((a) => Number.isFinite(a.startMs)));
  if (attempts.length) {
    const t0 = Math.min(...attempts.map((a) => a.startMs));
    const tEnd = Math.max(...attempts.map((a) => a.startMs + a.durationMs));
    const byWorker = new Map();
    for (const a of attempts) {
      const w = byWorker.get(a.worker) || { worker: a.worker, busyMs: 0, lastEndMs: 0, tests: 0 };
      w.busyMs += a.durationMs;
      w.tests++;
      w.lastEndMs = Math.max(w.lastEndMs, a.startMs + a.durationMs - t0);
      byWorker.set(a.worker, w);
    }
    const span = tEnd - t0;
    out.workerTimeline = {
      testSpanMs: r(span),
      outsideTestsMs: wall ? r(wall - span) : null,
      workers: [...byWorker.values()].sort((a, b) => a.worker - b.worker).map((w) => ({ ...w, busyMs: r(w.busyMs), lastEndMs: r(w.lastEndMs), busyShare: r(w.busyMs / span, 2) })),
    };
    if (byWorker.size === 1 && files.length > 1) {
      out.findings.push({ id: "single-worker", severity: "high", text: `All ${tests.length} tests ran on one worker. If that is deliberate (shared state), the fix is per-worker or per-test data isolation, which unlocks workers = CPU count.` });
    }
    if (wall && wall - span > 0.15 * wall) {
      out.findings.push({ id: "outside-tests", severity: "medium", text: `${ms(wall - span)} of the ${ms(wall)} run happened before the first or after the last test (global setup, web server boot, teardown, report writing).` });
    }
  }

  // Turbo task graph.
  if (run.tasks.length) {
    const tasks = run.tasks.filter((t) => t.durationMs > 0).sort((a, b) => b.durationMs - a.durationMs);
    out.turbo = { makespanMs: r(run.wallMs), tasks: tasks.slice(0, opts.top).map((t) => ({ id: t.id, durationMs: r(t.durationMs), cache: t.cache, exitCode: t.exitCode })) };
    // A long pole: one task spans most of the graph AND is at least twice the
    // next-longest, so the others finish and wait for it.
    const [longest, second] = tasks;
    if (longest && run.wallMs && longest.durationMs > 0.8 * run.wallMs && (!second || longest.durationMs >= 2 * second.durationMs)) {
      out.findings.push({ id: "turbo-long-pole", severity: "high", text: `${longest.id} takes ${ms(longest.durationMs)} of a ${ms(run.wallMs)} graph: the run is bound by that one package. Speed it up or split it; adding concurrency elsewhere will not help.` });
    }
  }

  return out;
}

// ---------------------------------------------------------------- compare

function compare(base, head) {
  const b = new Map(base.files.map((f) => [f.file, f]));
  const h = new Map(head.files.map((f) => [f.file, f]));
  const rows = [];
  for (const key of new Set([...b.keys(), ...h.keys()])) {
    const bf = b.get(key);
    const hf = h.get(key);
    const before = bf?.totalMs ?? null;
    const after = hf?.totalMs ?? null;
    rows.push({ file: key, beforeMs: r(before), afterMs: r(after), deltaMs: before !== null && after !== null ? r(after - before) : null, status: !bf ? "added" : !hf ? "removed" : "both" });
  }
  // Noise floor: a per-file change smaller than max(5%, 50ms) is treated as noise.
  const significant = rows.filter((x) => x.status !== "both" || Math.abs(x.deltaMs) > Math.max(50, 0.05 * Math.max(x.beforeMs, x.afterMs)));
  const testCount = (run) => run.files.reduce((a, f) => a + f.tests.length, 0);
  return {
    wall: { beforeMs: r(base.wallMs), afterMs: r(head.wallMs), deltaMs: r(head.wallMs - base.wallMs), deltaPct: base.wallMs ? r((head.wallMs - base.wallMs) / base.wallMs, 3) : null },
    sumFile: { beforeMs: r(sum(base.files.map((f) => f.totalMs))), afterMs: r(sum(head.files.map((f) => f.totalMs))) },
    tests: { before: testCount(base), after: testCount(head) },
    files: { before: base.files.length, after: head.files.length },
    changed: significant.sort((a, b2) => (a.deltaMs ?? 0) - (b2.deltaMs ?? 0)).slice(0, opts.top * 2),
    warning: testCount(head) < testCount(base) ? `head ran ${testCount(base) - testCount(head)} fewer tests than base: confirm nothing was skipped or deleted to get the speed-up.` : null,
  };
}

// ---------------------------------------------------------------- output

function sum(a) {
  return a.reduce((x, y) => x + (y || 0), 0);
}
function r(n, d = 1) {
  if (n === null || n === undefined || !Number.isFinite(n)) return n ?? null;
  const f = 10 ** d;
  return Math.round(n * f) / f;
}
function ms(n) {
  return n >= 10000 ? `${(n / 1000).toFixed(1)}s` : n >= 1000 ? `${(n / 1000).toFixed(2)}s` : `${Math.round(n)}ms`;
}
function pct(x) {
  return `${Math.round(x * 100)}%`;
}
function table(rows, cols) {
  if (!rows?.length) return "_none_\n";
  const head = `| ${cols.map((c) => c[0]).join(" | ")} |\n| ${cols.map(() => "---").join(" | ")} |\n`;
  return head + rows.map((row) => `| ${cols.map((c) => String(c[1](row)).replace(/\|/g, "\\|")).join(" | ")} |`).join("\n") + "\n";
}

function renderReport(a) {
  let s = `# Test timing report\n\n`;
  s += `Runner: ${a.runner}. Sources: ${a.sources.map((x) => `${x.path} (${x.kind})`).join(", ")}\n\n`;
  s += `- Files: ${a.counts.files}, tests: ${a.counts.tests}, failed: ${a.counts.failed}\n`;
  if (a.wallMs) s += `- Wall time: ${ms(a.wallMs)}; summed file time: ${ms(a.sumFileMs)}; workers: ${a.workers ?? "unknown"}\n`;
  if (a.peakLoad) s += `- Peak 1-minute load average recorded: ${a.peakLoad.load} on ${a.peakLoad.cpus} cpus\n`;
  if (a.effectiveParallelism) s += `- Effective parallelism: ${a.effectiveParallelism}x${a.utilisation !== undefined ? ` (utilisation ${pct(a.utilisation)})` : ""}; floor at this worker count: ${ms(a.floorMs)}\n`;
  if (a.pareto) s += `- ${a.pareto.filesFor50pct} of ${a.pareto.ofFiles} files account for 50% of file time; ${a.pareto.filesFor80pct} for 80%\n`;
  for (const n of a.notes) s += `- ${n}\n`;
  s += `\n## Findings\n\n`;
  s += a.findings.length ? a.findings.map((f) => `- [${f.severity.toUpperCase()}] ${f.id}: ${f.text}`).join("\n") + "\n" : "_no rule fired_\n";
  if (a.phases) {
    s += `\n## Phase split (summed across files)\n\n`;
    s += table(Object.entries(a.phases), [["phase", (x) => x[0]], ["time", (x) => ms(x[1].ms)], ["share", (x) => pct(x[1].share)]]);
  }
  if (a.counts.files) s += `\n## Slowest files\n\n` + table(a.slowFiles, [["file", (x) => x.file], ["time", (x) => ms(x.totalMs)], ["tests", (x) => x.tests], ["share", (x) => (x.share === null ? "" : pct(x.share))]]);
  if (a.overheadFiles?.length) s += `\n## Files where overhead exceeds test time\n\n` + table(a.overheadFiles, [["file", (x) => x.file], ["overhead", (x) => ms(x.overheadMs)], ["tests", (x) => ms(x.testsMs)]]);
  if (a.heavyImports?.length) s += `\n## Heaviest imports (self time summed over files)\n\n` + table(a.heavyImports, [["module", (x) => x.module], ["files", (x) => x.files], ["sum self", (x) => ms(x.sumSelfMs)], ["mean self", (x) => ms(x.meanSelfMs)]]);
  if (a.counts.tests) s += `\n## Slowest tests\n\n` + table(a.slowTests, [["file", (x) => x.file], ["test", (x) => x.name], ["time", (x) => ms(x.durationMs)]]);
  if (a.retries) s += `\n## Retries\n\n` + table(a.retries.list, [["file", (x) => x.file], ["test", (x) => x.name], ["retries", (x) => x.retries], ["retry time", (x) => ms(x.retryMs)]]);
  if (a.workerTimeline) s += `\n## Worker timeline\n\nTest span ${ms(a.workerTimeline.testSpanMs)}${a.workerTimeline.outsideTestsMs !== null ? `, outside tests ${ms(a.workerTimeline.outsideTestsMs)}` : ""}\n\n` + table(a.workerTimeline.workers, [["worker", (x) => x.worker], ["tests", (x) => x.tests], ["busy", (x) => ms(x.busyMs)], ["busy share", (x) => pct(x.busyShare)], ["last end", (x) => ms(x.lastEndMs)]]);
  if (a.turbo) s += `\n## Turbo tasks (makespan ${ms(a.turbo.makespanMs)})\n\n` + table(a.turbo.tasks, [["task", (x) => x.id], ["time", (x) => ms(x.durationMs)], ["cache", (x) => x.cache], ["exit", (x) => x.exitCode ?? ""]]);
  return s;
}

function renderCompare(c) {
  let s = `# Timing comparison\n\n`;
  s += `- Wall: ${ms(c.wall.beforeMs)} -> ${ms(c.wall.afterMs)} (${c.wall.deltaMs >= 0 ? "+" : ""}${ms(Math.abs(c.wall.deltaMs)).replace(/^/, c.wall.deltaMs < 0 ? "-" : "")}${c.wall.deltaPct !== null ? `, ${c.wall.deltaPct >= 0 ? "+" : ""}${pct(c.wall.deltaPct)}` : ""})\n`;
  s += `- Summed file time: ${ms(c.sumFile.beforeMs)} -> ${ms(c.sumFile.afterMs)}\n`;
  s += `- Tests: ${c.tests.before} -> ${c.tests.after}; files: ${c.files.before} -> ${c.files.after}\n`;
  if (c.warning) s += `- [WARN] ${c.warning}\n`;
  s += `\nOne run per side is a sample, not a measurement: confirm a wall-time change with bench.mjs (median of several runs) before claiming it.\n`;
  s += `\n## Files that changed beyond noise (max(5%, 50ms))\n\n` + table(c.changed, [["file", (x) => x.file], ["before", (x) => (x.beforeMs === null ? "-" : ms(x.beforeMs))], ["after", (x) => (x.afterMs === null ? "-" : ms(x.afterMs))], ["delta", (x) => (x.deltaMs === null ? x.status : `${x.deltaMs > 0 ? "+" : "-"}${ms(Math.abs(x.deltaMs))}`)]]);
  return s;
}

// ---------------------------------------------------------------- main

try {
  if (opts.compare) {
    const c = compare(loadRun(inputs), loadRun(headInputs));
    process.stdout.write(opts.json ? JSON.stringify(c, null, 2) + "\n" : renderCompare(c));
  } else {
    const a = analyse(loadRun(inputs));
    process.stdout.write(opts.json ? JSON.stringify(a, null, 2) + "\n" : renderReport(a));
  }
} catch (e) {
  process.stderr.write(`analyze-timings: ${e.message}\n`);
  process.exit(2);
}
