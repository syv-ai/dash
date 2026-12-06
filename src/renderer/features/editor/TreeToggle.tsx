import { PanelRightClose, PanelRightOpen } from 'lucide-react';
import { IconButton } from '@renderer/ui/components';
import { useListFold } from './listFoldStore';

/** Shows or hides the list column at the editor's right (the fold is remembered, `useListFold`). */
export function TreeToggle() {
  const folded = useListFold((s) => s.listFolded);
  const Icon = folded ? PanelRightOpen : PanelRightClose;
  return (
    <IconButton
      size="sm"
      title={folded ? 'Show files' : 'Hide files'}
      aria-pressed={!folded}
      onClick={() => useListFold.getState().setListFolded(!folded)}
    >
      <Icon size={14} strokeWidth={1.8} />
    </IconButton>
  );
}
