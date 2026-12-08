import { Glance, ListRow, StatusDot } from '@renderer/ui/components';
import { scrollIntoSight } from '@renderer/ui/hooks';
import { useTaskStateList } from './useTaskStateList';
import { useTaskSwitcher } from './taskSwitcher';

/** Ctrl+Tab held: the walk's tasks, most recent first, the one Ctrl's release lands on selected. */
export function TaskSwitcherOverlay() {
  const open = useTaskSwitcher((s) => s.open);
  return (
    <Glance open={open} aria-label="Switch task">
      <WalkRows />
    </Glance>
  );
}

/** Mounted only while the overlay shows, so the task list isn't read on every agent's change. */
function WalkRows() {
  const ids = useTaskSwitcher((s) => s.ids);
  const index = useTaskSwitcher((s) => s.index);
  const rows = new Map(useTaskStateList().map((row) => [row.task.id, row]));
  return ids.map((id, i) => {
    const row = rows.get(id);
    if (!row) return null;
    return (
      <ListRow
        key={id}
        as="div"
        ref={i === index ? scrollIntoSight : undefined}
        data-key={id}
        size="dense"
        selected={i === index}
        leading={<StatusDot state={row.state} />}
        trailing={row.projectName && <span className="type-caption">{row.projectName}</span>}
      >
        {row.task.name}
      </ListRow>
    );
  });
}
