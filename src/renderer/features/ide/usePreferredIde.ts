import { useSettings } from '@renderer/state/settings';
import { useProjects } from '@renderer/state/projects';

/**
 * The IDE "Open in IDE" will launch, and its label: an explicit preference
 * wins; `auto` opens the first detected IDE (main's detection order), so name
 * that one; `custom` or nothing detected has no known mark.
 * @internal Test seam: preferredIde.test.ts checks the rules without React.
 */
export function preferredIde(
  preferred: string,
  available: ReadonlyArray<{ id: string; label: string }>,
): { ideId: string | null; openLabel: string } {
  const ideId =
    preferred === 'custom'
      ? null
      : preferred && preferred !== 'auto'
        ? preferred
        : (available[0]?.id ?? null);
  const name = available.find((i) => i.id === ideId)?.label;
  return { ideId, openLabel: name ? `Open in ${name}` : 'Open in IDE' };
}

/**
 * The IDE "Open in IDE" will launch, for labelling it: its id and label. One
 * source, so the task header and every task menu name the same IDE.
 */
export function usePreferredIde(): { ideId: string | null; openLabel: string } {
  const preferredIDE = useSettings((s) => s.preferredIDE);
  const availableIDEs = useProjects((s) => s.availableIDEs);
  return preferredIde(preferredIDE, availableIDEs);
}
