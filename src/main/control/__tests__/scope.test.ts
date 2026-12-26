import { describe, it, expect } from 'vitest';
import type { Caller } from '@main/utils/callers';
import { ORCHESTRATOR_OFF, scopeFor } from '../scope';
import type { Task } from '@shared/types';
import { ORCHESTRATOR_PROJECT_ID, ORCHESTRATOR_TASK_ID } from '@shared/orchestrator';
import { fakeLookups, makeProject, makeTask } from './fixtures';

const pA = makeProject({ id: 'pA' });
const pB = makeProject({ id: 'pB' });
const pArchived = makeProject({ id: 'pX', archivedAt: '2026-02-01T00:00:00.000Z' });

const me = makeTask({ id: 'me', projectId: 'pA', dashAccess: true });
const child = makeTask({ id: 'child', projectId: 'pA', parentTaskId: 'me' });
const sibling = makeTask({ id: 'sibling', projectId: 'pA' });
const otherProject = makeTask({ id: 'other', projectId: 'pB' });
const inArchived = makeTask({ id: 'arch', projectId: 'pX' });
const noAccess = makeTask({ id: 'noaccess', projectId: 'pA', dashAccess: false });
const orchestratorTask = makeTask({
  id: ORCHESTRATOR_TASK_ID,
  projectId: ORCHESTRATOR_PROJECT_ID,
  dashAccess: true,
  protected: true,
});

const deps = fakeLookups(
  [pA, pB, pArchived],
  [me, child, sibling, otherProject, inArchived, noAccess, orchestratorTask],
);
const orch = { kind: 'orchestrator' } as const;
const asTask = (taskId: string) => ({ kind: 'task', taskId }) as const;
const asOrchestratorTask = asTask(ORCHESTRATOR_TASK_ID);

function rolesOf(caller: Caller, lookups = deps): string[] {
  const scope = scopeFor(caller, lookups);
  if (!scope.ok) throw new Error(scope.reason);
  return [...scope.view.roles].sort();
}

function canSeeTask(caller: Caller, task: Task): boolean {
  const scope = scopeFor(caller, deps);
  return scope.ok && scope.view.canSeeTask(task);
}

function canCreateIn(caller: Caller, projectId: string): boolean {
  const scope = scopeFor(caller, deps);
  return scope.ok && scope.view.visibleProjectIds.has(projectId);
}

