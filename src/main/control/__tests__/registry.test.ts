import { describe, it, expect, vi } from 'vitest';
import { z } from 'zod';
import { ControlError, createRegistry, defineCapability } from '../registry';
import { fakeLookups, makeProject, makeTask } from './fixtures';
import { ORCHESTRATOR_PROJECT_ID, ORCHESTRATOR_TASK_ID } from '@shared/orchestrator';

const pA = makeProject({ id: 'pA' });
const pB = makeProject({ id: 'pB' });
const me = makeTask({ id: 'me', projectId: 'pA', dashAccess: true });
const child = makeTask({ id: 'child', projectId: 'pA', parentTaskId: 'me' });
const sibling = makeTask({ id: 'sibling', projectId: 'pA' });
const noAccess = makeTask({ id: 'noaccess', projectId: 'pA' });
const orchestratorTask = makeTask({
  id: ORCHESTRATOR_TASK_ID,
  projectId: ORCHESTRATOR_PROJECT_ID,
  dashAccess: true,
});
const tasks = [me, child, sibling, noAccess, orchestratorTask];

const orch = { kind: 'orchestrator' } as const;
const asTask = (taskId: string) => ({ kind: 'task', taskId }) as const;
const asOrchestratorTask = asTask(ORCHESTRATOR_TASK_ID);

function setup() {
  const registry = createRegistry(fakeLookups([pA, pB], tasks));
  const getHandler = vi.fn(async (_ctx, input: { taskId: string }) => ({ got: input.taskId }));
  registry.register(
    defineCapability({
      name: 'tasks.get',
      summary: 'Get a task',
      input: z.object({ taskId: z.string() }),
      callers: ['orchestrator', 'task'],
      readOnly: true,
      target: { taskId: 'taskId' },
      handler: getHandler,
    }),
  );
  const orchOnly = vi.fn(async () => 'ok');
  registry.register(
    defineCapability({
      name: 'projects.list',
      summary: 'List projects',
      input: z.object({}),
      callers: ['orchestrator'],
      readOnly: true,
      handler: async (ctx) => {
        await orchOnly();
        return [...ctx.scope.visibleProjectIds];
      },
    }),
  );
  const svcHandler = vi.fn(async (_ctx, input: { taskId?: string }) => input.taskId);
  registry.register(
    defineCapability({
      name: 'services.list',
      summary: 'List services',
      input: z.object({ taskId: z.string().optional() }),
      callers: ['orchestrator', 'task'],
      readOnly: true,
      target: { taskId: 'taskId' },
      defaultTargetToSelf: true,
      handler: svcHandler,
    }),
  );
  const archiveHandler = vi.fn(async () => ({}));
  registry.register(
    defineCapability({
      name: 'tasks.archive',
      summary: 'Archive a task',
      input: z.object({ taskId: z.string() }),
      callers: ['orchestrator', 'task'],
      readOnly: false,
      target: { taskId: 'taskId' },
      allowSelf: false,
      handler: archiveHandler,
    }),
  );
  const createHandler = vi.fn(async () => ({}));
  registry.register(
    defineCapability({
      name: 'tasks.create',
      summary: 'Create a task',
      input: z.object({ projectId: z.string(), name: z.string().min(1) }),
      callers: ['orchestrator', 'task'],
      readOnly: false,
      target: { projectId: 'projectId' },
      handler: createHandler,
    }),
  );
  return { registry, getHandler, orchOnly, svcHandler, archiveHandler, createHandler };
}

async function status(p: Promise<unknown>): Promise<number> {
  try {
    await p;
    return 200;
  } catch (err) {
    if (err instanceof ControlError) return err.status;
    throw err;
  }
}

describe('registry.readOnlyNames', () => {
  it('lists the capabilities that declare readOnly', () => {
    const { registry } = setup();
    expect(registry.readOnlyNames().sort()).toEqual([
      'projects.list',
      'services.list',
      'tasks.get',
    ]);
  });
});

