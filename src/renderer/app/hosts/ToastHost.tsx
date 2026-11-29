import { type ToastCommand, useToastHost } from '@renderer/platform';
import { ToastView } from '@renderer/ui/blocks';
import { customToast, dismissToast, Toaster } from '@renderer/ui/primitives/browser';

/** The host of `platform/toast`'s queue: every toast is a `ToastView` (or the
 *  ports wizard's own content) on the headless toaster. Mount one. */
export function ToastHost() {
  useToastHost(drawToast);
  return <Toaster />;
}

/** Draws one command from the toast queue. */
function drawToast(command: ToastCommand): void {
  if (command.type === 'dismiss') {
    dismissToast(command.id);
  } else if (command.type === 'custom') {
    customToast(command.render, {
      id: command.id,
      duration: Infinity,
      dismissible: command.dismissible,
    });
  } else {
    const { duration, onDismiss, ...view } = command.toast;
    customToast(() => <ToastView {...view} onDismiss={() => dismissToast(view.id)} />, {
      id: view.id,
      duration,
      onDismiss,
    });
  }
}
