/*
 * The Tasks view as the shared tree's rows (`ui/Tree`), pure: favourites at
 * the top (no heading: their always-shown star says it), the live
 * tasks, then "Sleeping tasks", a branch holding the sleeping ones.
 */
import type { TaskGroups, TaskStateRow } from './taskStates';
import type { TreeNode } from '@renderer/lib';

export type TaskTreeRow = TreeNode &
  (
    | { kind: 'task'; row: TaskStateRow }
    /** Room before "Sleeping tasks". */
    | { kind: 'gap' }
    /** "Sleeping tasks": a branch. */
    | { kind: 'sleeping'; count: number }
  );

const taskRow = (row: TaskStateRow, depth = 0): TaskTreeRow => ({
  kind: 'task',
  key: row.task.id,
  depth,
  focusable: true,
  label: row.task.name,
  row,
});

/** The rows on show: the favourites run straight into the live tasks (their
 *  star marks them), then a gap and "Sleeping tasks"; the sleeping tasks only
 *  while `sleepingOpen`. */
export function taskTreeRows(groups: TaskGroups, sleepingOpen: boolean): TaskTreeRow[] {
  const rows: TaskTreeRow[] = [...groups.favorites, ...groups.live].map((r) => taskRow(r));
  if (groups.sleeping.length > 0) {
    if (rows.length > 0) rows.push({ kind: 'gap', key: 'g:sleeping', depth: 0, focusable: false });
    rows.push({
      kind: 'sleeping',
      key: 'sleeping',
      depth: 0,
      open: sleepingOpen,
      focusable: true,
      count: groups.sleeping.length,
    });
    if (sleepingOpen) rows.push(...groups.sleeping.map((r) => taskRow(r, 1)));
  }
  return rows;
}
