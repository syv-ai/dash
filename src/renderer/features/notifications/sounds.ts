import { playNotificationSound, playPeonSound, type Unsubscribe } from '@renderer/platform';
import { onTaskCreated } from '@renderer/state/projects';
import { onActivityTransitions } from '@renderer/state/runtime';
import { useSettings } from '@renderer/state/settings';

/**
 * The app's sounds, in the chosen voice: a finished turn plays it; in peon
 * mode a submitted prompt (idle → busy) and a new task play peon's lines too.
 */
export function playSounds(): Unsubscribe {
  const voice = () => useSettings.getState().notificationSound;
  const offTransitions = onActivityTransitions(({ finished, started }) => {
    const sound = voice();
    if (sound === 'peon' && started.length > 0) playPeonSound('yes');
    if (finished.length > 0) playNotificationSound(sound);
  });
  const offCreated = onTaskCreated(() => {
    if (voice() === 'peon') playPeonSound('what');
  });
  return () => {
    offTransitions();
    offCreated();
  };
}
