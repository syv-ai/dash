import { RemoteControlModal } from '@renderer/features/terminal/views';
import { useRuntime } from '@renderer/state/runtime';
import { useUi } from '@renderer/state/ui';

/** The remote-control dialog, for `remoteControlModalPtyId`'s session. */
export function RemoteControlHost() {
  const ptyId = useUi((s) => s.remoteControlModalPtyId);
  if (!ptyId) return null;
  return <RemoteControl ptyId={ptyId} />;
}

function RemoteControl({ ptyId }: { ptyId: string }) {
  const state = useRuntime((s) => s.remoteControlStates[ptyId] ?? null);
  const setPtyId = useUi((s) => s.setRemoteControlModalPtyId);
  return <RemoteControlModal ptyId={ptyId} state={state} onClose={() => setPtyId(null)} />;
}
