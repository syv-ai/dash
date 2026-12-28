import { z } from 'zod';
import type { IpcFailure } from '../../ipcResponse';
import type { RemoteControlState, RendererSleepReason, TerminalSnapshot } from '../../pty';
import { invoke, returns, send, type DomainContract } from './define';

const id = z.string();
const taskId = z.string();

/** A task's agent pane: its PTY id and grid. */
const agentPaneSchema = z.object({
  id,
  cols: z.number(),
  rows: z.number(),
  isDark: z.boolean().optional(),
});

const sleepReasonSchema = z.enum(['manual', 'auto_sleep'] satisfies RendererSleepReason[]);

/** Terminal lifecycle, input and size, remote control and terminal snapshots. Output and exit are the per-id events `pty:data:<id>` and `pty:exit:<id>`. */
export const ptyContract = {
  /** Attach the task's agent pane to its supervisor job (`jobId`), dispatching one if needed. */
  'pty:startDirect': invoke(
    [agentPaneSchema],
    returns<
      { reattached: boolean; isDirectSpawn: boolean; jobId: string },
      IpcFailure<'UNTRUSTED_ADD_DIR', { folder: string }>
    >(),
  ),
  /** After `pty:startDirect` failed with UNTRUSTED_WORKSPACE: run Claude Code's
   *  trust prompt in the pane. `trusted` once accepted; false if it exited. */
  'pty:trustWorkspace': invoke([agentPaneSchema], returns<{ trusted: boolean }>()),
  'pty:start': invoke(
    [z.object({ id, cwd: z.string(), cols: z.number(), rows: z.number() })],
    returns<{ reattached: boolean; isDirectSpawn: boolean; serializedState?: string }>(),
  ),
  'pty:input': send([z.object({ id, data: z.string() })]),
  'pty:resize': send([z.object({ id, cols: z.number(), rows: z.number() })]),
  /** Answers once the PTY has exited (or its grace window elapsed); a caller
   *  that doesn't respawn into the id need not wait. */
  'pty:kill': invoke([id]),
  /** Put the task to sleep: `claude stop` its supervisor job and kill the
   *  attach client. The next `pty:startDirect` resumes the same session.
   *  `reason` is for telemetry (`session_slept.reason`). */
  'pty:stopSession': invoke([taskId, sleepReasonSchema]),
  /** Stop and forget the task's supervisor job; the next `pty:startDirect` resumes
   *  the same session in a fresh job (picks up env/ports changes). */
  'pty:restartSession': invoke([taskId]),
  'pty:listForTask': invoke(
    [
      taskId,
      z
        .object({
          kinds: z.array(z.enum(['agent', 'bridge', 'shell', 'service'])).optional(),
          featureId: z.string().optional(),
        })
        .optional(),
    ],
    returns<string[]>(),
  ),
  'pty:enableRemoteControl': invoke([id]),
  /** Turn it off: at once with no link; with one, Claude Code's own panel opens in the
   *  task's terminal, where the person disconnects it. */
  'pty:disableRemoteControl': invoke(
    [z.object({ taskId })],
    returns<{ panel: boolean; mayStillBeOn?: true }>(),
  ),
  'pty:getRemoteControlStates': invoke([], returns<Record<string, RemoteControlState>>()),
  'pty:getSnapshot': invoke([id], returns<TerminalSnapshot | null>()),
  'pty:clearSnapshot': invoke([id]),
} satisfies DomainContract<'pty'>;
