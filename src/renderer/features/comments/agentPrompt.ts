import { parsePrScope } from '@shared/prScope';
import { isFileComment, isPrComment } from '@shared/diffComments';
import type { DiffCommentAnchor, DiffCommentKind, DiffCommentLines } from '@shared/diffComments';
import { lineSpan } from '@shared/lineRange';
import { commitShortHash } from './commentScope';

/**
 * Prompts typed into a task's session about code: a head line, then per item its place
 * (`path:a-b`, with its scope), the code when known, and what was said. A PR's review
 * threads build theirs on the same items (review's `buildReviewPrompt`).
 */

/** One item of a prompt: a location line, an optional code excerpt, the text. */
export interface PromptItem {
  location: string;
  code?: { language: string; text: string };
  body: string;
}

function itemText({ location, code, body }: PromptItem): string {
  const fence = code ? `\`\`\`${code.language}\n${code.text}\n\`\`\`` : '';
  return [location, fence, body].filter(Boolean).join('\n');
}

/**
 * The head (none when empty), then each item, blank-line separated, as many
 * as fit in `maxChars`; `omitted(n)` says what was left out (empty for 0).
 */
export function buildAgentPrompt(
  head: string,
  items: ReadonlyArray<PromptItem>,
  {
    maxChars = Infinity,
    omitted = () => '',
  }: { maxChars?: number; omitted?: (n: number) => string } = {},
): string {
  let text = head;
  let included = 0;
  for (const item of items) {
    const next = text ? `${text}\n\n${itemText(item)}` : itemText(item);
    if (next.length + omitted(items.length - included - 1).length > maxChars) break;
    text = next;
    included++;
  }
  const out = `${text}${omitted(items.length - included)}`;
  return Number.isFinite(maxChars) ? out.slice(0, maxChars) : out;
}

// ── Editor notes and comments ──

/** On lines of its file, or on the file as a whole. */
export type PromptComment = PromptCommentFields & DiffCommentAnchor;

interface PromptCommentFields {
  id: string;
  filePath: string;
  text: string;
  /** Diff state the comment is anchored to ('live', 'commit:<hash>' or 'pr:<provider>:<n>'). */
  viewScope: string;
  kind?: DiffCommentKind;
}

export interface BuildPromptArgs {
  ids: ReadonlyArray<string>;
  byFile: Record<string, PromptComment[]>;
  currentFilePath: string;
  /** Scope of the open view. Code enrichment is only valid for current-file
   *  comments whose scope matches it (the live model holds that content). */
  currentScope: string;
  /** Optional current-file enrichment: language + a per-id code excerpt
   *  (already resolved against the live model by the caller). */
  currentFile?: {
    language: string;
    codeForId: (comment: PromptComment & DiffCommentLines) => string;
  };
}

/** ` (commit <short>)` suffix for a commit-scoped comment so the agent knows
 *  the line ref is from that commit, not the working tree; ` (PR #n …)` for a
 *  PR's, saying whether it's a review comment that goes to the PR. Empty for live. */
function scopeSuffix(c: Pick<PromptComment, 'viewScope' | 'kind'>): string {
  const pr = parsePrScope(c.viewScope);
  if (pr) return ` (PR #${pr.number}${isPrComment(c) ? ' review comment' : ''})`;
  const short = commitShortHash(c.viewScope);
  return short ? ` (commit ${short})` : '';
}

/** Pure: turn a set of comment ids into the `path:line:` prompt body (`path
 *  (file):` for one on the whole file, as a PR's file thread reads). Current
 *  file sorts first; current-file comments on lines may carry a fenced code excerpt. */
export function buildCommentPrompt(args: BuildPromptArgs): string | null {
  const { ids, byFile, currentFilePath, currentScope, currentFile } = args;
  if (ids.length === 0) return null;
  const idSet = new Set(ids);

  const fileGroups = Object.entries(byFile)
    .map(([path, list]) => [path, list.filter((c) => idSet.has(c.id))] as const)
    .filter(([, list]) => list.length > 0)
    .sort(([a], [b]) => {
      if (a === currentFilePath) return -1;
      if (b === currentFilePath) return 1;
      return a.localeCompare(b);
    });
  if (fileGroups.length === 0) return null;

  const items = fileGroups.flatMap(([path, list]) =>
    list.map((c): PromptItem => {
      if (isFileComment(c)) return { location: `${path} (file):${scopeSuffix(c)}`, body: c.text };
      const lineRef = lineSpan({ start: c.startLine, end: c.endLine });
      // Only the open view's content lives in the model, so a code excerpt is
      // trustworthy only for current-file comments of the current scope.
      const enrich = path === currentFilePath && c.viewScope === currentScope ? currentFile : null;
      const code = enrich?.codeForId(c);
      return {
        location: `${path}:${lineRef}:${scopeSuffix(c)}`,
        code: enrich && code ? { language: enrich.language, text: code } : undefined,
        body: c.text,
      };
    }),
  );
  // The file and line on each item say what they are; a heading would only
  // read as part of the person's prompt.
  return buildAgentPrompt('', items);
}

// ── PR review threads ──
