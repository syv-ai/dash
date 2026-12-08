import { PanelRightClose, PanelRightOpen } from 'lucide-react';
import { IconButton } from '@renderer/ui/components';
import { chordKeys } from '@renderer/lib';
import { useChord } from '@renderer/state/keyboard';
import { useListFold } from './listFoldStore';

/** Shows or hides the task sidebar's column at the editor's right (the fold
 *  is remembered, `useListFold`): the same act, name and shortcut as the task
 *  header's toggle and the rail, which beside an editor fold this column. */
export function TreeToggle() {
  const folded = useListFold((s) => s.listFolded);
  const shortcut = useChord('task.toggleSidebar');
  const Icon = folded ? PanelRightOpen : PanelRightClose;
  return (
    <IconButton
      size="sm"
      title={folded ? 'Show task sidebar' : 'Hide task sidebar'}
      shortcut={shortcut && chordKeys(shortcut)}
      aria-pressed={!folded}
      onClick={() => useListFold.getState().setListFolded(!folded)}
    >
      <Icon size={14} strokeWidth={1.8} />
    </IconButton>
  );
}
