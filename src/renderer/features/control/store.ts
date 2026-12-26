/**
 * The control API as the renderer sees it: its launcher path and whether it
 * runs on this platform (fixed for the app's lifetime: one fetch, shared),
 * and the prompt `dashctl` raises from outside Dash when orchestrator access
 * is off (main closes one nobody answered in time).
 */
import { create } from 'zustand';
import type { ControlInfo } from '@shared/control';
import {
  bus,
  createResource,
  ipc,
  request,
  useResource,
  type StoreModule,
} from '@renderer/platform';
import { useSettings } from '@renderer/state/settings';

const INFO = 'info' as const;

/** A failed load (refused or thrown) is tried again by the next reader. */
export const controlInfo = createResource<typeof INFO, ControlInfo>({
  name: 'control.info',
  key: () => INFO,
  fetch: () => request('app:getControlInfo'),
});

/** Null until loaded (or when main could not say); every Dash access toggle stays hidden until `supported` is true. */
export function useControlInfo(): ControlInfo | null {
  return useResource(controlInfo, INFO).data ?? null;
}

/** The open access request, if any, and whether it is answered. */
export const useAccessRequest = create<{ requestId: string | null; answered: boolean }>(() => ({
  requestId: null,
  answered: false,
}));

/** Answer request `id` as it is chosen: Allow also turns the Settings switch
 *  on; Deny leaves it off. The first answer holds. The prompt stays up for its
 *  exit (`endAccessRequest`). */
export function answerAccessRequest(id: string, allowed: boolean): void {
  const { requestId, answered } = useAccessRequest.getState();
  if (requestId !== id || answered) return;
  useAccessRequest.setState({ answered: true });
  if (allowed) useSettings.getState().setOrchestratorAccess(true);
  ipc().send('app:orchestratorAccessAnswer', { id, allowed });
}

/** Close request `id`'s prompt (its exit has run, or main ended it); a newer one stays. */
export function endAccessRequest(id: string): void {
  useAccessRequest.setState((s) => (s.requestId === id ? { requestId: null, answered: false } : s));
}

export const controlModule: StoreModule = {
  name: 'control',
  after: ['settings'],
  init({ add }) {
    // Read ahead: a dialog's Dash access row is there in its first frame.
    void controlInfo.ensure(INFO);
    add(
      bus.on('app:orchestratorAccessRequest', ({ id }) => {
        // A newer request takes the prompt: an unanswered one is denied, so
        // its `dashctl` hears now instead of at main's timeout.
        const open = useAccessRequest.getState().requestId;
        if (open !== null) answerAccessRequest(open, false);
        useAccessRequest.setState({ requestId: id, answered: false });
      }),
    );
    add(bus.on('app:orchestratorAccessRequestEnded', ({ id }) => endAccessRequest(id)));
  },
};