describe('registry.call', () => {
  it('refuses a caller in no role the capability takes with 403, naming the roles it takes', async () => {
    const { registry, orchOnly } = setup();
    await expect(registry.call(asTask('me'), 'projects.list', {})).rejects.toMatchObject({
      status: 403,
      message: 'projects.list is only for orchestrator callers',
    });
    expect(orchOnly).not.toHaveBeenCalled();
  });

  it("lets the orchestrator task use the orchestrator's capabilities and its own as a task", async () => {
    const { registry, orchOnly, svcHandler, archiveHandler } = setup();
    expect(await registry.call(asOrchestratorTask, 'projects.list', {})).toEqual(['pA', 'pB']);
    expect(orchOnly).toHaveBeenCalledTimes(1);
    expect(registry.listFor(asOrchestratorTask).map((c) => c.name)).toContain('projects.list');
    expect(registry.listFor(asTask('me')).map((c) => c.name)).not.toContain('projects.list');
    // Still a task: a missing target is itself, and it can't archive itself.
    expect(await registry.call(asOrchestratorTask, 'services.list', {})).toBe(ORCHESTRATOR_TASK_ID);
    expect(svcHandler).toHaveBeenCalledTimes(1);
    const self = { taskId: ORCHESTRATOR_TASK_ID };
    expect(await status(registry.call(asOrchestratorTask, 'tasks.archive', self))).toBe(403);
    await registry.call(asOrchestratorTask, 'tasks.archive', { taskId: 'sibling' });
    expect(archiveHandler).toHaveBeenCalledTimes(1);
  });

  it("resolves --project among every project for the orchestrator task, a task's own for a task", () => {
    const { registry } = setup();
    expect(registry.projectsFor(asOrchestratorTask).map((p) => p.id)).toEqual(['pA', 'pB']);
    expect(registry.projectsFor(asTask('me')).map((p) => p.id)).toEqual(['pA']);
  });

  it('404s an unknown capability', async () => {
    const { registry } = setup();
    expect(await status(registry.call(orch, 'nope.nope', {}))).toBe(404);
  });

  it('rejects bad input with 400 and does not call the handler', async () => {
    const { registry, getHandler } = setup();
    expect(await status(registry.call(orch, 'tasks.get', { taskId: 5 }))).toBe(400);
    expect(getHandler).not.toHaveBeenCalled();
  });

  it('404s an out-of-scope taskId without calling the handler', async () => {
    const { registry, getHandler } = setup();
    expect(await status(registry.call(asTask('me'), 'tasks.get', { taskId: 'sibling' }))).toBe(404);
    expect(await status(registry.call(orch, 'tasks.get', { taskId: 'ghost' }))).toBe(404);
    expect(getHandler).not.toHaveBeenCalled();
  });

  it('runs the handler for an in-scope target', async () => {
    const { registry } = setup();
    expect(await registry.call(asTask('me'), 'tasks.get', { taskId: 'child' })).toEqual({
      got: 'child',
    });
    expect(await registry.call(orch, 'tasks.get', { taskId: 'sibling' })).toEqual({
      got: 'sibling',
    });
  });

  it('refuses everything for a task without dash access', async () => {
    const { registry, getHandler } = setup();
    await expect(
      registry.call(asTask('noaccess'), 'tasks.get', { taskId: 'noaccess' }),
    ).rejects.toMatchObject({ status: 403, message: 'dash access is off for this task' });
    expect(() => registry.listFor(asTask('noaccess'))).toThrow('dash access is off for this task');
    expect(getHandler).not.toHaveBeenCalled();
  });

  it('fills a missing taskId with the calling task when defaultTargetToSelf is set', async () => {
    const { registry, svcHandler } = setup();
    expect(await registry.call(asTask('me'), 'services.list', {})).toBe('me');
    expect(svcHandler).toHaveBeenCalledTimes(1);
    // The orchestrator has no self to default to.
    expect(await status(registry.call(orch, 'services.list', {}))).toBe(400);
  });

  it('refuses a task targeting itself when allowSelf is false', async () => {
    const { registry, archiveHandler } = setup();
    expect(await status(registry.call(asTask('me'), 'tasks.archive', { taskId: 'me' }))).toBe(403);
    expect(archiveHandler).not.toHaveBeenCalled();
    await registry.call(asTask('me'), 'tasks.archive', { taskId: 'child' });
    expect(archiveHandler).toHaveBeenCalledTimes(1);
  });

  it('checks a projectId target against the scope', async () => {
    const { registry, createHandler } = setup();
    const bad = { projectId: 'pB', name: 'x' };
    expect(await status(registry.call(asTask('me'), 'tasks.create', bad))).toBe(404);
    expect(createHandler).not.toHaveBeenCalled();
    await registry.call(asTask('me'), 'tasks.create', { projectId: 'pA', name: 'x' });
    await registry.call(orch, 'tasks.create', bad);
    expect(createHandler).toHaveBeenCalledTimes(2);
  });

  it('treats an absent optional projectId as untargeted', async () => {
    const registry = createRegistry(fakeLookups([pA, pB], tasks));
    const handler = vi.fn(async (_ctx, input: { projectId?: string }) => input.projectId ?? null);
    registry.register(
      defineCapability({
        name: 'tasks.list',
        summary: 'List tasks',
        input: z.object({ projectId: z.string().optional() }),
        callers: ['orchestrator', 'task'],
        readOnly: true,
        target: { projectId: 'projectId' },
        handler,
      }),
    );
    expect(await registry.call(asTask('me'), 'tasks.list', {})).toBeNull();
    expect(await status(registry.call(asTask('me'), 'tasks.list', { projectId: 'pB' }))).toBe(404);
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it('tells onCall each call to a capability the caller may use, never an unknown name', async () => {
    const onCall = vi.fn((_name: string, _kind: string) => {
      throw new Error('a failing listener never fails the call');
    });
    const registry = createRegistry(fakeLookups([pA, pB], tasks), { onCall });
    registry.register(
      defineCapability({
        name: 'projects.list',
        summary: 'List projects',
        input: z.object({}),
        callers: ['orchestrator'],
        readOnly: true,
        handler: async () => 'ok',
      }),
    );
    expect(await registry.call(orch, 'projects.list', {})).toBe('ok');
    await expect(registry.call(orch, 'no.such', {})).rejects.toMatchObject({ status: 404 });
    await expect(registry.call(asTask('me'), 'projects.list', {})).rejects.toMatchObject({
      status: 403,
    });
    expect(onCall.mock.calls).toEqual([['projects.list', 'orchestrator']]);
  });

  it('hands untargeted handlers the scope view', async () => {
    const { registry } = setup();
    expect(await registry.call(orch, 'projects.list', {})).toEqual(['pA', 'pB']);
  });

  it('maps a ControlError from the handler to its status and anything else to 500', async () => {
    const registry = createRegistry(fakeLookups([pA], tasks));
    registry.register(
      defineCapability({
        name: 'a',
        summary: 'a',
        input: z.object({}),
        callers: ['orchestrator'],
        readOnly: false,
        handler: async () => {
          throw new ControlError(409, 'busy');
        },
      }),
    );
    registry.register(
      defineCapability({
        name: 'b',
        summary: 'b',
        input: z.object({}),
        callers: ['orchestrator'],
        readOnly: false,
        handler: async () => {
          throw new Error('boom');
        },
      }),
    );
    await expect(registry.call(orch, 'a', {})).rejects.toMatchObject({ status: 409 });
    await expect(registry.call(orch, 'b', {})).rejects.toMatchObject({
      status: 500,
      message: 'boom',
    });
  });

  it("answers an app error with errorStatus's status, and 500 where it gives none", async () => {
    class Conflict extends Error {}
    const registry = createRegistry(fakeLookups([pA], tasks), {
      errorStatus: (err) => (err instanceof Conflict ? 409 : undefined),
    });
    for (const [name, err] of [
      ['a', new Conflict('taken')],
      ['b', new Error('boom')],
    ] as const) {
      registry.register(
        defineCapability({
          name,
          summary: name,
          input: z.object({}),
          callers: ['orchestrator'],
          readOnly: false,
          handler: async () => {
            throw err;
          },
        }),
      );
    }
    await expect(registry.call(orch, 'a', {})).rejects.toMatchObject({
      status: 409,
      message: 'taken',
    });
    await expect(registry.call(orch, 'b', {})).rejects.toMatchObject({ status: 500 });
  });
});

describe('registry.listFor', () => {
  it('lists only capabilities the caller kind may use, with JSON schemas', () => {
    const { registry } = setup();
    const forTask = registry.listFor(asTask('me')).map((c) => c.name);
    expect(forTask).not.toContain('projects.list');
    expect(forTask).toContain('tasks.get');
    const get = registry.listFor(orch).find((c) => c.name === 'tasks.get')!;
    expect(get.summary).toBe('Get a task');
    expect(get.inputSchema).toMatchObject({
      type: 'object',
      properties: { taskId: { type: 'string' } },
      required: ['taskId'],
    });
  });
});
