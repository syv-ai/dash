import { useState } from 'react';
import { PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import { useWatch } from '@renderer/platform';
import { IconButton } from '@renderer/ui/components';
import { type PanelSize } from '@renderer/ui/primitives';
import { useSignal } from './binding/signal';
import { useEditorTabs } from './editorTabsStore';
import { createTreePanel, treePanelFollows } from './treePanel';

/*
 * The editor's file tree column folds away and back, from a toggle at the
 * start of the editor's tab strip. The fold is remembered (one flag for every
 * editor, in editorTabsStore); dragging the column shut sets it too.
 */

/** Props for the `ResizablePanel` holding the tree: collapsible to
 *  `collapsedSize` (px; the host's rail), easing when the toggle drives it,
 *  and kept in step with the remembered flag. `held`: its content's hold
 *  while it crosses to or from the rail, toggled or dragged (`ui/HeldFrame`;
 *  dragged out of the rail, the panel's own `dragOpen` settles it),
 *  at its open width; `railed`: it shows its rail. */
export function useTreePanel(collapsedSize: number) {
  // At mount the panel takes the flag without easing; after, the flag eases
  // it there (`treePanel`), while mounted.
  const [tree] = useState(() =>
    createTreePanel(collapsedSize, useEditorTabs.getState().treeCollapsed),
  );
  const [startCollapsed] = useState(() => tree.shown.get().folded);
  useWatch(treePanelFollows, tree);
  const { animate, held, folded } = useSignal(tree.shown);

  const set = (next: boolean) => useEditorTabs.getState().setTreeCollapsed(next);
  return {
    held,
    // Its rail shows once it has folded and until it unfolds.
    railed: folded && !held,
    panelRef: tree.panelRef,
    animate,
    collapsible: true,
    collapsedSize,
    // Its handle drags it out of the rail too (X2).
    dragOpen: true,
    ...(startCollapsed ? { defaultSize: collapsedSize } : {}),
    onResize: (size: PanelSize) => tree.resized(size),
    onCollapse: ({ dragged }: { dragged: boolean }) => {
      tree.cross(true, dragged);
      set(true);
    },
    onExpand: () => {
      tree.cross(false);
      set(false);
    },
  };
}

/** Shows or hides the file tree column. */
export function TreeToggle() {
  const collapsed = useEditorTabs((s) => s.treeCollapsed);
  const Icon = collapsed ? PanelLeftOpen : PanelLeftClose;
  return (
    <IconButton
      size="sm"
      title={collapsed ? 'Show files' : 'Hide files'}
      aria-pressed={!collapsed}
      onClick={() => useEditorTabs.getState().setTreeCollapsed(!collapsed)}
    >
      <Icon size={14} strokeWidth={1.8} />
    </IconButton>
  );
}
