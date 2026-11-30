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
 *                          [--base-ref <git-ref> [--head-ref <git-ref>] [--repo <dir>]]
 *
 * Without --base-ref, lines are compared by number. That is exact only when
 * source files did not change between the two runs.
 *
 * With --base-ref (the commit the "before" coverage was collected on), lines
 * are compared by content instead, so code that moved inside a file or to
 * another file is not reported as lost. The before side's source is read with
 * `git cat-file --batch` at <base-ref>; the after side's from --head-ref, or from the
 * working tree when it is omitted. Each covered line is keyed by its trimmed
 * text, counted across all files; a key is lost when it was covered more times
 * before than after and its uncovered count grew by the same amount. A
 * covered key that no longer appears as a statement at all was deleted or
 * rewritten by the change: it is listed as removed and does not fail the run. Function
 * names are compared the same way, without their line numbers. A file whose
 * source cannot be read on both sides (an untracked build output, a deleted
 * file) is compared by line number instead. Very
 * generic lines (`return null;`) can match across files and hide a loss; the
 * per-file covered counts in --json show where to look.
 */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const argv = process.argv.slice(2);
const files = [];
const ignore = [];
let json = false;
let baseRef = null;
let headRef = null;
let repo = process.cwd();
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === "--ignore") ignore.push(argv[++i]);
  else if (argv[i] === "--json") json = true;
  else if (argv[i] === "--base-ref") baseRef = argv[++i];
  else if (argv[i] === "--head-ref") headRef = argv[++i];
  else if (argv[i] === "--repo") repo = path.resolve(argv[++i]);
  else files.push(argv[i]);
}
if (files.length !== 2) {
  process.stderr.write("usage: coverage-diff.mjs <before> <after> [--ignore <substring> ...] [--json]\n");
  process.exit(2);
}

/** @returns Map<relPath, { lines:Set<number>, all:Set<number>, fns:Set<string>, totalLines:number }>
 *  lines = covered statement lines, all = every statement line. */
