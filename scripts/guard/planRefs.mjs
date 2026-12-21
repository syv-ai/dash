// A comment (or a test's title) says its reason itself, never by a planning log's ID: the logs
// (decision IDs like D206, batch tags like (B1), "PR-review log …") are
// private and gitignored, so a reader of the public code can't follow them.
//
//   node scripts/guard/planRefs.mjs   checks scripts/ (comments and test titles) and the Markdown and HTML the repo ships
//   (src/ is checked by the eslint rule below, so an agent's edit hears it at once)

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

// Names that look like tags but aren't: a function key named as a key (⌥F9,
// Shift+F10, "Tab, F6") and git's rename or copy score (R100, C075).
const NOT_TAGS = /(?:[⌥⇧⌘⌃+]|\b(?:Tab|Shift|Ctrl|Alt|Cmd|key|keys),?\s*)F\d{1,2}\b|\b[RC]\d{3}\b/g;

/** Each pattern a planning reference takes, with what to say about it. */
const PATTERNS = [
  // A decision ID: D206, D258/D264.
  [/\bD\d{1,3}[a-z]?\b/g, 'a decision ID'],
  // A log by name: "PR-review log", "refactor plan", "UI-overhaul log", "UI plan U2a".
  [/\b(?:PR-review|refactor|UI-overhaul|UI|perf|races?|fix)[ -](?:plan|log)\b/gi, 'a planning log'],
  [/\bdocs\/plans\b|\bdesign-decisions\b/g, 'the planning logs'],
  // A planning spec's revision: "spec Revision 3", "spec rev. 4". A public spec is
  // cited by its name and version (the LSP spec 3.17), which this leaves alone.
  [/\bspec(?:ification)?[\s*]+rev(?:ision|\.)?\s*\d+\b/gi, "a planning spec's revision"],
  // A batch or finding tag in brackets or after a comma: (B1), (H4), [provisional, C5],
  // (S2/S3), (T1–T5).
  [
    /[([,]\s*[A-Z]{1,2}\d{1,3}[a-z]?(?:\s*[/–-]\s*[A-Z]{1,2}\d{1,3}[a-z]?)*\s*[)\],:]/g,
    'a plan tag',
  ],
  // A run of tags: S2/S3/H2/H3.
  [/\b[A-Z]\d{1,2}(?:\/[A-Z]\d{1,2})+\b/g, 'a run of plan tags'],
  // A tag opening a comment line: "H4: a language server …".
  [/^\s*(?:(?:\/\/|\/?\*+)\s*)?[A-Z]{1,2}\d{1,3}[a-z]?:\s/g, 'a plan tag'],
  // A provisional marker left from a plan.
  [/\[provisional\b/g, 'a [provisional] marker'],
];

/**
 * The planning references in one comment's (or Markdown line's) text.
 * @param {string} text
 * @returns {{ match: string, what: string, index: number }[]}
 */
export function planRefsIn(text) {
  const keys = text.replace(NOT_TAGS, (m) => ' '.repeat(m.length));
  const found = [];
  for (const [pattern, what] of PATTERNS) {
    for (const m of keys.matchAll(pattern)) {
      found.push({ match: m[0].trim(), what, index: m.index });
    }
  }
  // One report per place: a tag in brackets is also a decision ID, say.
  found.sort((a, b) => a.index - b.index);
  return found.filter(
    (f, i) => i === 0 || f.index >= found[i - 1].index + found[i - 1].match.length,
  );
}

const TEST_CALLS = new Set(['describe', 'it', 'test']);

/** Whether `callee` names a test block: `it`, `describe.skip`, `it.each([…])`. */
function isTestCall(callee) {
  if (callee.type === 'Identifier') return TEST_CALLS.has(callee.name);
  if (callee.type === 'MemberExpression') return isTestCall(callee.object);
  if (callee.type === 'CallExpression') return isTestCall(callee.callee);
  return false;
}

/** A title's text: a string literal, or a template literal's fixed parts. */
function titleText(node) {
  if (node?.type === 'Literal' && typeof node.value === 'string') return node.value;
  if (node?.type === 'TemplateLiteral') return node.quasis.map((q) => q.value.cooked).join(' ');
  return null;
}

/** eslint: no planning reference in a comment, or in a test's title, which a
 *  test run prints as the comment's peer. */
export const noPlanRefsRule = {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      ref: '[plan-ref] "{{match}}" is {{what}}: the logs are private, so say the reason itself, or drop it where the comment already does.',
    },
  },
  create(context) {
    const report = (text, loc) => {
      for (const { match, what } of planRefsIn(text)) {
        context.report({ loc, messageId: 'ref', data: { match, what } });
      }
    };
    return {
      Program() {
        for (const comment of context.sourceCode.getAllComments())
          report(comment.value, comment.loc);
      },
      CallExpression(node) {
        if (!isTestCall(node.callee)) return;
        const title = titleText(node.arguments[0]);
        if (title !== null) report(title, node.arguments[0].loc);
      },
    };
  },
};

