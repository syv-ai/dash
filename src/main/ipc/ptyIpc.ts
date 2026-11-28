import { handle, on } from './handle';
import { z } from 'zod';
import { parseArgs, parseArgsSafe, errorResponse } from './validate';
import { permissionModeSchema } from '@shared/schemas/task';
import {
  startDirectPty,
  startPty,
  startCommandPty,
  writePty,
  resizePty,
  killPty,
  killPtyAwait,
  killByOwner,
  sendRemoteControl,
  listForTask,
  setInitialPrompt,
  restartTaskSession,
  stopTaskSession,
  runTrustPrompt,
  UntrustedWorkspaceError,
  type PtyKind,
  terminalSnapshotService,
  activityMonitor,
  remoteControlService,
} from '@main/services/session';
import { DatabaseService } from '@main/db';
import { usageLimitService } from '@main/services/usage';
import { contextUsageService } from '@main/services/claude';
import { TelemetryService } from '@main/services/telemetry';
import { ipcError } from '@main/utils/errors';
import type { PermissionMode, RendererSleepReason } from '@shared/types';

const sleepReasonSchema = z.enum(['manual', 'auto_sleep'] satisfies RendererSleepReason[]);

/** `TerminalSnapshot` (@shared/types): what the pane serialises as it unloads. */
const terminalSnapshotSchema = z.object({
  version: z.literal(1),
  createdAt: z.string(),
  cols: z.number(),
  rows: z.number(),
  data: z.string(),
});

