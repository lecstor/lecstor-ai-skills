#!/usr/bin/env node
/**
 * slop-check.mjs — Lightweight, zero-dependency mechanical audit for common
 * visual, motion, copy, and fake-proof "AI slop" tells in SaaS frontends.
 *
 * Usage:
 *   node slop-check.mjs [path ...] [--json] [--strict]
 *
 * Requires Node 18+. Read-only; never modifies files.
 */

import fs from "node:fs";
import path from "node:path";

const DEFAULT_EXTENSIONS = new Set([
  ".tsx",
  ".jsx",
  ".html",
  ".htm",
  ".vue",
  ".svelte",
  ".astro",
  ".css",
  ".scss",
  ".mdx",
]);

const SKIP_DIRS = new Set([
  "node_modules",
  ".git",
  ".next",
  ".nuxt",
  ".svelte-kit",
  ".astro",
  ".output",
  ".wrangler",
  ".turbo",
  ".cache",
  "dist",
  "build",
  "coverage",
  "vendor",
  "out",
]);

const COPY_EXTENSIONS = new Set([
  ".tsx",
  ".jsx",
  ".html",
  ".htm",
  ".vue",
  ".svelte",
  ".astro",
  ".mdx",
]);

const STYLE_EXTENSIONS = new Set([
  ".tsx",
  ".jsx",
  ".html",
  ".htm",
  ".vue",
  ".svelte",
  ".astro",
  ".css",
  ".scss",
]);

const BANNED_BUZZWORDS = [
  "supercharge",
  "streamline",
  "elevate",
  "empower",
  "revolutionize",
  "orchestrate",
  "unleash",
  "reimagine",
  "reimagined",
  "game-changer",
  "game-changing",
  "next-gen",
  "cutting-edge",
  "world-class",
  "blazing-fast",
  "seamlessly",
  "effortlessly",
  "delve",
  "tapestry",
  "synergy",
  "built for modern teams",
];

const BUZZWORD_REGEX = new RegExp(
  `\\b(${BANNED_BUZZWORDS.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})\\b`,
  "i"
);

const FAKE_PROOF_REGEX =
  /\b(Sarah Chen|Marcus Vance|Alex Rivera|Elena Rostova|Maya Patel|David Kim|John Doe|Jane Doe|Acme Corp|TechCorp|InnovateCo|Lorem ipsum)\b/i;

const BINARY_REVERSAL_REGEX =
  /\b(?:(?:it'?s|this is|we'?re)\s+)?not\s+just\s+[^.!?\n]{2,60}[,;—–.-]\s*(?:it'?s|this is|we'?re|but)\b/i;

