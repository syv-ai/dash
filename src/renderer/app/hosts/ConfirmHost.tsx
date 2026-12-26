import { useSyncExternalStore } from 'react';
import { confirmQueue } from '@renderer/platform';
import { ConfirmModal } from '@renderer/ui/blocks';

/** Renders the pending confirm (`platform/confirm`), if any, answers it as
 *  it is chosen and closes it once its exit has run. Mount one, after the
 *  app's other modals, so it shows over them. */
export function ConfirmHost() {
  const pending = useSyncExternalStore(confirmQueue.subscribe, confirmQueue.pending);
  if (!pending) return null;
  return (
    <ConfirmModal
      key={pending.id}
      title={pending.title}
      message={pending.message}
      confirmLabel={pending.confirmLabel}
      cancelLabel={pending.cancelLabel}
      destructive={pending.destructive}
      focusCancel={pending.focusCancel}
      checkbox={pending.checkbox}
      onConfirm={(checked) => pending.settle({ confirmed: true, checked })}
      onCancel={(checked) => pending.settle({ confirmed: false, checked })}
      onClose={pending.close}
    />
  );
}
