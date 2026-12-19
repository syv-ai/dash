import { useShortcutReveal } from '@renderer/state/keyboard';
import { ShortcutHints } from '@renderer/ui/primitives';

/** The shortcuts on screen, shown while the reveal key is held alone. Mount one. */
export function ShortcutHintsHost() {
  return <ShortcutHints shown={useShortcutReveal((s) => s.shown)} />;
}
