import { create } from 'zustand';
import type { AutoUpdateStatus } from '@shared/types';
import { bus, ipc, snapshot, toast, type StoreModule } from '@renderer/platform';

interface AppUpdateStore {
  /** The updater's whole state, or null before main has answered. Drives the
   *  sidebar banner and the Settings → Updates card. */
  status: AutoUpdateStatus | null;
  /** Ask main to look for an update now (bypasses the background cooldown). */
  check: () => Promise<void>;
  install: () => Promise<void>;
}

const statusFailed = (err: unknown) => console.warn('[autoUpdate:status] snapshot failed:', err);

export const useAppUpdate = create<AppUpdateStore>((set) => ({
  status: null,

  check: async () => {
    const resp = await ipc().autoUpdateCheck();
    if (!resp.success) {
      toast.error(resp.error ?? 'Could not check for updates');
      return;
    }
    // The check may have been a no-op (already downloading, or in the cooldown)
    // that emits nothing; without this the card can sit on "Checking…" forever.
    await snapshot('autoUpdate:status').then((status) => set({ status }), statusFailed);
  },

  install: async () => {
    const resp = await ipc().autoUpdateQuitAndInstall();
    if (!resp.success) toast.error(resp.error ?? 'Could not install the update');
  },
}));

/** Main's updater state: its first read, then each push. A failed read waits for the next push. */
export const appUpdateModule: StoreModule = {
  name: 'appUpdate',
  init({ add }) {
    const receive = (status: AutoUpdateStatus) => useAppUpdate.setState({ status });
    add(bus.on('autoUpdate:status', receive));
    void snapshot('autoUpdate:status').then(receive, statusFailed);
  },
};
