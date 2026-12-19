import { ipc, toast } from '@renderer/platform';
import { useSettings } from '@renderer/state/settings';

/** Pick the custom IDE's executable; a failed picker toasts and leaves the setting. */
export async function browseCustomIde(): Promise<void> {
  const res = await ipc().invoke('app:pickExecutable');
  if (!res.success) {
    toast.error(res.error || 'Failed to open file picker');
    return;
  }
  if (!res.data) return;
  const { customIDE, setCustomIDE } = useSettings.getState();
  setCustomIDE({ ...customIDE, path: res.data });
}
