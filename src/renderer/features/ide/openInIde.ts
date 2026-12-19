import { ipc, toast } from '@renderer/platform';
import { useSettings } from '@renderer/state/settings';

export async function openInIde(folderPath: string): Promise<void> {
  const { preferredIDE, customIDE } = useSettings.getState();
  const ide = preferredIDE || 'auto';
  // A custom IDE with no path set reaches main as one: it says "No custom IDE configured".
  const res = await ipc().invoke('app:openInIDE', {
    folderPath,
    ide,
    customCommand: ide === 'custom' ? customIDE : undefined,
  });

  if (!res.success) {
    toast.error(res.error || 'Failed to open in IDE');
  }
}
