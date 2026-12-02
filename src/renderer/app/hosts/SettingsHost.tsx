import { SettingsModal } from '@renderer/features/settings/views';
import { openWhatsNew } from '@renderer/features/notifications';
import { useUi } from '@renderer/state/ui';

/** Settings while it is open (`openSettings`). */
export function SettingsHost() {
  const open = useUi((s) => s.showSettings);
  const close = useUi((s) => s.closeSettings);
  if (!open) return null;
  return <SettingsModal onShowWhatsNew={openWhatsNew} onClose={close} />;
}
