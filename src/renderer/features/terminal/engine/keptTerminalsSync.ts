import { onSelect, type Unsubscribe } from '@renderer/platform';
import { useSettings } from '@renderer/state/settings';
import { sessionRegistry } from './SessionRegistry';

/**
 * Applies the "Terminals kept ready" setting (see keptTerminals.ts). Lowering
 * the count disposes the extra terminals at once.
 */
export function syncKeptTerminals(): Unsubscribe {
  return onSelect(
    useSettings,
    (s) => s.terminalsKeptReady,
    (keptReady) => sessionRegistry.setKeptReady(keptReady),
    { immediate: true },
  );
}
