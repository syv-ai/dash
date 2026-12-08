import type { FileChange } from '@shared/git';
import type { TreeNode } from '@renderer/lib';
import type { CommitSummary } from '@renderer/features/editor';

/** One row of History: the task's open PR, a commit (a branch whose files
 *  are its leaves), or a file of the selected commit. */
export type HistoryRow =
  | { kind: 'pr'; key: string; title: string }
  | { kind: 'commit'; key: string; commit: CommitSummary; selected: boolean; unfolded: boolean }
  | { kind: 'file'; key: string; file: FileChange };

/** History's rows in order: the PR, then each commit, the selected one's
 *  files under it while it is unfolded. */
export function historyRows({
  pr,
  commits,
  activeHash,
  foldedHash,
  files,
}: {
  pr: { title: string } | null;
  commits: readonly CommitSummary[];
  /** The commit the editor shows. */
  activeHash: string | null;
  /** The selected commit folded away by the person. */
  foldedHash: string | null;
  /** The selected commit's files. */
  files: readonly FileChange[];
}): HistoryRow[] {
  const rows: HistoryRow[] = pr ? [{ kind: 'pr', key: 'pr', title: pr.title }] : [];
  for (const commit of commits) {
    const selected = commit.hash === activeHash;
    const unfolded = selected && foldedHash !== commit.hash;
    rows.push({ kind: 'commit', key: `c:${commit.hash}`, commit, selected, unfolded });
    if (unfolded)
      for (const file of files)
        rows.push({ kind: 'file', key: `f:${commit.hash}:${file.path}`, file });
  }
  return rows;
}

/** A row as the list's keys see it: a commit opens on its files; typing finds a commit by its subject, a file by its name. */
export function historyNode(row: HistoryRow): TreeNode {
  switch (row.kind) {
    case 'pr':
      return { key: row.key, depth: 0, focusable: true, label: row.title };
    case 'commit':
      return {
        key: row.key,
        depth: 0,
        open: row.unfolded,
        focusable: true,
        label: row.commit.subject,
      };
    case 'file':
      return {
        key: row.key,
        depth: 1,
        focusable: true,
        label: row.file.path.slice(row.file.path.lastIndexOf('/') + 1),
      };
  }
}

/**
 * Picking a commit (a click, or Space, Enter, → or ← on it): another one is
 * selected, its files unfolded; the selected one folds or unfolds them.
 */
export function pickCommit(
  hash: string,
  activeHash: string | null,
  foldedHash: string | null,
): { select: boolean; foldedHash: string | null } {
  if (hash !== activeHash) return { select: true, foldedHash: null };
  return { select: false, foldedHash: foldedHash === hash ? null : hash };
}
