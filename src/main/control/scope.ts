import type { Project, Task } from '@shared/types';
import { isOrchestratorTask } from '@shared/orchestrator';
import type { Caller, CallerKind } from '@main/utils/callers';

/**
 * The only place scoping rules live, reached through `registry.call`. Pure: DB
 * lookups come in as parameters.
 *
 * - The orchestrator (outside Dash) needs the Settings switch on. It sees every
 *   non-archived project and its tasks, and creates anywhere it sees.
 * - A task caller needs `dashAccess`. It sees itself, the tasks under it
 *   (`parentTaskId`: whoever put them there) and the tasks it created
 *   (`createdByTaskId`: wherever they are now), and creates only in its own
 *   project. So a task under a main task steers what it created beside it, and
 *   the main task steers both; neither sees up or sideways.
 * - Dash's orchestrator task needs its own Settings switch on and `dashAccess`.
 *   It acts as a task and as the orchestrator both: it sees itself and every
 *   task the orchestrator sees.
 *
 * The orchestrator's built-in project is in nobody's view: `getListedProjects`
 * leaves it out. With no parent either, the orchestrator's task is seen by
 * itself alone, so no other caller reads or steers it by any capability.
 */

export interface ScopeLookups {
  /** What the person added (`DatabaseService.getListedProjects`), archived ones too. */
  getListedProjects(): Project[];
  getTask(id: string): Task | undefined;
  /** The Settings switch "Let other agents control Dash"; absent → on. */
  isOrchestratorAllowed?(): boolean;
  /**
   * The Settings switch for Dash's orchestrator task; absent → on. Null until
   * the renderer first pushes the saved settings: the switch is unknown then,
   * not off.
   */
  isOrchestratorEnabled?(): boolean | null;
}

export interface ScopeView {
  /** The caller kinds whose capabilities the caller may use (`Capability.callers`). */
  roles: ReadonlySet<CallerKind>;
  /** Projects the caller may list and create tasks in. */
  visibleProjectIds: ReadonlySet<string>;
  canSeeTask(task: Task): boolean;
}

export type ScopeResult = { ok: true; view: ScopeView } | { ok: false; reason: string };

export const DASH_ACCESS_OFF = 'dash access is off for this task';
export const ORCHESTRATOR_ACCESS_OFF = 'orchestrator access is off in Dash settings';
export const ORCHESTRATOR_OFF = 'the orchestrator is off in Dash settings';
export const SETTINGS_PENDING = 'Dash is still starting; try again';

const ORCHESTRATOR_ROLES: ReadonlySet<CallerKind> = new Set(['orchestrator']);
const TASK_ROLES: ReadonlySet<CallerKind> = new Set(['task']);
const ORCHESTRATOR_TASK_ROLES: ReadonlySet<CallerKind> = new Set(['task', 'orchestrator']);

/** Every listed, non-archived project: what the orchestrator sees. */
function openProjectIds(deps: ScopeLookups): ReadonlySet<string> {
  return new Set(
    deps
      .getListedProjects()
      .filter((p) => p.archivedAt == null)
      .map((p) => p.id),
  );
}

export function scopeFor(caller: Caller, deps: ScopeLookups): ScopeResult {
  if (caller.kind === 'orchestrator') {
    if (deps.isOrchestratorAllowed && !deps.isOrchestratorAllowed()) {
      return { ok: false, reason: ORCHESTRATOR_ACCESS_OFF };
    }
    const visibleProjectIds = openProjectIds(deps);
    return {
      ok: true,
      view: {
        roles: ORCHESTRATOR_ROLES,
        visibleProjectIds,
        canSeeTask: (t) => visibleProjectIds.has(t.projectId),
      },
    };
  }

  const self = deps.getTask(caller.taskId);
  if (!self) return { ok: false, reason: 'unknown task' };
  if (isOrchestratorTask(self)) {
    const enabled = deps.isOrchestratorEnabled ? deps.isOrchestratorEnabled() : true;
    if (enabled === null) return { ok: false, reason: SETTINGS_PENDING };
    if (!enabled) return { ok: false, reason: ORCHESTRATOR_OFF };
    if (!self.dashAccess) return { ok: false, reason: DASH_ACCESS_OFF };
    const visibleProjectIds = openProjectIds(deps);
    return {
      ok: true,
      view: {
        roles: ORCHESTRATOR_TASK_ROLES,
        visibleProjectIds,
        canSeeTask: (t) => t.id === self.id || visibleProjectIds.has(t.projectId),
      },
    };
  }
  if (!self.dashAccess) return { ok: false, reason: DASH_ACCESS_OFF };
  return {
    ok: true,
    view: {
      roles: TASK_ROLES,
      visibleProjectIds: new Set([self.projectId]),
      canSeeTask: (t) =>
        t.id === self.id || t.parentTaskId === self.id || t.createdByTaskId === self.id,
    },
  };
}
