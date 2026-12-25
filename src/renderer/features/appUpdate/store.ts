import { create } from 'zustand';
import { caught } from '@shared/caught';
import type { AutoUpdateStatus } from '@shared/autoUpdate';
import { bus, request, snapshot, type StoreModule, toast } from '@renderer/platform';

interface AppUpdateStore {
  /** The updater's whole state, or null before main has answered. Drives the
   *  sidebar banner and the Settings → Updates card. */
  status: AutoUpdateStatus | null;
  /** The update the sidebar banner was closed for. Session-only: a ready
   *  update installs on quit, and a newer version brings the banner back. */
  dismissedVersion: string | null;
  /** Ask main to look for an update now (bypasses the background cooldown). */
  check: () => Promise<void>;
  install: () => Promise<void>;
}

const statusFailed = (err: unknown) => caught('appUpdate.status', err, 'the first read failed');

export const useAppUpdate = create<AppUpdateStore>((set) => ({
  status: null,
  dismissedVersion: null,

  check: async () => {
    try {
      await request('autoUpdate:check');
    } catch (e) {
      toast.failure('Could not check for updates', e);
      return;
    }
    // The check may have been a no-op (already downloading, or in the cooldown)
    // that emits nothing; without this the card can sit on "Checking…" forever.
    await snapshot('autoUpdate:status').then((status) => set({ status }), statusFailed);
  },

  install: async () => {
    try {
      await request('autoUpdate:quitAndInstall');
    } catch (e) {
      toast.failure('Could not install the update', e);
    }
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
