import { useUi } from '@renderer/state/ui';
import { Palette } from './Palette';

/** The ⌘K palette while it is open, in the mode it was last opened in. */
export function PaletteHost() {
  const mode = useUi((s) => s.palette);
  const close = useUi((s) => s.closePalette);
  if (!mode) return null;
  return <Palette mode={mode} onClose={close} />;
}