// Outside src: scripts (their comments, by line) and the Markdown and HTML
// pages the repo ships. Release notes are user-facing prose and docs/plans is the logs.
const SCRIPT_DIR = /^scripts\//;
const SCRIPT_FILE = /\.(?:m?js|cjs|ts|sh)$/;
const MARKDOWN = new Set([
  'CLAUDE.md',
  'README.md',
  'src/main/CLAUDE.md',
  'src/renderer/CLAUDE.md',
]);
const MARKDOWN_DIR = /^(?:docs|\.claude\/skills)\//;
const PAGE_FILE = /\.(?:md|html)$/;
const SKIP = /(?:^|\/)plans(?:\/|$)|^scripts\/guard\/(?:__tests__\/)?planRefs\.(?:mjs|test\.ts)$/;

/**
 * The files the repo ships: tracked or new, never gitignored. Walking the folders
 * would also read ignored ones (docs/specs), which only some checkouts have.
 */
function shippedFiles() {
  return execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '-z'], {
    cwd: ROOT,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  })
    .split('\0')
    .filter((f) => f && !SKIP.test(f));
}

/** A script line's comment text: after `//` or `#`, or inside a block comment's line. */
const scriptComment = (line) => {
  const m = line.match(/(?:^|\s)(?:\/\/|#)\s?(.*)$|^\s*\/?\*+(?!\*)\s?(.*)$/);
  return m ? (m[1] ?? m[2] ?? '') : null;
};

/** A test title opening on the line: `it('…'`, `describe.skip("…"`, `it.each([…])(`…``. */
const TEST_TITLE =
  /\b(?:describe|it|test)(?:\.\w+)*(?:\([^()]*\))?\(\s*(['"`])((?:\\.|(?!\1).)*)\1/;

/** What a script line says to a reader: its comment and a test title on it, as the
 *  eslint rule reads them in src. */
export function scriptLineTexts(line) {
  const comment = scriptComment(line);
  const title = TEST_TITLE.exec(line)?.[2];
  return [comment, title].filter((t) => t != null);
}

/** Every planning reference outside src, as `file:line  match (what)`. */
export function planRefsOutsideSrc() {
  const files = shippedFiles().flatMap((f) => {
    if (SCRIPT_DIR.test(f) && SCRIPT_FILE.test(f)) return [[f, scriptLineTexts]];
    if (MARKDOWN.has(f) || (MARKDOWN_DIR.test(f) && PAGE_FILE.test(f))) {
      return [[f, (line) => [line]]];
    }
    return [];
  });
  const out = [];
  for (const [file, textOf] of files) {
    let lines;
    try {
      lines = readFileSync(join(ROOT, file), 'utf8').split('\n');
    } catch {
      continue;
    }
    lines.forEach((line, i) => {
      for (const text of textOf(line)) {
        for (const { match, what } of planRefsIn(text)) {
          out.push(`${relative(ROOT, join(ROOT, file))}:${i + 1}  "${match}" (${what})`);
        }
      }
    });
  }
  return out;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const refs = planRefsOutsideSrc();
  for (const r of refs) console.error(r);
  if (refs.length) {
    console.error(`plan-refs: ${refs.length} planning reference(s); say the reason itself.`);
    process.exit(1);
  }
  console.log('plan-refs: none outside src.');
}
