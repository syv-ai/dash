import { useUi } from './uiStore';

/** A drawer's open state, kept for the session under `id` (shared across tasks),
 *  `defaultOpen` until the person folds or unfolds it. Spread into a `DetailSection`. */
export function useSectionOpen(
  id: string,
  defaultOpen: boolean,
): { open: boolean; onOpenChange: (open: boolean) => void } {
  const open = useUi((s) => s.sectionsOpen[id] ?? defaultOpen);
  return { open, onOpenChange: (o) => useUi.getState().setSectionOpen(id, o) };
}
