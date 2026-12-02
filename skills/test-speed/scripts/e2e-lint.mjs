#!/usr/bin/env node
/**
 * e2e-lint.mjs - static scan of end-to-end specs and config for patterns that
 * cost wall time: fixed sleeps, networkidle waits, serial mode, UI logins,
 * per-test resets, forced single-worker config, expensive trace/video settings.
 * Counts and locations only; it decides nothing. Zero dependencies, Node 18+.
 * Read-only.
 *
 * Usage:
 *   node e2e-lint.mjs [dir-or-file ...] [--config playwright.config.ts] [--json]
 *
 * Defaults: scans ./e2e, ./tests/e2e, ./playwright, ./cypress if present, and
 * reads ./playwright.config.{ts,js,mjs} for config rules.
 *
 * Heuristics are regex-based, so a hit is a place to look, not a verdict: a
 * `waitForTimeout` inside a deliberate rate-limit backoff is legitimate.
 */

import fs from "node:fs";
import path from "node:path";

const argv = process.argv.slice(2);
let json = false;
let configPath = null;
const roots = [];
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === "--json") json = true;
  else if (argv[i] === "--config") configPath = argv[++i];
  else roots.push(argv[i]);
}
if (!roots.length) for (const d of ["e2e", "tests/e2e", "playwright", "cypress"]) if (fs.existsSync(d)) roots.push(d);
if (!configPath) configPath = ["playwright.config.ts", "playwright.config.js", "playwright.config.mjs"].find((p) => fs.existsSync(p)) || null;

const SPEC = /\.(spec|test|cy|e2e)\.(t|j)sx?$|\.setup\.(t|j)s$/;
const SKIP = new Set(["node_modules", ".git", "dist", "build", "test-results", "playwright-report", "blob-report", ".cache"]);

function walk(p, out) {
  const st = fs.statSync(p);
  if (st.isFile()) return void ((SPEC.test(p) || /helpers?|fixtures?|support/.test(p)) && /\.(t|j)sx?$/.test(p) && out.push(p));
  for (const e of fs.readdirSync(p)) if (!SKIP.has(e)) walk(path.join(p, e), out);
}
const allFiles = [];
for (const r of roots) if (fs.existsSync(r)) walk(r, allFiles);