export function registerPtyIpc(): void {
  handle(
    'pty:startDirect',
    async (
      event,
      args: {
        id: string;
        cwd: string;
        cols: number;
        rows: number;
        permissionMode?: PermissionMode;
        isDark?: boolean;
      },
    ) => {
      try {
        parseArgs(
          'pty:startDirect',
          z.looseObject({
            id: z.string(),
            cwd: z.string(),
            cols: z.number(),
            rows: z.number(),
            permissionMode: permissionModeSchema.optional(),
            isDark: z.boolean().optional(),
          }),
          args,
        );
        // The agent PTY id is the bare task id; main reads the task's cwd,
        // name, model, permission mode and recorded supervisor job from the DB
        // (startTaskSession), so the renderer's cwd/permissionMode are not
        // used. A missing or too-old CLI is refused there (UNSUPPORTED_CLI):
        // the renderer normally never gets here (MainContent gates on
        // detectClaude), so that is the defense in depth that keeps a stale
        // renderer from falling back to a shell in the task pane.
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
    async (event, args: { id: string; cols: number; rows: number; isDark?: boolean }) => {
      try {
        parseArgs(
          'pty:trustWorkspace',
          z.looseObject({
            id: z.string(),
            cols: z.number(),
            rows: z.number(),
            isDark: z.boolean().optional(),
          }),
          args,
        );
        const trusted = await runTrustPrompt({ ...args, sender: event.sender });
        return { success: true, data: { trusted } };
      } catch (error) {
        return errorResponse(error);
      }
    },
  );

  handle(
    'pty:start',
    async (event, args: { id: string; cwd: string; cols: number; rows: number }) => {
      try {
        parseArgs(
          'pty:start',
          z.looseObject({ id: z.string(), cwd: z.string(), cols: z.number(), rows: z.number() }),
          args,
        );
        const result = await startPty({
          ...args,
          sender: event.sender,
        });
        return { success: true, data: result };
      } catch (error) {
        return errorResponse(error);
      }
    },
  );

  // Fire-and-forget channels (`on` instead of `handle`)
  on('pty:input', (_event, args: { id: string; data: string }) => {
    const v = parseArgsSafe('pty:input', z.looseObject({ id: z.string(), data: z.string() }), args);
    if (v === undefined) return;
    writePty(args.id, args.data);
  });

  on('pty:resize', (_event, args: { id: string; cols: number; rows: number }) => {
    const v = parseArgsSafe(
      'pty:resize',
      z.looseObject({ id: z.string(), cols: z.number(), rows: z.number() }),
      args,
    );
    if (v === undefined) return;
    resizePty(args.id, args.cols, args.rows);
  });

  on('pty:kill', (_event, id: string) => {
    const v = parseArgsSafe('pty:kill', z.string(), id);
    if (v === undefined) return;
    killPty(id);
  });

  // Awaitable kill: resolves only after the child has exited (or the grace
  // window elapsed). The renderer awaits this before respawning so a fresh
  // `claude --resume` never races the dying process for the session jsonl.
  handle('pty:kill-await', async (_event, id: string) => {
    try {
      parseArgs('pty:kill-await', z.string(), id);
      await killPtyAwait(id);
      return { success: true };
    } catch (error) {
      return errorResponse(error);
    }
  });

  // Put the task to sleep: `claude stop` its supervisor job (the attach
  // client goes with it). Killing the agent PTY alone only detaches the
  // client — the session keeps running — so the renderer's "Put to sleep"
  // path calls this instead of pty:kill.
  handle('pty:stopSession', async (_event, taskId: string, reason: unknown) => {
    try {
      parseArgs('pty:stopSession', z.string(), taskId);
      await stopTaskSession(taskId, parseArgs('pty:stopSession', sleepReasonSchema, reason));
      return { success: true };
    } catch (error) {
      return errorResponse(error);
    }
  });

  // Re-dispatch the task's session (stop + rm; the next startDirect resumes
  // the same session id in a fresh job with a fresh environment). The
  // renderer's restart path awaits this before re-attaching.
  handle('pty:restartSession', async (_event, taskId: string) => {
    try {
      parseArgs('pty:restartSession', z.string(), taskId);
      await restartTaskSession(taskId);
      return { success: true };
    } catch (error) {
      return errorResponse(error);
    }
  });

  // Snapshot handlers (shell and service tabs; agent panes repaint on attach)
  handle('pty:snapshot:get', async (_event, id: string) => {
    try {
      parseArgs('pty:snapshot:get', z.string(), id);
      const data = await terminalSnapshotService.getSnapshot(id);
      return { success: true, data };
    } catch (error) {
      return errorResponse(error);
    }
  });

  on('pty:snapshot:save', (_event, id, payload) => {
    try {
      const v = parseArgsSafe('pty:snapshot:save', z.tuple([z.string(), terminalSnapshotSchema]), [
        id,
        payload,
      ]);
      if (v === undefined) return;
      void terminalSnapshotService.saveSnapshot(...v);
    } catch {
      // Best effort — fire-and-forget from beforeunload
    }
  });

  handle('pty:snapshot:clear', async (_event, id: string) => {
    try {
      parseArgs('pty:snapshot:clear', z.string(), id);
      await terminalSnapshotService.deleteSnapshot(id);
      return { success: true };
    } catch (error) {
      return errorResponse(error);
    }
  });

  // Store task context prompt in DB for SessionStart hook injection
  handle('pty:writeTaskContext', (_event, args: { taskId: string; prompt: string }) => {
    try {
      parseArgs(
        'pty:writeTaskContext',
        z.looseObject({ taskId: z.string(), prompt: z.string() }),
        args,
      );
      DatabaseService.setTaskContextPrompt(args.taskId, args.prompt);
      return { success: true };
    } catch (error) {
      return errorResponse(error);
    }
  });

  // Stash the task's initial prompt so the first `claude` spawn auto-submits it
  // (positional arg, submitted once the trust gate clears) instead of injecting
  // it as silent SessionStart context the agent never acts on. One-shot: consumed
  // by the first startDirectPty for the task. Must be set before the terminal
  // mounts, which the renderer guarantees by awaiting this in createTask.
  handle('pty:setInitialPrompt', (_event, args: { taskId: string; prompt: string }) => {
    try {
      parseArgs(
        'pty:setInitialPrompt',
        z.looseObject({ taskId: z.string(), prompt: z.string() }),
        args,
      );
      setInitialPrompt(args.taskId, args.prompt);
      return { success: true };
    } catch (error) {
      return errorResponse(error);
    }
  });

  // Activity monitor
  handle('pty:activity:getAll', () => {
    return { success: true, data: activityMonitor.getAll() };
  });

  // Remote control
  handle('pty:remoteControl:enable', (_event, ptyId: string) => {
    try {
      parseArgs('pty:remoteControl:enable', z.string(), ptyId);
      sendRemoteControl(ptyId);
      return { success: true };
    } catch (error) {
      return errorResponse(error);
    }
  });

  handle('pty:remoteControl:getAllStates', () => {
    return { success: true, data: remoteControlService.getAllStates() };
  });

  // Status line data (context + cost + rate limits)
  handle('pty:statusLine:getAll', () => {
    return { success: true, data: contextUsageService.getAllStatusLine() };
  });

  // The account's usage limit hit, or null (UsageLimitService)
  handle('pty:usageLimit:get', () => ({ success: true, data: usageLimitService.get() }));

  handle(
    'pty:listForTask',
    (_event, taskId: string, opts?: { kinds?: PtyKind[]; featureId?: string }) => {
      try {
        parseArgs('pty:listForTask', z.string(), taskId);
        parseArgs(
          'pty:listForTask',
          z
            .looseObject({
              kinds: z.array(z.enum(['agent', 'shell', 'tui', 'service'])).optional(),
              featureId: z.string().optional(),
            })
            .optional(),
          opts,
        );
        return { success: true, data: listForTask(taskId, opts) };
      } catch (error) {
        return errorResponse(error);
      }
    },
  );

  handle(
    'pty:startCommand',
    async (
      event,
      opts: {
        id: string;
        command: string;
        args: string[];
        cwd: string;
        cols: number;
        rows: number;
        env?: Record<string, string>;
        taskId: string;
        featureId: string;
      },
    ) => {
      try {
        parseArgs(
          'pty:startCommand',
          z.looseObject({
            id: z.string(),
            command: z.string(),
            args: z.array(z.string()),
            cwd: z.string(),
            cols: z.number(),
            rows: z.number(),
            env: z.record(z.string(), z.string()).optional(),
            taskId: z.string(),
            featureId: z.string(),
          }),
          opts,
        );
        const result = await startCommandPty({ ...opts, owner: event.sender });
        return { success: true, data: result };
      } catch (error) {
        return errorResponse(error);
      }
    },
  );
}
