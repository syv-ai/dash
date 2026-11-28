import { handle, on } from './handle';
import { z } from 'zod';
import { errorResponse } from './validate';
import { permissionModeSchema } from '@shared/schemas/task';
import {
  startDirectPty,
  startPty,
  writePty,
  resizePty,
  killPty,
  killPtyAwait,
  sendRemoteControl,
  listForTask,
  restartTaskSession,
  stopTaskSession,
  runTrustPrompt,
  UntrustedWorkspaceError,
  terminalSnapshotService,
  activityMonitor,
  remoteControlService,
} from '@main/services/session';
import { usageLimitService } from '@main/services/usage';
import { contextUsageService } from '@main/services/claude';
import { TelemetryService } from '@main/services/telemetry';
import { ipcError } from '@main/utils/errors';
import type { RendererSleepReason } from '@shared/types';

const sleepReasonSchema = z.enum(['manual', 'auto_sleep'] satisfies RendererSleepReason[]);

export function registerPtyIpc(): void {
  handle(
    'pty:startDirect',
    [
      z.looseObject({
        id: z.string(),
        cwd: z.string(),
        cols: z.number(),
        rows: z.number(),
        permissionMode: permissionModeSchema.optional(),
        isDark: z.boolean().optional(),
      }),
    ],
    async (event, args) => {
      try {
        // Main reads the task's cwd, model, mode and job from the DB
        // (startTaskSession), not the renderer's. A missing or too-old CLI is
        // refused there (UNSUPPORTED_CLI): defense in depth, so a stale renderer
        // never falls back to a shell in the task pane.
        const result = await startDirectPty({
          id: args.id,
          cols: args.cols,
          rows: args.rows,
          isDark: args.isDark,
          sender: event.sender,
        });
        TelemetryService.capture('terminal_started');
        return { success: true, data: result };
      } catch (error) {
        if (error instanceof UntrustedWorkspaceError) {
          // The pane runs the same trust prompt for both, in `root`; an
          // added folder is named, since it isn't the task's own.
          return error.kind === 'addDir'
            ? {
                success: false,
                error: error.message,
                code: 'UNTRUSTED_ADD_DIR',
                data: { folder: error.root },
              }
            : ipcError(error.message, 'UNTRUSTED_WORKSPACE');
        }
        return errorResponse(error);
      }
    },
  );

  // Show Claude Code's trust prompt in the task pane after a dispatch was
  // refused as untrusted; resolves once it is accepted or abandoned.
  handle(
    'pty:trustWorkspace',
    [
      z.looseObject({
        id: z.string(),
        cols: z.number(),
        rows: z.number(),
        isDark: z.boolean().optional(),
      }),
    ],
    async (event, args) => {
      const trusted = await runTrustPrompt({ ...args, sender: event.sender });
      return { success: true, data: { trusted } };
    },
  );

  handle(
    'pty:start',
    [z.looseObject({ id: z.string(), cwd: z.string(), cols: z.number(), rows: z.number() })],
    async (event, args) => {
      const result = await startPty({
        ...args,
        sender: event.sender,
      });
      return { success: true, data: result };
    },
  );

  // Fire-and-forget channels (`on` instead of `handle`)
  on('pty:input', [z.looseObject({ id: z.string(), data: z.string() })], (_event, { id, data }) => {
    writePty(id, data);
  });

  on(
    'pty:resize',
    [z.looseObject({ id: z.string(), cols: z.number(), rows: z.number() })],
    (_event, { id, cols, rows }) => resizePty(id, cols, rows),
  );

  on('pty:kill', [z.string()], (_event, id) => killPty(id));

  // Awaitable kill: resolves only after the child has exited (or the grace
  // window elapsed). The renderer awaits this before respawning so a fresh
  // `claude --resume` never races the dying process for the session jsonl.
  handle('pty:kill-await', [z.string()], async (_event, id) => {
    await killPtyAwait(id);
    return { success: true };
  });

  // `claude stop` the supervisor job: killing the agent PTY alone only detaches
  // the client, and the session keeps running.
  handle('pty:stopSession', [z.string(), sleepReasonSchema], async (_event, taskId, reason) => {
    await stopTaskSession(taskId, reason);
    return { success: true };
  });

  // Re-dispatch the task's session (stop + rm; the next startDirect resumes
  // the same session id in a fresh job with a fresh environment). The
  // renderer's restart path awaits this before re-attaching.
  handle('pty:restartSession', [z.string()], async (_event, taskId) => {
    await restartTaskSession(taskId);
    return { success: true };
  });

  // Snapshot handlers (shell and service tabs; agent panes repaint on attach)
  handle('pty:snapshot:get', [z.string()], async (_event, id) => {
    const data = await terminalSnapshotService.getSnapshot(id);
    return { success: true, data };
  });

  handle('pty:snapshot:clear', [z.string()], async (_event, id) => {
    await terminalSnapshotService.deleteSnapshot(id);
    return { success: true };
  });

  handle('pty:activity:getAll', () => {
    return { success: true, data: activityMonitor.getAll() };
  });

  handle('pty:remoteControl:enable', [z.string()], (_event, ptyId) => {
    sendRemoteControl(ptyId);
    return { success: true };
  });

  handle('pty:remoteControl:getAllStates', () => {
    return { success: true, data: remoteControlService.getAllStates() };
  });

  handle('pty:statusLine:getAll', () => {
    return { success: true, data: contextUsageService.getAllStatusLine() };
  });

  handle('pty:usageLimit:get', () => ({ success: true, data: usageLimitService.get() }));

  handle(
    'pty:listForTask',
    [
      z.string(),
      z
        .looseObject({
          kinds: z.array(z.enum(['agent', 'shell', 'tui', 'service'])).optional(),
          featureId: z.string().optional(),
        })
        .optional(),
    ],
    (_event, taskId, opts) => {
      return { success: true, data: listForTask(taskId, opts) };
    },
  );
}
