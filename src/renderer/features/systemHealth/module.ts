import { MemoryStick } from 'lucide-react';
import type { MemoryAlert } from '@shared/systemHealth';
import { memoryWarningCopy } from './memoryWarning';
import { bus, onSelect, track, toast, type StoreModule } from '@renderer/platform';
import { useSettings } from '@renderer/state/settings';
import { idleTasksNow, sleepIdleTasks, useSystemHealthStore } from './systemHealthStore';

const TOAST_KEY = 'memory-warning';

function actOnWarning(): void {
  track('memory_warning_acted', { task_count: sleepIdleTasks() });
}

/** The newest alert waiting for Dash to get focus (main raised a desktop
 *  notification meanwhile); shown then, with the idle count of that moment. */
let pending: MemoryAlert | null = null;

function onAlert(alert: MemoryAlert): void {
  if (document.hasFocus()) {
    showWarning(alert);
    return;
  }
  if (!pending) {
    window.addEventListener(
      'focus',
      () => {
        const next = pending;
        pending = null;
        if (next) showWarning(next);
      },
      { once: true },
    );
  }
  pending = alert;
}

function showWarning(alert: MemoryAlert): void {
  const copy = memoryWarningCopy(alert, idleTasksNow().length);
  if (copy.action) {
    toast.offer(copy.title, {
      key: TOAST_KEY,
      icon: MemoryStick,
      description: copy.description,
      action: { label: copy.action, onClick: actOnWarning },
    });
  } else {
    toast.warning(copy.title, { key: TOAST_KEY, description: copy.description, lasting: true });
  }
}

/**
 * Settings → System health: turns its alerts into a toast that offers to put
 * the idle tasks to sleep (while Dash is in the background main raises a
 * desktop notification instead, and the toast waits for focus), and keeps
 * its snapshots for the sidebar's health icon (`useSystemHealthStore`).
 * Main gets the settings from settingsSync.
 */
export const systemHealthModule: StoreModule = {
  name: 'systemHealth',
  after: ['settings'],
  init({ add }) {
    // An icon turned off forgets its reading; turned back on, it waits for a fresh one.
    add(
      onSelect(
        useSettings,
        (st) => st.systemHealthIcon,
        (indicator) => {
          if (!indicator) useSystemHealthStore.getState().setSnapshot(null);
        },
      ),
    );
    add(bus.on('systemHealth:alert', onAlert));
    add(
      bus.on('systemHealth:snapshot', (snapshot) =>
        useSystemHealthStore.getState().setSnapshot(snapshot),
      ),
    );
  },
};
