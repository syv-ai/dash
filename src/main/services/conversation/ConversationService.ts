import type { Dock, PanelAction } from '@shared/dock';
import { sessionsByJob } from '@shared/supervisor';
import type { StoredTask } from '@shared/types';
import { databaseService } from '@main/db';
import { claudeVersionFor } from '@main/claudeContract/claudeVersions';
import { reportFindings } from '@main/claudeContract/driftReporter';
import {
  isJobRunning,
  ptyRegistry,
  supervisorService,
  taskSessionService,
  UntrustedWorkspaceError,
} from '@main/services/session';
import { jobOf, keyOf } from '@main/services/claude';
import { telemetryService } from '@main/services/telemetry';
import { InputRefused } from './sessionInput';
import { SessionDock, type DockSession } from './SessionDock';

const isCancelled = (err: unknown) => (err as { code?: unknown } | null)?.code === 'CANCELLED';

/** The task's row in the last listing; none while its job is being replaced. */
function listedRow(task: StoredTask | undefined) {
  const job = jobOf(task);
  return job ? sessionsByJob(supervisorService.getSessions()).get(keyOf(job)) : undefined;
}

/** The session a task's job is, read through the client `attachBridge` keeps for it. */
function sessionOf(taskId: string): DockSession {
  const open: DockSession['open'] = async (hooks) => {
    try {
      return (await taskSessionService.attachBridge(taskId, hooks)) ? 'attached' : 'switching';
    } catch (err) {
      if (isCancelled(err)) return 'closed';
      if (!(err instanceof UntrustedWorkspaceError)) throw err;
    }
    // Its prompt shows in the dock as any other does.
    return (await taskSessionService.runBridgeTrustPrompt(taskId, hooks)) ? open(hooks) : 'closed';
  };
  return {
    open,
    close: () => void taskSessionService.closeBridge(taskId),
    screen: () => ptyRegistry.readScreen(taskId),
    write: (keys) => ptyRegistry.write(taskId, keys),
    name: () => {
      const task = databaseService.getTask(taskId);
      return listedRow(task)?.name ?? task?.name ?? null;
    },
  };
}

/** The docks of the conversations on screen, one per task. */
class ConversationService {
  private readonly docks = new Map<string, SessionDock>();

  constructor() {
    ptyRegistry.onRemoved(({ id, kind, reattach }) => {
      const dock = kind === 'bridge' ? this.docks.get(id) : undefined;
      if (!dock) return;
      if (reattach) dock.reopen();
      else dock.lost();
    });
    // A session that ran as the terminal shows it changes over between turns.
    supervisorService.on('sessions', () => {
      for (const [taskId, dock] of this.docks) {
        if (dock.state.kind === 'switching') this.trySwitch(taskId, dock);
      }
    });
  }

  /** Not one put to sleep or archived meanwhile: attaching would wake it. */
  private trySwitch(taskId: string, dock: SessionDock): void {
    const task = databaseService.getTask(taskId);
    const row = listedRow(task);
    if (!task || databaseService.isTaskShelved(task) || (row && !isJobRunning(row))) dock.lost();
    else if (row) void dock.open();
  }

  /** Attach to the task's session and hear its dock, from what it is now; returns its end. */
  show(taskId: string, onDock: (dock: Dock) => void): () => void {
    const dock = new SessionDock(sessionOf(taskId), onDock, ({ input }) =>
      reportFindings(
        'screen',
        [{ kind: 'unparseable-output', path: input.kind }],
        claudeVersionFor(),
      ),
    );
    this.docks.set(taskId, dock);
    onDock(dock.state);
    void dock.open();
    telemetryService.capture('conversation_opened');
    return () => {
      dock.close();
      if (this.docks.get(taskId) === dock) this.docks.delete(taskId);
    };
  }

  /** Attach what has no session: conversations are shown again. */
  reopenAll(): void {
    for (const dock of this.docks.values()) if (dock.state.kind === 'detached') void dock.open();
  }

  /** Attach again, after its session stopped or its client went. */
  async reopen(taskId: string): Promise<void> {
    await this.dockOf(taskId).open();
  }

  async send(taskId: string, text: string): Promise<void> {
    await this.dockOf(taskId).send(text);
    telemetryService.capture('conversation_message_sent');
  }

  /** Run one of Claude Code's own commands (`/rc`) for the person. */
  async runCommand(taskId: string, command: string): Promise<void> {
    await this.dockOf(taskId).send(command);
  }

  async act(taskId: string, rev: number, action: PanelAction): Promise<void> {
    await this.dockOf(taskId).act(rev, action);
    if (action.do !== 'press' && action.do !== 'type') {
      telemetryService.capture('conversation_prompt_answered', { how: action.do });
    }
  }

  async interrupt(taskId: string): Promise<void> {
    await this.dockOf(taskId).interrupt();
  }

  async cycleMode(taskId: string): Promise<void> {
    await this.dockOf(taskId).cycleMode();
  }

  private dockOf(taskId: string): SessionDock {
    const dock = this.docks.get(taskId);
    if (!dock) throw new InputRefused('GONE');
    return dock;
  }
}

export const conversationService = new ConversationService();
