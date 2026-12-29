import { MemoryStick } from 'lucide-react';
import type { MemoryAlert, SystemHealthSnapshot } from '@shared/systemHealth';
import { memoryWarningCopy } from './memoryWarning';
import { caughtAs } from '@shared/caught';
import { bus, onSelect, snapshot, track, toast, type StoreModule } from '@renderer/platform';
import { useSettings } from '@renderer/state/settings';
import { idleTasksNow, sleepIdleTasks, useSystemHealthStore } from './systemHealthStore';

const TOAST_KEY = 'memory-warning';

function actOnWarning(): void {
  track('memory_warning_acted', { source: 'warning', task_count: sleepIdleTasks() });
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
 * System health: its alerts become a toast offering to sleep the idle tasks
 * (in the background main raises a desktop notification and the toast waits
 * for focus), and its snapshots feed the sidebar's health icon.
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
    // The newest alert waiting for Dash to get focus (main raised a desktop
    // notification meanwhile); shown then, with the idle count of that moment.
    let pending: MemoryAlert | null = null;
    const onFocus = () => {
      const next = pending;
      pending = null;
      if (next) showWarning(next);
    };
    window.addEventListener('focus', onFocus);
    add(() => window.removeEventListener('focus', onFocus));
    add(
      bus.on('systemHealth:alert', (alert) => {
        if (document.hasFocus()) showWarning(alert);
        else pending = alert;
      }),
    );
    let heard = false;
    const receive = (next: SystemHealthSnapshot | null) => {
      heard = true;
      useSystemHealthStore.getState().setSnapshot(next);
    };
    add(bus.on('systemHealth:snapshot', receive));
    // The last sample, for a page that has just opened; the next one can be a minute away.
    void snapshot('systemHealth:snapshot').then(
      (last) => {
        if (last && !heard) receive(last);
      },
      caughtAs('systemHealth.snapshot', undefined),
    );
  },
};
