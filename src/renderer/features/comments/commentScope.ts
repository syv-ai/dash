import { parsePrScope, prScope } from '@shared/prScope';
import { needsAttention } from '@shared/diffComments';
import type { DiffCommentKind } from '@shared/diffComments';
import { WORKING_VIEW, type EditorView } from '@renderer/features/editor';

/** The content identity a comment is anchored to: working views share `'live'` (the live
 *  file is the modified side); a commit's frozen content, its hash; a PR's, the PR. */
export function commentScope(view: EditorView): string {
  if (view.kind === 'pr') return prScope(view.provider, view.number);
  return view.kind === 'commit' ? `${COMMIT}${view.hash}` : WORKING_SCOPE;
}

const COMMIT = 'commit:';

/** The view a scope's comments show in: its commit's, or the working tree's;
 *  null for a PR's, whose view needs the PR's base and head (`parsePrScope`). */
export function viewOfScope(scope: string): EditorView | null {
  if (parsePrScope(scope)) return null;
  return scope.startsWith(COMMIT)
    ? { kind: 'commit', hash: scope.slice(COMMIT.length) }
    : WORKING_VIEW;
}

/** The working tree's scope: the one whose comments sit on text that is
 *  edited, and move with it. */
export const WORKING_SCOPE = 'live';

/** The 7-char short hash for a `commit:<hash>` scope, else null. */
export function commitShortHash(scope: string): string | null {
  const view = viewOfScope(scope);
  return view?.kind === 'commit' ? view.hash.slice(0, 7) : null;
}

/** Human label for a scope: 'Working tree' for the shared live diff, or
 *  'Commit <short>' for a frozen commit. */
export function scopeLabel(scope: string): string {
  const pr = parsePrScope(scope);
  if (pr) return `PR #${pr.number}`;
  const short = commitShortHash(scope);
  return short ? `Commit ${short}` : 'Working tree';
}

/** Total notes and comments needing attention per scope across all files —
 *  feeds the commits-drawer per-view count badges. */
export function commentCountsByScope<
  T extends { viewScope: string; sent?: boolean; kind?: DiffCommentKind },
>(byFile: Record<string, T[]>): Map<string, number> {
  const counts = new Map<string, number>();
  for (const list of Object.values(byFile)) {
    for (const c of list) {
      if (!needsAttention(c)) continue;
      counts.set(c.viewScope, (counts.get(c.viewScope) ?? 0) + 1);
    }
  }
  return counts;
}