// Each rule: id, what it costs, the lever, and a per-line regex.
const LINE_RULES = [
  { id: "fixed-sleep", re: /\bwaitForTimeout\s*\(|\bcy\.wait\(\s*\d|new Promise\s*\(\s*\(?\w*\)?\s*=>\s*setTimeout|\bsleep\s*\(\s*\d/, cost: "each call is dead wall time on every run, and too short on a slow machine", lever: "wait for the condition: web-first assertions (expect(locator).toBeVisible()), page.waitForResponse, expect.poll" },
  { id: "networkidle", re: /networkidle/, cost: "waits for 500ms of network silence; long-polling, analytics or HMR keep it waiting", lever: "wait for the element or response the test needs; Playwright docs discourage networkidle" },
  { id: "serial-mode", re: /describe\.serial\s*\(|mode\s*:\s*['"]serial['"]/, cost: "tests in the group cannot be spread over workers, and one failure skips the rest", lever: "make each test create its own state so the group can run in parallel" },
  { id: "raised-timeout", re: /\btest\.slow\s*\(|\btest\.setTimeout\s*\(|\bsetTimeout\s*\(\s*\d{5,}/, cost: "marks a test someone already knew was slow", lever: "profile it first: it is a likely long pole" },
  { id: "force-wait-load", re: /waitUntil\s*:\s*['"]load['"]|waitForLoadState\s*\(\s*\)|waitForLoadState\s*\(\s*['"]load['"]/, cost: "waits for every subresource (images, fonts, third-party scripts)", lever: "use domcontentloaded, or wait for the element under test" },
];

const findings = Object.fromEntries([...LINE_RULES.map((r) => r.id), "ui-login", "ui-login-helper-calls", "reset-per-test", "api-only-spec"].map((id) => [id, []]));
let specCount = 0;

// Helper functions that log in (or register) through the UI: split helper
// files at `export` and keep the chunks that navigate to an auth page and type
// a password. Their call sites in specs are counted below.
const UI_AUTH_NAV = /goto\([^)]*(log-?in|sign-?in|sign-?up|register|auth)/i;
const UI_PASSWORD = /fill\([^)]*(password|passwd)|password[^\n]*\)\.fill\(|#password|name=["']?password/i;
const uiLoginHelpers = new Map();
for (const f of allFiles) {
  if (SPEC.test(f)) continue;
  const text = fs.readFileSync(f, "utf8");
  for (const chunk of text.split(/\n(?=export\s)/)) {
    const m = chunk.match(/^export\s+(?:default\s+)?(?:async\s+)?(?:function\s*\*?\s*(\w+)|const\s+(\w+))/);
    const name = m && (m[1] || m[2]);
    if (name && UI_AUTH_NAV.test(chunk) && UI_PASSWORD.test(chunk)) uiLoginHelpers.set(name, f);
  }
}

for (const f of allFiles) {
  const text = fs.readFileSync(f, "utf8");
  const lines = text.split(/\r?\n/);
  const isSpec = SPEC.test(f);
  if (isSpec) specCount++;
  lines.forEach((line, i) => {
    if (/^\s*(\/\/|\*)/.test(line)) return;
    for (const r of LINE_RULES) if (r.re.test(line)) findings[r.id].push({ file: f, line: i + 1, text: line.trim().slice(0, 140) });
  });
  if (!isSpec) continue;

  // UI login: a spec that drives a login page and types a password.
  if (/goto\([^)]*(log-?in|sign-?in|auth)/i.test(text) && /fill\([^)]*(password|passwd)/i.test(text)) {
    const hook = /before(Each|All)\s*\(/.test(text);
    findings["ui-login"].push({ file: f, line: lineOf(lines, /fill\([^)]*(password|passwd)/i), text: hook ? "UI login, inside a hook (paid per test or per file)" : "UI login in a test body" });
  }
  // Calls to UI-login helpers, and whether they sit in a hook.
  if (uiLoginHelpers.size) {
    const callRe = new RegExp(`\\b(${[...uiLoginHelpers.keys()].join("|")})\\s*\\(`);
    let inHook = 0;
    lines.forEach((line, i) => {
      if (/before(Each|All)\s*\(/.test(line)) inHook = 25; // a hook body is usually short
      else if (inHook) inHook--;
      const m = line.match(callRe);
      if (m && !/^\s*(import|export)\b/.test(line)) findings["ui-login-helper-calls"].push({ file: f, line: i + 1, text: `${m[1]}()${inHook ? " in a before hook" : ""}` });
    });
  }
  // Database / state reset in beforeEach.
  const be = text.match(/beforeEach\s*\(([\s\S]{0,600})/);
  if (be && /(reset|truncate|seed|migrate|clean(Db|Database)?)\w*\s*\(/i.test(be[1])) findings["reset-per-test"].push({ file: f, line: lineOf(lines, /beforeEach\s*\(/), text: "state reset/seed in beforeEach" });
  // Playwright spec that never touches a browser fixture.
  if (/@playwright\/test|from ['"][^'"]*fixtures['"]/.test(text) && /\brequest\b/.test(text) && !/\b(page|context|browser)\b/.test(text))
    findings["api-only-spec"].push({ file: f, line: 1, text: "uses only the request fixture" });
}

function lineOf(lines, re) {
  const i = lines.findIndex((l) => re.test(l));
  return i < 0 ? 1 : i + 1;
}

// Config rules.
const config = [];
if (configPath) {
  const c = fs.readFileSync(configPath, "utf8").replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "");
  const add = (id, text) => config.push({ id, file: configPath, text });
  const workers = c.match(/\bworkers\s*:\s*([^,\n]+)/);
  if (workers && /^\s*1\s*$/.test(workers[1])) add("single-worker", "workers: 1 - every test runs serially. This is usually a workaround for shared state; per-test or per-worker data (testInfo.parallelIndex) lets it go back to the CPU count.");
  if (!/fullyParallel\s*:\s*true/.test(c)) add("not-fully-parallel", "fullyParallel is not true: tests in one file share a worker, and sharding is per file, so one big file is a long pole.");
  const retries = c.match(/\bretries\s*:\s*([^,\n]+)/);
  if (retries && !/^\s*0\s*$/.test(retries[1])) add("retries", `retries: ${retries[1].trim()} - each retry re-runs a test at full cost; count how often they fire (analyze-timings.mjs on the JSON report) and fix the flakes.`);
  if (/trace\s*:\s*['"]on['"]/.test(c)) add("trace-always", "trace: 'on' records every test; use 'on-first-retry' or 'retain-on-failure'.");
  if (/video\s*:\s*['"]on['"]/.test(c)) add("video-always", "video: 'on' encodes video for every test; use 'retain-on-failure' or 'off'.");
  if (/webServer/.test(c) && !/reuseExistingServer/.test(c)) add("server-reboot", "webServer without reuseExistingServer boots the app on every local run.");
  const uiLogins = findings["ui-login"].length + findings["ui-login-helper-calls"].length;
  if (!/storageState/.test(c) && uiLogins) add("no-storage-state", `No storageState in config while ${uiLogins} places log in through the UI: log in once in a setup project and reuse the state, or use an API-login fixture that injects cookies (context.addCookies). Specs that test the auth UI itself should keep the UI path.`);
}

const ruleMeta = Object.fromEntries(LINE_RULES.map((r) => [r.id, r]));
Object.assign(ruleMeta, {
  "ui-login": { cost: "a UI login is typically seconds per test", lever: "setup project + storageState, or an API login fixture; keep one or two specs that test the login UI itself" },
  "ui-login-helper-calls": { cost: "every call drives the login or sign-up form in a browser", lever: "replace with a storageState from a setup project, or an API login fixture, except in the specs that test the auth UI" },
  "reset-per-test": { cost: "a reset per test serialises on the database and repeats work", lever: "give each test its own tenant/user/ids (testInfo.testId) instead of wiping shared state" },
  "api-only-spec": { cost: "API checks routed through the e2e stack pay its server boot and serial scheduling", lever: "candidates to move down to integration tests against the handler, or to a separate parallel project" },
});

const result = {
  roots,
  config: configPath,
  specs: specCount,
  filesScanned: allFiles.length,
  rules: Object.entries(findings)
    .filter(([, hits]) => hits.length)
    .map(([id, hits]) => ({ id, count: hits.length, files: new Set(hits.map((h) => h.file)).size, cost: ruleMeta[id].cost, lever: ruleMeta[id].lever, hits }))
    .sort((a, b) => b.count - a.count),
  uiLoginHelpers: Object.fromEntries(uiLoginHelpers),
  configFindings: config,
};

if (json) process.stdout.write(JSON.stringify(result, null, 2) + "\n");
else {
  let s = `# e2e speed lint\n\nScanned ${result.filesScanned} files (${result.specs} specs) under ${roots.join(", ") || "(none)"}; config: ${configPath || "none found"}\n\n`;
  if (uiLoginHelpers.size) s += `UI-login helpers found: ${[...uiLoginHelpers].map(([n, f]) => `${n} (${f})`).join(", ")}\n\n`;
  s += `## Config\n\n${config.length ? config.map((c) => `- [${c.id}] ${c.text}`).join("\n") : "_no config rule fired_"}\n\n## Spec patterns\n\n`;
  if (!result.rules.length) s += "_no pattern found_\n";
  for (const r of result.rules) {
    s += `### ${r.id}: ${r.count} hits in ${r.files} files\n\nCost: ${r.cost}. Lever: ${r.lever}.\n\n`;
    for (const h of r.hits.slice(0, 12)) s += `- ${h.file}:${h.line} \`${h.text.replace(/`/g, "'")}\`\n`;
    if (r.hits.length > 12) s += `- ... ${r.hits.length - 12} more (use --json for all)\n`;
    s += "\n";
  }
  process.stdout.write(s);
}
