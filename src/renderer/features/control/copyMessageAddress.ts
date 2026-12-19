import { ipc, toast, unwrap } from '@renderer/platform';

/**
 * Copy where another Claude Code session's SendMessage reaches this task:
 * `name [ref]` and `uds:<socket>`, one per line. Both exist only while the
 * task's session runs, and change when it restarts.
 */
export async function copyTaskMessageAddress(taskId: string): Promise<void> {
  let address;
  try {
    address = unwrap(await ipc().getTaskMessageAddresses(taskId));
  } catch (error) {
    toast.failure('Could not read the message address', error);
    return;
  }
  if (!address) {
    toast.info('No running session to message', {
      description: 'Open the task to start its session, then copy again.',
    });
    return;
  }
  const text = `${address.ref}\n${address.uds}`;
  ipc().send('app:clipboardWriteText', text);
  toast.copied('message address', text);
}