describe('scope', () => {
  it('refuses a task caller without dash access, for everything', () => {
    const result = scopeFor(asTask('noaccess'), deps);
    expect(result).toEqual({ ok: false, reason: 'dash access is off for this task' });
    expect(canSeeTask(asTask('noaccess'), noAccess)).toBe(false);
    expect(canCreateIn(asTask('noaccess'), 'pA')).toBe(false);
  });

  it('refuses a task caller whose task does not exist', () => {
    expect(scopeFor(asTask('ghost'), deps).ok).toBe(false);
  });

  it('a task sees itself and its child but not a sibling or another project', () => {
    const c = asTask('me');
    expect(canSeeTask(c, me)).toBe(true);
    expect(canSeeTask(c, child)).toBe(true);
    expect(canSeeTask(c, sibling)).toBe(false);
    expect(canSeeTask(c, otherProject)).toBe(false);
  });

  // main has under (put there by a person), creator (which it made) and made
  // (which creator made, so beside creator); moved, which creator made, now
  // stands under another main task.
  describe('who sees a task: its main task, the task that created it, neither sideways nor up', () => {
    const inA = (id: string, over: Partial<Task> = {}) =>
      makeTask({ id, projectId: 'pA', dashAccess: true, ...over });
    const tasks = [
      inA('main'),
      inA('under', { parentTaskId: 'main' }),
      inA('creator', { parentTaskId: 'main', createdByTaskId: 'main' }),
      inA('made', { parentTaskId: 'main', createdByTaskId: 'creator' }),
      inA('main2'),
      inA('moved', { parentTaskId: 'main2', createdByTaskId: 'creator' }),
      inA('movedOut', { createdByTaskId: 'main' }),
      { ...orchestratorTask },
    ];
    const lookups = fakeLookups([pA], tasks);
    const all = tasks.map((t) => t.id).filter((id) => id !== ORCHESTRATOR_TASK_ID);

    it.each([
      ['main', ['main', 'under', 'creator', 'made', 'movedOut']],
      ['under', ['under']],
      ['creator', ['creator', 'made', 'moved']],
      ['made', ['made']],
      ['main2', ['main2', 'moved']],
      ['moved', ['moved']],
    ])('%s sees %j', (caller, seen) => {
      const scope = scopeFor(asTask(caller), lookups);
      if (!scope.ok) throw new Error(scope.reason);
      expect(tasks.filter((t) => scope.view.canSeeTask(t)).map((t) => t.id)).toEqual(seen);
    });

    it('both orchestrators see all of them', () => {
      for (const caller of [orch, asOrchestratorTask]) {
        const scope = scopeFor(caller, lookups);
        if (!scope.ok) throw new Error(scope.reason);
        expect(all.every((id) => scope.view.canSeeTask(lookups.getTask(id)!))).toBe(true);
      }
    });
  });

  it('a task creates only in its own project', () => {
    expect(canCreateIn(asTask('me'), 'pA')).toBe(true);
    expect(canCreateIn(asTask('me'), 'pB')).toBe(false);
  });

  it("the orchestrator sees non-archived projects and their tasks, not archived projects'", () => {
    const result = scopeFor(orch, deps);
    if (!result.ok) throw new Error('expected a view');
    expect([...result.view.visibleProjectIds].sort()).toEqual(['pA', 'pB']);
    expect(canSeeTask(orch, sibling)).toBe(true);
    expect(canSeeTask(orch, otherProject)).toBe(true);
    expect(canSeeTask(orch, inArchived)).toBe(false);
    expect(canCreateIn(orch, 'pB')).toBe(true);
    expect(canCreateIn(orch, 'pX')).toBe(false);
    expect(canCreateIn(orch, 'nope')).toBe(false);
  });

  it('names the roles each caller acts in', () => {
    expect(rolesOf(orch)).toEqual(['orchestrator']);
    expect(rolesOf(asTask('me'))).toEqual(['task']);
    expect(rolesOf(asOrchestratorTask)).toEqual(['orchestrator', 'task']);
  });

  it('the orchestrator task sees itself and every open project, not the built-in one', () => {
    const result = scopeFor(asOrchestratorTask, deps);
    if (!result.ok) throw new Error('expected a view');
    expect([...result.view.visibleProjectIds].sort()).toEqual(['pA', 'pB']);
    expect(canSeeTask(asOrchestratorTask, orchestratorTask)).toBe(true);
    expect(canSeeTask(asOrchestratorTask, sibling)).toBe(true);
    expect(canSeeTask(asOrchestratorTask, otherProject)).toBe(true);
    expect(canSeeTask(asOrchestratorTask, inArchived)).toBe(false);
    expect(canCreateIn(asOrchestratorTask, 'pB')).toBe(true);
    expect(canCreateIn(asOrchestratorTask, ORCHESTRATOR_PROJECT_ID)).toBe(false);
  });

  it('nobody else sees the orchestrator task or its project', () => {
    for (const caller of [orch, asTask('me')]) {
      expect(canSeeTask(caller, orchestratorTask)).toBe(false);
      expect(canCreateIn(caller, ORCHESTRATOR_PROJECT_ID)).toBe(false);
    }
    // An ordinary task still sees nothing beyond its own and its children.
    expect(canSeeTask(asTask('me'), otherProject)).toBe(false);
  });

  it('refuses the orchestrator task while its switch is off, or without Dash access, and only it', () => {
    const off = { ...deps, isOrchestratorEnabled: () => false };
    expect(scopeFor(asOrchestratorTask, off)).toEqual({ ok: false, reason: ORCHESTRATOR_OFF });
    expect(rolesOf(asTask('me'), off)).toEqual(['task']);
    expect(rolesOf(orch, off)).toEqual(['orchestrator']);
    const withoutAccess = fakeLookups([pA], [{ ...orchestratorTask, dashAccess: false }]);
    expect(scopeFor(asOrchestratorTask, withoutAccess)).toEqual({
      ok: false,
      reason: 'dash access is off for this task',
    });
  });

  it("doesn't hang the orchestrator task on the outside orchestrator's switch", () => {
    const outsideOff = { ...deps, isOrchestratorAllowed: () => false };
    expect(scopeFor(orch, outsideOff).ok).toBe(false);
    expect(rolesOf(asOrchestratorTask, outsideOff)).toEqual(['orchestrator', 'task']);
  });
});
