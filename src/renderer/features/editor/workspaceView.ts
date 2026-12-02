// What useEditorWorkspace makes of the store and the host, apart from React
// and the stores, so Node tests reach it.
import type { DiffComment } from '@shared/diffComments';
import { needsAttention } from '@shared/diffComments';
import { commentBadge, type FileBadges } from '@renderer/features/files';
import type { EditorView } from './types';
import type { WorkspaceHost } from './workspace';

/**
 * The view shown: the one picked, a PR's view live or not as `prLive` says.
 */
export function shownView(picked: EditorView, prLive: boolean): EditorView {
  return picked.kind === 'pr' && !!picked.live !== prLive ? { ...picked, live: prLive } : picked;
}

/**
 * Per-file badges for the tree: your notes and comments in `view` that need
 * attention (already-sent comments don't), and in a PR view its unresolved
 * threads too.
 */
export function fileBadges(
  host: WorkspaceHost,
  view: EditorView,
  commentsByFile: Readonly<Record<string, DiffComment[]>>,
  viewReview: ReturnType<WorkspaceHost['reviewOf']>,
): Map<string, FileBadges> {
  const map = new Map<string, FileBadges>();
  const at = (path: string) => {
    let b = map.get(path);
    if (!b) map.set(path, (b = { comments: 0, threads: 0 }));
    return b;
  };
  const scope = host.scopeOf(view);
  for (const [path, list] of Object.entries(commentsByFile)) {
    const badge = commentBadge(list.filter((c) => c.viewScope === scope && needsAttention(c)));
    if (badge) Object.assign(at(path), badge);
  }
  if (viewReview) for (const t of host.unresolved(viewReview)) at(t.path).threads++;
  return map;
}