const PURPLE_GRADIENT_REGEX =
  /\bfrom-(?:indigo|violet|purple)-\d{3}\b[^\n"']*?\bto-(?:purple|violet|pink|fuchsia|blue|cyan)-\d{3}\b/;

const AI_PURPLE_HEX_REGEX = /#(?:6366f1|8b5cf6|a855f7)\b/i;

const SIDE_TAB_BORDER_REGEX =
  /\bborder-l-[248]\b[^\n"']*?\bborder-(?:indigo|violet|purple|blue|emerald|amber|rose|cyan|teal|primary)-\d{3}\b|border-left\s*:\s*[2-9]px\s+solid\s+(?:var\(--(?:accent|primary|brand)[^)]*\)|#[0-9a-f]{3,6})/i;

const ASPECT_RATIO_CSS_REGEX = /\baspect-ratio\s*:/;
const IMG_HEIGHT_AUTO_REGEX = /\bimg\b[^{]*\{[^}]*height\s*:\s*auto\b/s;

const TRANSITION_ALL_REGEX = /\btransition-all\b|transition\s*:\s*all\b/;

const EASE_IN_REGEX =
  /(?:className|class)\s*=\s*["'`][^"'`]*\bease-in\b(?!-out)|transition-timing-function\s*:\s*ease-in\b(?!-out)/;

const NOISY_IDLE_ANIM_REGEX = /\banimate-(?:bounce|ping)\b/;

const VAGUE_CTA_REGEX =
  />\s*(Get Started(?: Today| Now)?|Learn More|Explore Now|Discover More)\s*</i;

function parseArgs(argv) {
  const targets = [];
  let json = false;
  let strict = false;

  for (const arg of argv) {
    if (arg === "--json") {
      json = true;
    } else if (arg === "--strict") {
      strict = true;
    } else if (arg === "-h" || arg === "--help") {
      console.log(
        "Usage: node slop-check.mjs [path ...] [--json] [--strict]\n\n" +
          "Scans frontend files for mechanical CSS, motion, copy, and fake-proof AI tells."
      );
      process.exit(0);
    } else {
      targets.push(arg);
    }
  }

  return {
    targets: targets.length > 0 ? targets : ["."],
    json,
    strict,
  };
}

function collectFiles(targetPath, out, isExplicit = false) {
  let stat;
  try {
    stat = fs.statSync(targetPath);
  } catch (err) {
    console.error(`Warning: cannot access ${targetPath}: ${err.message}`);
    return;
  }

  if (stat.isFile()) {
    const base = path.basename(targetPath);
    if (base.endsWith(".min.js") || base.endsWith(".min.css") || base.endsWith(".d.ts")) {
      return;
    }
    const ext = path.extname(targetPath).toLowerCase();
    if (isExplicit || DEFAULT_EXTENSIONS.has(ext)) {
      out.push(targetPath);
    }
    return;
  }

  if (stat.isDirectory()) {
    const entries = fs.readdirSync(targetPath, { withFileTypes: true });
    for (const entry of entries) {
      if (SKIP_DIRS.has(entry.name)) continue;
      if (entry.name.startsWith(".") && entry.name !== ".") continue;
      collectFiles(path.join(targetPath, entry.name), out, false);
    }
  }
}

function isCommentLine(trimmed) {
  return (
    trimmed.startsWith("//") ||
    trimmed.startsWith("/*") ||
    trimmed.startsWith("*") ||
    trimmed.startsWith("*/") ||
    trimmed.startsWith("<!--") ||
    trimmed.startsWith("{/*")
  );
}

function isCodeImportOrMetaLine(trimmed) {
  return (
    trimmed.startsWith("import ") ||
    trimmed.startsWith("export type ") ||
    trimmed.startsWith("interface ") ||
    trimmed.startsWith("console.")
  );
}

function isLikelyPlainMarkupText(trimmed) {
  if (!trimmed || trimmed.length < 4) return false;
  // Skip JSX/HTML tag lines, brace expressions, JS statements, and CSS rules
  if (/^[<>{}()[\].@$#;:,]/.test(trimmed)) return false;
  if (
    /^(?:const|let|var|function|return|import|export|type|interface|if|else|for|while|switch|case|default|class|async|await|try|catch|finally|throw|new|break|continue|typeof|void)\b/.test(
      trimmed
    )
  ) {
    return false;
  }
  if (/(?:=>|===|!==|\+=|-=|&&|\|\||;\s*$|\{\s*$|:\s*[^"'\s][^;]*;\s*$)/.test(trimmed)) {
    return false;
  }
  // Skip bare object keys like `className="..."` or `onClick={...}`
  if (/^[a-zA-Z0-9_-]+\s*=/.test(trimmed)) return false;
  if (/^[a-zA-Z0-9_-]+\s*:\s*[^"']/.test(trimmed)) return false;
  // Must contain at least two words (reduces noise on bare identifiers)
  return /[A-Za-z]{2,}\s+[A-Za-z]{2,}/.test(trimmed);
}

function extractVisibleCopyText(line, ext) {
  if (ext === ".mdx") return line;
  const trimmed = line.trim();
  const segments = [];

  // Text between opening and closing tags on the same line: <p>Text</p>
  for (const m of line.matchAll(/>([^<>{}]+)</g)) {
    if (m[1].trim()) segments.push(m[1]);
  }
  // Trailing text after an opening tag on a multi-line element: <p className="...">Text
  const afterOpenTag = line.match(/>\s*([^<>{}]+)$/);
  if (afterOpenTag && /[A-Za-z]{2,}/.test(afterOpenTag[1])) {
    segments.push(afterOpenTag[1]);
  }
  // Leading text before a closing tag on a multi-line element: Text</p>
  const beforeCloseTag = line.match(/^\s*([^<>{}]+)<\//);
  if (beforeCloseTag && /[A-Za-z]{2,}/.test(beforeCloseTag[1])) {
    segments.push(beforeCloseTag[1]);
  }
  // Common UI copy attributes: title="...", placeholder="..."
  for (const m of line.matchAll(
    /\b(?:title|label|placeholder|description|subtitle|headline|alt|aria-label|cta|copy|text)\s*=\s*["'`]([^"'`]+)["'`]/gi
  )) {
    if (m[1].trim()) segments.push(m[1]);
  }
  // Common object-literal copy fields in TSX/JSX data arrays
  for (const m of line.matchAll(
    /\b(?:title|label|heading|subheading|description|subtitle|headline|quote|answer|question|cta|badge|eyebrow|summary|body|author|company|role)\s*:\s*["'`]([^"'`]+)["'`]/gi
  )) {
    if (m[1].trim()) segments.push(m[1]);
  }

  if (segments.length === 0 && isLikelyPlainMarkupText(trimmed)) {
    segments.push(trimmed);
  }

  return segments.join(" ");
}

function scanFile(filePath, cwd) {
  const rel = path.relative(cwd, filePath) || filePath;
  const ext = path.extname(filePath).toLowerCase();
  const content = fs.readFileSync(filePath, "utf8");
  const lines = content.split(/\r?\n/);
  const findings = [];

  const isStyle = STYLE_EXTENSIONS.has(ext);
  const isCopy = COPY_EXTENSIONS.has(ext);

  let usesMotion = false;
  let hasReducedMotion = false;
  let usesCssAspectRatio = false;
  let hasImgHeightAuto = false;

  if (/\bprefers-reduced-motion\b|\bmotion-reduce:/.test(content)) {
    hasReducedMotion = true;
  }
  if (/@keyframes\b|\banimate-|\btransition-|\bframer-motion\b|\bmotion\/react\b/.test(content)) {
    usesMotion = true;
  }
  if (isStyle && ASPECT_RATIO_CSS_REGEX.test(content)) {
    usesCssAspectRatio = true;
  }
  if (isStyle && (IMG_HEIGHT_AUTO_REGEX.test(content) || /\bh-auto\b/.test(content))) {
    hasImgHeightAuto = true;
  }

  let inBlockComment = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const lineNum = i + 1;
    const trimmed = line.trim();

    if (inBlockComment) {
      if (trimmed.includes("*/") || trimmed.includes("-->")) {
        inBlockComment = false;
      }
      continue;
    }
    if (trimmed.startsWith("/*") && !trimmed.includes("*/")) {
      inBlockComment = true;
      continue;
    }
    if (trimmed.startsWith("<!--") && !trimmed.includes("-->")) {
      inBlockComment = true;
      continue;
    }
    if (!trimmed || isCommentLine(trimmed)) continue;

    if (isStyle) {
      if (TRANSITION_ALL_REGEX.test(line)) {
        findings.push({
          severity: "P2",
          category: "motion",
          rule: "no-transition-all",
          file: rel,
          line: lineNum,
          snippet: trimmed.slice(0, 100),
          hint: "Replace transition-all with explicit compositor properties (transform, opacity, color, border-color).",
        });
      }

      if (EASE_IN_REGEX.test(line)) {
        findings.push({
          severity: "P2",
          category: "motion",
          rule: "no-ease-in-entrance",
          file: rel,
          line: lineNum,
          snippet: trimmed.slice(0, 100),
          hint: "Avoid ease-in on UI entrances; prefer ease-out or cubic-bezier(0.22, 1, 0.36, 1).",
        });
      }

      if (NOISY_IDLE_ANIM_REGEX.test(line)) {
        findings.push({
          severity: "P2",
          category: "motion",
          rule: "noisy-idle-animation",
          file: rel,
          line: lineNum,
          snippet: trimmed.slice(0, 100),
          hint: "Avoid decorative animate-bounce/animate-ping loops (often paired with fake LIVE indicators).",
        });
      }

      if (PURPLE_GRADIENT_REGEX.test(line) || AI_PURPLE_HEX_REGEX.test(line)) {
        findings.push({
          severity: "P1",
          category: "visual",
          rule: "ai-purple-gradient",
          file: rel,
          line: lineNum,
          snippet: trimmed.slice(0, 100),
          hint: "Possible default AI indigo/purple palette cliché; verify this matches an intentional brand token.",
        });
      }

      if (SIDE_TAB_BORDER_REGEX.test(line)) {
        findings.push({
          severity: "P2",
          category: "visual",
          rule: "side-tab-accent-border",
          file: rel,
          line: lineNum,
          snippet: trimmed.slice(0, 100),
          hint: "Avoid thick colored border-l stripes on cards; use whitespace, tonal surface shifts, or subtle hairlines.",
        });
      }
    }

    if (isCopy && !isCodeImportOrMetaLine(trimmed)) {
      const visibleCopy = extractVisibleCopyText(line, ext);
      const copyTarget = visibleCopy || (ext === ".mdx" ? line : "");

      if (copyTarget) {
        const buzz = copyTarget.match(BUZZWORD_REGEX);
        if (buzz) {
          findings.push({
            severity: "P1",
            category: "copy",
            rule: "ai-buzzword",
            file: rel,
            line: lineNum,
            snippet: buzz[0],
            hint: `Replace vague AI buzzword "${buzz[0]}" with the concrete capability or outcome.`,
          });
        }

        if (BINARY_REVERSAL_REGEX.test(copyTarget)) {
          findings.push({
            severity: "P1",
            category: "copy",
            rule: "binary-reversal-cadence",
            file: rel,
            line: lineNum,
            snippet: copyTarget.trim().slice(0, 100),
            hint: 'Rewrite "Not just X, it\'s Y" AI cadence into one direct statement.',
          });
        }

        if (copyTarget.includes("—") || /&mdash;/i.test(copyTarget)) {
          findings.push({
            severity: "P2",
            category: "copy",
            rule: "em-dash-in-copy",
            file: rel,
            line: lineNum,
            snippet: copyTarget.trim().slice(0, 100),
            hint: "Consider replacing em-dash in UI copy with a period, comma, or colon.",
          });
        }

        const fake = copyTarget.match(FAKE_PROOF_REGEX);
        if (fake) {
          findings.push({
            severity: "P0",
            category: "trust",
            rule: "placeholder-or-fake-proof",
            file: rel,
            line: lineNum,
            snippet: fake[0],
            hint: `Remove synthetic persona/placeholder "${fake[0]}". Use real output proof or real customer quotes only.`,
          });
        }
      }

      const vagueCta = line.match(VAGUE_CTA_REGEX);
      if (vagueCta) {
        findings.push({
          severity: "P3",
          category: "copy",
          rule: "vague-cta-label",
          file: rel,
          line: lineNum,
          snippet: vagueCta[1],
          hint: `Consider replacing "${vagueCta[1]}" with a concrete action verb naming the next step.`,
        });
      }
    }
  }

  return { findings, usesMotion, hasReducedMotion, usesCssAspectRatio, hasImgHeightAuto };
}

function main() {
  const { targets, json, strict } = parseArgs(process.argv.slice(2));
  const cwd = process.cwd();
  const files = [];

  for (const target of targets) {
    collectFiles(path.resolve(cwd, target), files, true);
  }

  const allFindings = [];
  let anyMotion = false;
  let anyReducedMotion = false;
  let anyCssAspectRatio = false;
  let anyImgHeightAuto = false;

  for (const file of files) {
    const res = scanFile(file, cwd);
    allFindings.push(...res.findings);
    if (res.usesMotion) anyMotion = true;
    if (res.hasReducedMotion) anyReducedMotion = true;
    if (res.usesCssAspectRatio) anyCssAspectRatio = true;
    if (res.hasImgHeightAuto) anyImgHeightAuto = true;
  }

  if (anyMotion && !anyReducedMotion && files.length > 0) {
    allFindings.push({
      severity: "P2",
      category: "motion",
      rule: "missing-reduced-motion",
      file: "(project)",
      line: 0,
      snippet: "Animations/transitions detected with no prefers-reduced-motion handling",
      hint: "Add @media (prefers-reduced-motion: reduce) or Tailwind motion-reduce: fallbacks.",
    });
  }

  if (anyCssAspectRatio && !anyImgHeightAuto && files.length > 0) {
    allFindings.push({
      severity: "P1",
      category: "visual",
      rule: "aspect-ratio-missing-img-height-auto",
      file: "(project)",
      line: 0,
      snippet: "CSS aspect-ratio used with no img { height: auto } reset detected",
      hint: "Ensure responsive <img> elements with HTML width/height attributes have height: auto so CSS aspect-ratio is not overridden.",
    });
  }

  const sevRank = { P0: 0, P1: 1, P2: 2, P3: 3 };
  allFindings.sort(
    (a, b) =>
      sevRank[a.severity] - sevRank[b.severity] ||
      a.file.localeCompare(b.file) ||
      a.line - b.line
  );

  if (json) {
    console.log(
      JSON.stringify(
        {
          scannedFiles: files.length,
          findingCount: allFindings.length,
          findings: allFindings,
        },
        null,
        2
      )
    );
  } else {
    console.log(
      `slop-check: scanned ${files.length} file(s), found ${allFindings.length} signal(s)\n`
    );

    if (allFindings.length === 0) {
      console.log("No mechanical AI-slop tells detected. Proceed to live visual & copy inspection.");
    } else {
      for (const f of allFindings) {
        const loc = f.line > 0 ? `${f.file}:${f.line}` : f.file;
        console.log(`[${f.severity}] (${f.category}/${f.rule}) ${loc}`);
        console.log(`  Match: ${f.snippet}`);
        console.log(`  Fix:   ${f.hint}`);
      }
    }
  }

  if (strict && allFindings.some((f) => f.severity === "P0" || f.severity === "P1")) {
    process.exit(1);
  }
}

main();
