import type { ToastPolicy } from '@renderer/platform';
import type { SettingsState } from './settingsKeys';

/** The toasts the person muted in Settings, as `platform/toast` reads them. */
export function toastPolicyFrom(s: Pick<SettingsState, 'updateNotificationsEnabled'>): ToastPolicy {
  return { updateNotifications: s.updateNotificationsEnabled };
}
