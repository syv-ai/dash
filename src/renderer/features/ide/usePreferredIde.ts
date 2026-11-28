import { useSettings } from '@renderer/state/settings';
import { useProjects } from '@renderer/state/projects';

/**
 * The IDE "Open in IDE" will launch: an explicit preference wins; `auto`
 * opens the first detected IDE (main's detection order), so show that one;
 * `custom` or nothing detected has no known mark.
 */
export function resolveIdeId(
  preferred: string,
  available: ReadonlyArray<{ id: string }>,
): string | null {
  if (preferred === 'custom') return null;
  if (preferred && preferred !== 'auto') return preferred;
  return available[0]?.id ?? null;
}

/**
 * The IDE "Open in IDE" will launch, for labelling it: its id (for IdeIcon) and
 * a ready-made "Open in Cursor" / "Open in IDE" label. One source so the task
 * header button and every task "…" menu name the same IDE.
 */
export function usePreferredIde(): { ideId: string | null; openLabel: string } {
  const preferredIDE = useSettings((s) => s.preferredIDE);
  const availableIDEs = useProjects((s) => s.availableIDEs);
  const ideId = resolveIdeId(preferredIDE, availableIDEs);
  const name = availableIDEs.find((i) => i.id === ideId)?.label;
  return { ideId, openLabel: name ? `Open in ${name}` : 'Open in IDE' };
}
