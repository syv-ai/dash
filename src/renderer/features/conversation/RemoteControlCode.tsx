import { useRuntime } from '@renderer/state/runtime';
import { useUi } from '@renderer/state/ui';
import { Button } from '@renderer/ui/primitives';

/**
 * Opens the QR code of the task's Remote Control link, under a `text` that
 * gives it. Not under one that gives an earlier link: the code is of the link
 * that works now.
 */
export function RemoteControlCode({ taskId, text }: { taskId: string; text: string }) {
  const isShown = useRuntime((s) => {
    const url = s.remoteControlStates[taskId]?.url;
    return !!url && text.includes(url);
  });
  if (!isShown) return null;
  return (
    <Button
      variant="secondary"
      size="sm"
      onClick={() => useUi.getState().setRemoteControlModalPtyId(taskId)}
    >
      Show QR code
    </Button>
  );
}
