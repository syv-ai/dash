import { PanelLeft } from 'lucide-react';
import { IconButton } from '@renderer/ui/components';
import { useSettings } from '@renderer/state/settings';

/** The app sidebar's toggle, at the start of the main pane's top row whether
 *  the sidebar shows or not, so it is found in one place (as the task
 *  sidebar's is at the row's end). */
export function SidebarToggle({
  collapsed,
  onToggle,
}: {
  collapsed: boolean;
  onToggle: () => void;
}) {
  const shortcut = useSettings((s) => s.keybindings.toggleSidebar);
  return (
    <IconButton
      title={collapsed ? 'Show sidebar' : 'Hide sidebar'}
      shortcut={shortcut}
      onClick={onToggle}
    >
      <PanelLeft size={14} strokeWidth={1.8} />
    </IconButton>
  );
}
