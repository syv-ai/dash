/**
 * The control API as the renderer sees it: its launcher path and whether it
 * runs on this platform (fixed for the app's lifetime: one fetch, shared),
 * and the prompt `dashctl` raises from outside Dash when orchestrator access
 * is off (main closes one nobody answered in time).
 */
import { create } from 'zustand';
import type { ControlInfo } from '@shared/types';
import { bus, createResource, ipc, useResource, type StoreModule } from '@renderer/platform';
import { useSettings } from '@renderer/state/settings';

const INFO = 'info' as const;

/** Null when main could not say; a failed load is tried again by the next reader. */
export const controlInfo = createResource<typeof INFO, ControlInfo | null>({
  name: 'control.info',
  key: () => INFO,
  fetch: async () => {
    const res = await ipc().getControlInfo();
    return res.success && res.data ? res.data : null;
  },
});

/** Null until loaded; every Dash access toggle stays hidden until `supported` is true. */
export function useControlInfo(): ControlInfo | null {
  return useResource(controlInfo, INFO).data ?? null;
}

/** The open access request, if any. */
export const useAccessRequest = create<{ requestId: string | null }>(() => ({ requestId: null }));

/** Answer the open request: Allow also turns the Settings switch on; Deny leaves it off. */
export function answerAccessRequest(allowed: boolean): void {
  const { requestId } = useAccessRequest.getState();
  if (requestId === null) return;
  if (allowed) useSettings.getState().setOrchestratorAccess(true);
  ipc().answerOrchestratorAccess({ id: requestId, allowed });
  useAccessRequest.setState({ requestId: null });
}

export const controlModule: StoreModule = {
  name: 'control',
  after: ['settings'],
  init({ add }) {
    add(
      bus.on('app:orchestratorAccessRequest', ({ id }) =>
        useAccessRequest.setState({ requestId: id }),
      ),
    );
    add(
      bus.on('app:orchestratorAccessRequestEnded', ({ id }) =>
        useAccessRequest.setState(({ requestId }) => ({
          requestId: requestId === id ? null : requestId,
        })),
      ),
    );
  },
};
