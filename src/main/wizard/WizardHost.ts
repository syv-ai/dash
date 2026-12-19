import { mainWindow } from '@main/utils/appWindow';
import { sendTo } from '@main/utils/broadcast';
import { IpcWizardChannel } from './WizardChannel';
import type { WizardIo } from './WizardOrchestrator';
import type { PortsViewToMain } from '@shared/portsWizardProtocol';

export interface WizardHandle {
  start(): Promise<void>;
  teardown(): Promise<void>;
}

export interface StartOpts {
  featureId: string;
  taskId: string;
  projectId: string;
  createWizard(io: WizardIo): WizardHandle;
}

/** One wizard's lifecycle within the host, one state per engagement:
 *  `pending` (start in flight, recorded synchronously so the renderer's
 *  task-switch effect can't race in a second), `active` (its toast is live),
 *  `suppressed` (finished this session; a restart asks again). A failed start
 *  is removed, so switching tasks retries. */
type EngagementState = 'pending' | 'active' | 'suppressed';
interface Engagement {
  state: EngagementState;
  wizard?: WizardHandle;
  channel?: IpcWizardChannel;
}

/** Hosts wizard flows whose UI is a persistent renderer toast: the orchestrator's
 *  messages go out as `wizard:show`, the choices come back via
 *  `routeMessage`. Engagements are keyed `${featureId}:${taskId}`. */
export class WizardHost {
  private engagements = new Map<string, Engagement>();
  // "Not now", per `${featureId}:${projectId}`: session-only, unlike "Never"
  // (feature_dismissals), but it spans the project's tasks so siblings don't re-prompt.
  private snoozedProjects = new Set<string>();
  private reloadWork: Promise<void> | null = null;

  private key(featureId: string, taskId: string): string {
    return `${featureId}:${taskId}`;
  }

  private projectKey(featureId: string, projectId: string): string {
    return `${featureId}:${projectId}`;
  }

  isActive(featureId: string, taskId: string): boolean {
    return this.engagements.has(this.key(featureId, taskId));
  }

  /** True when the user picked "Not now" for any task in this project this session. */
  isProjectSnoozed(featureId: string, projectId: string): boolean {
    return this.snoozedProjects.has(this.projectKey(featureId, projectId));
  }

  /** True only while a wizard is genuinely running (pending or active). */
  isLive(featureId: string, taskId: string): boolean {
    const state = this.engagements.get(this.key(featureId, taskId))?.state;
    return state === 'pending' || state === 'active';
  }

  async start(opts: StartOpts): Promise<{ taskId: string }> {
    const key = this.key(opts.featureId, opts.taskId);
    let registered = false;
    const channel = new IpcWizardChannel((msg) => {
      const win = mainWindow();
      if (win) sendTo(win, 'wizard:show', { featureId: opts.featureId, taskId: opts.taskId, msg });
    });
    // With its channel from the start, so a choice made on a screen shown during
    // start() reaches the wizard.
    this.engagements.set(key, { state: 'pending', channel });

    try {
      const wizard = opts.createWizard({
        channel,
        onTeardown: (reason) => {
          const win = mainWindow();
          if (win) {
            sendTo(win, 'wizard:dismiss', { featureId: opts.featureId, taskId: opts.taskId });
          }
          if (!registered) return;
          // A clean exit suppresses a restart for the session; an 'error' frees
          // the key so the user can retry by switching back to the task.
          if (reason === 'error') this.engagements.delete(key);
          else this.engagements.set(key, { state: 'suppressed' });
          // "Not now" snoozes the whole project, not only this task.
          if (reason === 'not-now') {
            this.snoozedProjects.add(this.projectKey(opts.featureId, opts.projectId));
          }
        },
      });
      await wizard.start();

      this.engagements.set(key, { state: 'active', wizard, channel });
      registered = true;

      return { taskId: opts.taskId };
    } catch (err) {
      this.engagements.delete(key);
      throw err;
    }
  }

  routeMessage(featureId: string, taskId: string, msg: PortsViewToMain): void {
    this.engagements.get(this.key(featureId, taskId))?.channel?.receive(msg);
  }

  /** Tear down a deleted task's wizard so its toast doesn't point at a gone task. */
  async cancelForTask(taskId: string): Promise<void> {
    await Promise.all(
      [...this.engagements.entries()]
        .filter(([key, e]) => key.endsWith(`:${taskId}`) && e.state === 'active')
        .map(async ([, e]) => {
          try {
            await e.wizard!.teardown();
          } catch {
            /* best effort */
          }
        }),
    );
  }

  /** Renderer reload (Cmd+R): tear down every wizard and forget all engagements,
   *  so what is still relevant is re-offered on remount. */
  async handleRendererReload(): Promise<void> {
    const work = (async () => {
      const live = [...this.engagements.values()].filter((e) => e.state === 'active');
      await Promise.all(
        live.map(async (e) => {
          try {
            await e.wizard!.teardown();
          } catch {
            /* best effort */
          }
        }),
      );
      this.engagements.clear();
      this.snoozedProjects.clear();
    })();
    this.reloadWork = work;
    await work;
  }

  reloadSettled(): Promise<void> {
    return this.reloadWork ?? Promise.resolve();
  }
}
