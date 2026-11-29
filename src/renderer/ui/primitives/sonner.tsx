import type { KeyboardEvent, ReactElement } from 'react';
import { Toaster as Sonner, toast as sonner } from 'sonner';
import { toastSurface } from './styles';

/** Sonner's toaster, headless: every toast is the caller's content (`customToast`)
 *  on `toastSurface`. App code raises toasts through `platform/toast`, whose
 *  host (app/hosts/ToastHost) draws them here; never sonner directly. */
export function Toaster() {
  return (
    // `contents`: a wrapper for the key handler only; sonner places itself.
    <div className="contents" onKeyDown={dismissFocusedToast}>
      <Sonner
        position="bottom-right"
        offset={16}
        mobileOffset={16}
        gap={8}
        visibleToasts={3}
        containerAriaLabel="Notifications"
        // A modal dialog turns pointer events off on body: toasts still take clicks over one.
        className="pointer-events-auto"
        toastOptions={{ unstyled: true, className: toastSurface }}
      />
    </div>
  );
}

/** Shows `render`'s content as the toast `id` (replacing one with that id). */
export function customToast(
  render: (id: string | number) => ReactElement,
  options: { id: string; duration?: number; dismissible?: boolean; onDismiss?: () => void },
): void {
  sonner.custom(render, options);
}

/** Removes the toast `id`. */
export function dismissToast(id: string): void {
  sonner.dismiss(id);
}

/** Esc dismisses the focused toast (⌥T, then Tab to it); sonner's own Esc
 *  only collapses the stack. An open dialog keeps the focus, and its Esc. */
function dismissFocusedToast(e: KeyboardEvent<HTMLDivElement>) {
  if (e.key !== 'Escape') return;
  const li = (e.target as HTMLElement).closest('[data-sonner-toast]');
  const id = li?.querySelector<HTMLElement>('[data-toast-id]')?.dataset.toastId;
  if (id) sonner.dismiss(id);
}
