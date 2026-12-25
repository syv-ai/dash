import { NOTIFICATION_SOUNDS, SOUND_LABELS, playNotificationSound } from '@renderer/platform';
import type { NotificationSound } from '@renderer/platform';
import { useSettings } from '@renderer/state/settings';
import { Select } from '@renderer/ui/primitives';
import { FormSection, SettingRow, SwitchField } from '@renderer/ui/blocks';

export function NotificationsTab() {
  const sound = useSettings((s) => s.notificationSound);
  const setSound = useSettings((s) => s.setNotificationSound);
  const desktop = useSettings((s) => s.desktopNotification);
  const setDesktop = useSettings((s) => s.setDesktopNotification);
  const pickSound = (v: NotificationSound) => {
    setSound(v);
    if (v !== 'off') playNotificationSound(v);
  };

  return (
    <>
      <FormSection title="When a task finishes or needs you">
        <SwitchField
          label="Desktop notification"
          hint="Names the task. Only while Dash isn't focused."
          checked={desktop}
          onCheckedChange={setDesktop}
        />
        <SettingRow
          label="Sound"
          hint="Plays when a task finishes, and once when picked, so you can hear it. Peon also speaks when you send a prompt or create a task."
          control={
            <Select
              aria-label="Sound"
              className="w-56"
              value={sound}
              onValueChange={pickSound}
              options={NOTIFICATION_SOUNDS.map((s) => ({ value: s, label: SOUND_LABELS[s] }))}
            />
          }
        />
      </FormSection>
    </>
  );
}
