import { toastRenderer } from '@main/utils/toast';

/** Tell the person that a task that was to start with a copy of a conversation started without. */
export function tellCopyLost(task: { id: string; name: string }): void {
  toastRenderer({
    kind: 'warning',
    title: `${task.name} started with an empty conversation`,
    description: "The main task's conversation it was to copy is no longer on this machine.",
    key: `copy-lost:${task.id}`,
    lasting: true,
  });
}
