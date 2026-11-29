import { toast, ipc } from '@renderer/platform';

/**
 * Copy where another Claude Code session's SendMessage reaches this task:
 * `name [ref]` and `uds:<socket>`, one per line. Both exist only while the
 * task's session runs, and change when it restarts.
 */
export async function copyTaskMessageAddress(taskId: string): Promise<void> {
  const resp = await ipc().getTaskMessageAddresses(taskId);
  if (!resp.success) {
    toast.error('Could not read the message address', { description: resp.error });
    return;
  }
  if (!resp.data) {
    toast.info('No running session to message', {
      description: 'Open the task to start its session, then copy again.',
    });
    return;
  }
  const text = `${resp.data.ref}\n${resp.data.uds}`;
  ipc().clipboardWriteText(text);
  toast.copied('message address', text);
}