function load(p) {
  const text = fs.readFileSync(p, "utf8");
  const out = new Map();
  const rel = (f) => (path.isAbsolute(f) ? path.relative(process.cwd(), f) : f);
  const entry = (f) => {
    const k = rel(f);
    if (!out.has(k)) out.set(k, { lines: new Set(), all: new Set(), fns: new Set(), totalLines: 0 });
    return out.get(k);
  };

  if (/^(TN:|SF:)/m.test(text) && !text.trimStart().startsWith("{")) {
    let cur = null;
    for (const line of text.split(/\r?\n/)) {
      if (line.startsWith("SF:")) cur = entry(line.slice(3));
      else if (line.startsWith("DA:") && cur) {
        const [ln, hits] = line.slice(3).split(",");
        cur.totalLines++;
        cur.all.add(Number(ln));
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
      for (const ln of v.executed_lines || []) e.lines.add(ln), e.all.add(ln);
      for (const ln of v.missing_lines || []) e.all.add(ln);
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
      e.all.add(ln);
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

let lost = [];
const removed = [];
let beforeCovered = 0;
let afterCovered = 0;
for (const [f, b] of before.files) if (!skip(f)) beforeCovered += b.lines.size;
for (const [f, a] of after.files) if (!skip(f)) afterCovered += a.lines.size;

/** Line-number comparison for one file. */
function byNumber(f, b, a) {
  const lostLines = [...b.lines].filter((ln) => !a || !a.lines.has(ln)).sort((x, y) => x - y);
  const lostFns = [...b.fns].filter((fn) => !a || !a.fns.has(fn));
  if (!a) return b.lines.size ? { file: f, missingFromAfter: true, lines: lostLines, functions: lostFns } : null;
  return lostLines.length || lostFns.length ? { file: f, lines: lostLines, functions: lostFns } : null;
}

const mode = baseRef ? "content" : "line-number";
if (!baseRef) {
  for (const [f, b] of before.files) {
    if (skip(f)) continue;
    const l = byNumber(f, b, after.files.get(f));
    if (l) lost.push(l);
  }
} else {
  const top = execFileSync("git", ["-C", repo, "rev-parse", "--show-toplevel"], { encoding: "utf8" }).trim();
  const repoPath = (f) => path.relative(top, path.resolve(process.cwd(), f)).split(path.sep).join("/");
  // Read every file at a ref with one `git cat-file --batch` call.
  const readAllAt = (ref, keys) => {
    const out = new Map();
    if (!ref) {
      for (const f of keys) {
        try {
          out.set(f, fs.readFileSync(path.resolve(process.cwd(), f), "utf8").split(/\r?\n/));
        } catch {
          out.set(f, null);
        }
      }
      return out;
    }
    const buf = execFileSync("git", ["-C", top, "cat-file", "--batch"], {
      input: keys.map((f) => `${ref}:${repoPath(f)}\n`).join(""),
      maxBuffer: 1024 * 1024 * 1024,
    });
    let pos = 0;
    for (const f of keys) {
      const nl = buf.indexOf(10, pos);
      const header = buf.toString("utf8", pos, nl);
      pos = nl + 1;
      const m = /^\S+ blob (\d+)$/.exec(header);
      if (!m) {
        out.set(f, null);
        continue;
      }
      const size = Number(m[1]);
      out.set(f, buf.toString("utf8", pos, pos + size).split(/\r?\n/));
      pos += size + 1;
    }
    return out;
  };
  const fnName = (fn) => fn.replace(/@\d+$/, "");
  const key = (src, ln) => (src[ln - 1] ?? "").trim();

  // Content keys covered on each side, counted across all files.
  const count = (m, k) => m.set(k, (m.get(k) || 0) + 1);
  const coveredBefore = new Map();
  const coveredAfter = new Map();
  const fnsBefore = new Map();
  const fnsAfter = new Map();
  const uncoveredBefore = new Map();
  const beforeSrc = readAllAt(baseRef, [...before.files.keys()].filter((f) => !skip(f)));
  const afterSrc = readAllAt(headRef, [...after.files.keys()].filter((f) => !skip(f)));
  // A file present in both reports is compared by content only when its source
  // reads on both sides; otherwise counting one side alone would skew the keys
  // (an untracked build output read from disk but absent at the base ref).
  const fallback = new Set();
  for (const f of before.files.keys()) {
    if (skip(f)) continue;
    const inAfter = after.files.has(f);
    if (!beforeSrc.get(f) || (inAfter && !afterSrc.get(f))) fallback.add(f);
  }
  for (const f of after.files.keys()) {
    if (skip(f)) continue;
    if (!afterSrc.get(f) || (before.files.has(f) && !beforeSrc.get(f))) fallback.add(f);
  }
  for (const [f, b] of before.files) {
    if (skip(f)) continue;
    const src = beforeSrc.get(f);
    if (src && !fallback.has(f)) {
      for (const ln of b.lines) count(coveredBefore, key(src, ln));
      for (const ln of b.all) if (!b.lines.has(ln)) count(uncoveredBefore, key(src, ln));
    }
    for (const fn of b.fns) count(fnsBefore, fnName(fn));
  }
  const uncoveredAfter = new Map();
  for (const [f, a] of after.files) {
    if (skip(f)) continue;
    const src = afterSrc.get(f);
    if (src && !fallback.has(f)) {
      for (const ln of a.lines) count(coveredAfter, key(src, ln));
      for (const ln of a.all) if (!a.lines.has(ln)) count(uncoveredAfter, key(src, ln));
    }
    for (const fn of a.fns) count(fnsAfter, fnName(fn));
  }

  // Hand out each net-lost key to the before-lines that carried it.
  // A net-lost key whose uncovered count grew is lost coverage (an unrelated
  // file that already had the same text uncovered does not count). The rest no longer exists as a statement at all
  // (the change deleted or rewrote that line): reported as removed, not a loss.
  const deficit = new Map();
  const removedLeft = new Map();
  for (const [k, n] of coveredBefore) {
    const d = n - (coveredAfter.get(k) || 0);
    if (d <= 0) continue;
    const l = Math.min(d, Math.max(0, (uncoveredAfter.get(k) || 0) - (uncoveredBefore.get(k) || 0)));
    if (l > 0) deficit.set(k, l);
    if (d - l > 0) removedLeft.set(k, d - l);
  }
  const fnDeficit = new Map();
  for (const [k, n] of fnsBefore) {
    const d = n - (fnsAfter.get(k) || 0);
    if (d > 0) fnDeficit.set(k, d);
  }
  for (const [f, b] of before.files) {
    if (skip(f)) continue;
    const src = beforeSrc.get(f);
    if (!src || fallback.has(f)) {
      const l = byNumber(f, b, after.files.get(f));
      if (l) lost.push({ ...l, comparedBy: "line-number" });
      continue;
    }
    const lostLines = [];
    const removedLines = [];
    for (const ln of [...b.lines].sort((x, y) => x - y)) {
      const k = key(src, ln);
      const d = deficit.get(k) || 0;
      const r = removedLeft.get(k) || 0;
      if (d > 0) {
        lostLines.push(ln);
        deficit.set(k, d - 1);
      } else if (r > 0) {
        removedLines.push(ln);
        removedLeft.set(k, r - 1);
      }
    }
    if (removedLines.length) removed.push({ file: f, lines: removedLines });
    const lostFns = [];
    for (const fn of b.fns) {
      const k = fnName(fn);
      const d = fnDeficit.get(k) || 0;
      if (d > 0) {
        lostFns.push(fn);
        fnDeficit.set(k, d - 1);
      }
    }
    if (lostLines.length || lostFns.length) lost.push({ file: f, lines: lostLines, functions: lostFns });
  }
}

const result = {
  comparedBy: mode,
  baseRef,
  headRef: baseRef ? headRef ?? "working tree" : null,
  before: { path: files[0], format: before.format, files: before.files.size, coveredLines: beforeCovered },
  after: { path: files[1], format: after.format, files: after.files.size, coveredLines: afterCovered },
  lostFiles: lost.length,
  lostLines: lost.reduce((n, l) => n + l.lines.length, 0),
  lost,
  removedLines: removed.reduce((n, l) => n + l.lines.length, 0),
  removed,
};

if (json) process.stdout.write(JSON.stringify(result, null, 2) + "\n");
else {
  let s = `coverage-diff: ${result.before.coveredLines} -> ${result.after.coveredLines} covered lines (${before.format} -> ${after.format}), compared by ${mode}${baseRef ? ` against ${baseRef}` : ""}\n`;
  if (!lost.length) s += "No line or function covered before is uncovered after.\n";
  else {
    s += `[LOST] ${result.lostLines} lines in ${lost.length} files were covered before and are not now:\n`;
    for (const l of lost) {
      s += `  ${l.file}${l.missingFromAfter ? " (absent from the after report)" : ""}${l.comparedBy ? " (source unreadable, by line number)" : ""}: lines ${ranges(l.lines)}`;
      if (l.functions.length) s += `; functions ${l.functions.slice(0, 8).join(", ")}${l.functions.length > 8 ? ", ..." : ""}`;
      s += "\n";
    }
  }
  if (removed.length) {
    s += `[INFO] ${result.removedLines} covered lines no longer exist as statements (deleted or rewritten by the change, not a loss):\n`;
    for (const r of removed) s += `  ${r.file}: lines ${ranges(r.lines)} (in ${baseRef})\n`;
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
