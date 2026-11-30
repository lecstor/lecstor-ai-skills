#!/usr/bin/env node
/**
 * coverage-diff.mjs - the safety net for a test-speed change. Compares coverage
 * from before and after the change and lists every line and function that was
 * covered before and is not covered now. Exit code 1 when anything was lost, so
 * it can gate a change. Zero dependencies, Node 18+. Read-only.
 *
 * Accepted formats (auto-detected, both sides may differ):
 *   - Istanbul JSON  coverage-final.json  (Vitest v8/istanbul with reporter "json",
 *                                         Jest --coverage, nyc, c8)
 *   - coverage.py JSON                    (`coverage json`, pytest-cov --cov-report=json)
 *   - LCOV           lcov.info            (most runners; Go via gcov2lcov, etc.)
 *
 * Usage:
 *   node coverage-diff.mjs <before> <after> [--ignore <substring> ...] [--json]
 *
 * Lines are compared by number, so the comparison is exact only when source
 * files did not change between the two runs. When the speed change also edited
 * source (a lazy import, a cache), re-read the flagged lines by hand: a shifted
 * line shows up as one lost and one gained.
 */

import fs from "node:fs";
import path from "node:path";

const argv = process.argv.slice(2);
const files = [];
const ignore = [];
let json = false;
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === "--ignore") ignore.push(argv[++i]);
  else if (argv[i] === "--json") json = true;
  else files.push(argv[i]);
}
if (files.length !== 2) {
  process.stderr.write("usage: coverage-diff.mjs <before> <after> [--ignore <substring> ...] [--json]\n");
  process.exit(2);
}

/** @returns Map<relPath, { lines:Set<number>, fns:Set<string>, totalLines:number }> */
function load(p) {
  const text = fs.readFileSync(p, "utf8");
  const out = new Map();
  const rel = (f) => (path.isAbsolute(f) ? path.relative(process.cwd(), f) : f);
  const entry = (f) => {
    const k = rel(f);
    if (!out.has(k)) out.set(k, { lines: new Set(), fns: new Set(), totalLines: 0 });
    return out.get(k);
  };

  if (/^(TN:|SF:)/m.test(text) && !text.trimStart().startsWith("{")) {
    let cur = null;
    for (const line of text.split(/\r?\n/)) {
      if (line.startsWith("SF:")) cur = entry(line.slice(3));
      else if (line.startsWith("DA:") && cur) {
        const [ln, hits] = line.slice(3).split(",");
        cur.totalLines++;
        if (Number(hits) > 0) cur.lines.add(Number(ln));
      } else if (line.startsWith("FNDA:") && cur) {
        const [hits, name] = line.slice(5).split(",");
        if (Number(hits) > 0) cur.fns.add(name);
      } else if (line === "end_of_record") cur = null;
    }
    return { format: "lcov", files: out };
  }

  const j = JSON.parse(text);
  if (j.files && j.meta) {
    for (const [f, v] of Object.entries(j.files)) {
      const e = entry(f);
      for (const ln of v.executed_lines || []) e.lines.add(ln);
      e.totalLines = (v.executed_lines?.length || 0) + (v.missing_lines?.length || 0);
      for (const [fn, fv] of Object.entries(v.functions || {})) if ((fv.executed_lines || []).length) e.fns.add(fn);
    }
    return { format: "coverage.py", files: out };
  }

  // Istanbul: { [file]: { statementMap, s, fnMap, f } }
  for (const [f, v] of Object.entries(j)) {
    if (!v || !v.statementMap) continue;
    const e = entry(v.path || f);
    const seen = new Set();
    for (const [id, loc] of Object.entries(v.statementMap)) {
      const ln = loc.start.line;
      if (!seen.has(ln)) {
        seen.add(ln);
        e.totalLines++;
      }
      if (v.s[id] > 0) e.lines.add(ln);
    }
    for (const [id, fn] of Object.entries(v.fnMap || {})) if (v.f[id] > 0) e.fns.add(`${fn.name}@${fn.decl?.start?.line ?? fn.loc?.start?.line}`);
  }
  return { format: "istanbul", files: out };
}

const before = load(files[0]);
const after = load(files[1]);
const skip = (f) => ignore.some((s) => f.includes(s));

const lost = [];
let beforeCovered = 0;
let afterCovered = 0;
for (const [f, b] of before.files) {
  if (skip(f)) continue;
  beforeCovered += b.lines.size;
  const a = after.files.get(f);
  const lostLines = [...b.lines].filter((ln) => !a || !a.lines.has(ln)).sort((x, y) => x - y);
  const lostFns = [...b.fns].filter((fn) => !a || !a.fns.has(fn));
  if (!a) {
    if (b.lines.size) lost.push({ file: f, missingFromAfter: true, lines: lostLines, functions: lostFns });
  } else if (lostLines.length || lostFns.length) lost.push({ file: f, lines: lostLines, functions: lostFns });
}
for (const [f, a] of after.files) if (!skip(f)) afterCovered += a.lines.size;

const result = {
  before: { path: files[0], format: before.format, files: before.files.size, coveredLines: beforeCovered },
  after: { path: files[1], format: after.format, files: after.files.size, coveredLines: afterCovered },
  lostFiles: lost.length,
  lostLines: lost.reduce((n, l) => n + l.lines.length, 0),
  lost,
};

if (json) process.stdout.write(JSON.stringify(result, null, 2) + "\n");
else {
  let s = `coverage-diff: ${result.before.coveredLines} -> ${result.after.coveredLines} covered lines (${before.format} -> ${after.format})\n`;
  if (!lost.length) s += "No line or function covered before is uncovered after.\n";
  else {
    s += `[LOST] ${result.lostLines} lines in ${lost.length} files were covered before and are not now:\n`;
    for (const l of lost) {
      s += `  ${l.file}${l.missingFromAfter ? " (absent from the after report)" : ""}: lines ${ranges(l.lines)}`;
      if (l.functions.length) s += `; functions ${l.functions.slice(0, 8).join(", ")}${l.functions.length > 8 ? ", ..." : ""}`;
      s += "\n";
    }
  }
  process.stdout.write(s);
}
process.exit(lost.length ? 1 : 0);

function ranges(nums) {
  const out = [];
  for (let i = 0; i < nums.length; i++) {
    let j = i;
    while (j + 1 < nums.length && nums[j + 1] === nums[j] + 1) j++;
    out.push(i === j ? `${nums[i]}` : `${nums[i]}-${nums[j]}`);
    i = j;
  }
  return out.length > 20 ? out.slice(0, 20).join(",") + `, ... (${out.length} ranges)` : out.join(",");
}
