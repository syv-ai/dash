import { caught } from '@shared/caught';
import { request, type StoreModule } from '@renderer/platform';
import { useSettings } from '@renderer/state/settings';
import { useIdes, type DetectedIde } from './ideStore';

/** The stored IDE, or auto when it is no longer installed (an uninstalled IDE would 404). */
function preferredIdeAfterDetect(current: string, detected: readonly DetectedIde[]): string {
  if (current === 'auto' || current === 'custom') return current;
  if (detected.some((d) => d.id === current)) return current;
  return 'auto';
}

/** Detect the installed IDEs once, and drop a stored choice that is gone. */
export const ideModule: StoreModule = {
  name: 'ide',
  after: ['settings'],
  init({ add }) {
    let cancelled = false;
    add(() => {
      cancelled = true;
    });
    void (async () => {
      try {
        const detected = await request('app:detectAvailableIDEs');
        if (cancelled) return;
        useIdes.setState({ available: detected });
        useSettings
          .getState()
          .setPreferredIDE((current) => preferredIdeAfterDetect(current, detected));
      } catch (error) {
        caught('ide.detect', error, 'the editors were not detected');
      }
    })();
  },
};
