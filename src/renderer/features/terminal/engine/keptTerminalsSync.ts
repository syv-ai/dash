import { anyOf, onSelect, shallowEqual, type Unsubscribe } from '@renderer/platform';
import { useRuntime } from '@renderer/state/runtime';
import { useSettings } from '@renderer/state/settings';
import { sessionRegistry } from './SessionRegistry';

/** Remote control is on: main drops that state with the attach client. */
const remoteControlOn = (id: string) => !!useRuntime.getState().remoteControlStates[id];

/**
 * Applies the "Terminals kept ready" setting and keeps the terminals of tasks
 * with remote control on (see keptTerminals.ts). Lowering the count, or
 * turning remote control off, disposes the extra terminals at once.
 */
export function syncKeptTerminals(): Unsubscribe {
  return onSelect(
    anyOf(useSettings, useRuntime),
    () => [useSettings.getState().terminalsKeptReady, useRuntime.getState().remoteControlStates],
    ([keptReady]) => sessionRegistry.setKeptReady(keptReady as number, remoteControlOn),
    { immediate: true, equals: shallowEqual },
  );
}
