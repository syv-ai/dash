import { TASKS_COMMAND } from '@shared/conversation/commandNames';
import type { Dock, PanelAction, SessionVersion } from '@shared/conversation/dock';
import type { Panel } from '@shared/conversation/panel';
import { typedMessage, type Message } from '@shared/message';
import { databaseService } from '@main/db';
import { claudeVersionFor, isNewerVersion } from '@main/claudeContract/claudeVersions';
import { reportFindings } from '@main/claudeContract/driftReporter';
import type { DriftFinding } from '@main/claudeContract/types';
import { CHECKED_VERSION, scriptIn, viewIn } from '@main/claudeContract/screenReader';
import {
  isJobRunning,
  ptyRegistry,
  supervisorService,
  taskSessionService,
  UntrustedWorkspaceError,
} from '@main/services/session';
import { telemetryService } from '@main/services/telemetry';
import { liveConversations } from './LiveConversations';
import { listedRow } from './listedRow';
import { InputRefused } from './sessionInput';
import { SessionDock, type DockSession } from './SessionDock';

const isCancelled = (err: unknown) => (err as { code?: unknown } | null)?.code === 'CANCELLED';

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

/** The mod posts as a session starts and again to a Dash that restarted, both within this. */
const MOD_SPOKEN_MS = 30_000;

/** Tells of what Dash couldn't make out of a session, never what it said. */
const reportUnread = (taskId: string, ...[source, finding]: Unread) =>
  reportFindings(source, [finding], claudeVersionFor(taskId));
type Unread = [source: 'screen' | 'mod', finding: DriftFinding];

/** The Claude Code a task's session runs, against the one Dash's reading was checked with. */
function versionOf(taskId: string): SessionVersion {
  const version = claudeVersionFor(taskId);
  const checked = CHECKED_VERSION;
  return { version, checked, isUntested: isNewerVersion(version, checked) };
}

/** What the person did, as telemetry names it. */
type Input = 'send' | 'takeBack' | 'interrupt' | 'cycleMode' | PanelAction['do'];

/** The docks of the conversations on screen, one per task. */
class ConversationService {
  private readonly docks = new Map<string, SessionDock>();
  private readonly shownAt = new Map<string, number>();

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
  show(taskId: string, onDock: (dock: Dock, claude: SessionVersion) => void): () => void {
    const publish = (dock: Dock) => onDock(dock, versionOf(taskId));
    const dock = new SessionDock(sessionOf(taskId), publish, ({ input }) =>
      reportUnread(taskId, 'screen', { kind: 'unparseable-output', path: input.kind }),
    );
    this.docks.set(taskId, dock);
    this.shownAt.set(taskId, Date.now());
    publish(dock.state);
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

  async send(taskId: string, message: Message): Promise<void> {
    const dock = this.dockOf(taskId);
    this.checkReading(taskId, dock.state);
    await this.counted('send', dock.send(message));
    telemetryService.capture('conversation_message_sent');
  }

  async takeBack(taskId: string): Promise<void> {
    await this.counted('takeBack', this.dockOf(taskId).takeBack());
  }

  /** Run one of Claude Code's own commands (`/rc`) for the person. */
  async runCommand(taskId: string, command: string): Promise<void> {
    await this.dockOf(taskId).send(typedMessage(command));
  }

  /** Open what Claude Code shows of a script that runs: its output, and how to stop it. Of several, their list stays open where none is surely it. */
  async showScript(taskId: string, command: string): Promise<void> {
    const dock = this.dockOf(taskId);
    await dock.send(typedMessage(TASKS_COMMAND));
    telemetryService.capture('conversation_script_shown');
    for (const find of [(panel: Panel) => scriptIn(panel, command), viewIn]) {
      const open = dock.state;
      const option = open.kind === 'panel' ? find(open.panel) : null;
      if (open.kind !== 'panel' || !option) return;
      await dock.act(open.rev, { do: 'pick', keys: [option.key], label: option.label });
    }
  }

  async act(taskId: string, rev: number, action: PanelAction): Promise<void> {
    await this.counted(action.do, this.dockOf(taskId).act(rev, action));
    if (action.do === 'pick' || action.do === 'enter' || action.do === 'cancel') {
      telemetryService.capture('conversation_prompt_answered', { how: action.do });
    }
  }

  async interrupt(taskId: string): Promise<void> {
    await this.counted('interrupt', this.dockOf(taskId).interrupt());
  }

  async cycleMode(taskId: string): Promise<void> {
    await this.counted('cycleMode', this.dockOf(taskId).cycleMode());
  }

  /**
   * What fails without a word, looked at as the person sends a message: then the
   * box stands still and empty. It always says the mode, and the mod has spoken.
   */
  private checkReading(taskId: string, dock: Dock): void {
    if (dock.kind === 'compose' && dock.mode === null) {
      reportUnread(taskId, 'screen', { kind: 'unparseable-output', path: 'compose.mode' });
    }
    const isSettled = Date.now() - (this.shownAt.get(taskId) ?? Date.now()) > MOD_SPOKEN_MS;
    if (isSettled && !liveConversations.commandsOf(taskId)) {
      reportUnread(taskId, 'mod', { kind: 'missing-field', path: 'commands' });
    }
  }

  /** `input`, counted where the session didn't take it: more of those after a Claude Code release is a key that changed. */
  private async counted(what: Input, input: Promise<void>): Promise<void> {
    try {
      await input;
    } catch (err) {
      if (err instanceof InputRefused && err.reason === 'NOT_TAKEN') {
        telemetryService.capture('conversation_input_refused', { do: what });
      }
      throw err;
    }
  }

  private dockOf(taskId: string): SessionDock {
    const dock = this.docks.get(taskId);
    if (!dock) throw new InputRefused('GONE');
    return dock;
  }
}

export const conversationService = new ConversationService();
