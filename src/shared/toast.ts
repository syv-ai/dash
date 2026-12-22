export type ToastKind = 'info' | 'success' | 'warning' | 'error';

/** A toast's one action when it comes from main: main can't send a callback,
 *  so the action is data the renderer knows how to run. */
export type ToastLink = { type: 'openUrl'; label: string; url: string };

/** A toast main raises (`app:toast`, through `toastRenderer` in main/utils/toast.ts); the renderer shows it with `toast.fromMain`. */
export interface ToastPayload {
  kind: ToastKind;
  title: string;
  description?: string;
  /** All of what `description` shortens, for the toast's tooltip. */
  whole?: string;
  /** Collapses repeats into one toast; defaults to kind + title. */
  key?: string;
  /** Stays long enough to read and act on, for news that shows nowhere else. */
  lasting?: boolean;
  action?: ToastLink;
}
