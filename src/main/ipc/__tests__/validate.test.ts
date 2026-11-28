import { describe, it, expect, expectTypeOf } from 'vitest';
import { z } from 'zod';
import { parseWire } from '../validate';
import { IpcError, errorResponse } from '@main/utils/errors';
import { portsTuiToMainSchema, projectInputSchema, taskInputSchema } from '../schemas';
import type { PortsTuiToMain } from '@shared/portsTuiProtocol';
import { permissionModeSchema } from '@shared/schemas/task';

describe('parseWire', () => {
  it('returns the parsed values, one per schema', () => {
    expect(parseWire('test:channel', [z.string(), z.number().optional()], ['hello'])).toEqual([
      'hello',
      undefined,
    ]);
  });

  it('throws with a channel-tagged, readable message on invalid input', () => {
    expect(() => parseWire('db:deleteProject', [z.string()], [42])).toThrow(
      /Invalid IPC arguments for db:deleteProject/,
    );
  });

  it('names the offending argument and path', () => {
    const schemas = [z.string(), z.object({ id: z.string() })];
    expect(() => parseWire('x', schemas, ['a', { id: 1 }])).toThrow(/\[1\] id:/);
  });

  it('throws an IpcError that errorResponse maps to a VALIDATION code', () => {
    let thrown: unknown;
    try {
      parseWire('db:deleteProject', [z.string()], [42]);
    } catch (e) {
      thrown = e;
    }
    expect(thrown).toBeInstanceOf(IpcError);
    expect(errorResponse(thrown)).toMatchObject({ success: false, code: 'VALIDATION' });
  });
});

describe('domain schemas', () => {
  it('projectInputSchema requires name and path', () => {
    expect(projectInputSchema.safeParse({ name: 'p', path: '/p' }).success).toBe(true);
    expect(projectInputSchema.safeParse({ name: 'p' }).success).toBe(false);
  });

  it('projectInputSchema passes through unknown keys (no silent drop)', () => {
    const parsed = projectInputSchema.parse({ name: 'p', path: '/p', futureField: 'keep' });
    expect((parsed as Record<string, unknown>).futureField).toBe('keep');
  });

  it('taskInputSchema requires projectId, name, branch, path', () => {
    expect(
      taskInputSchema.safeParse({ projectId: 'a', name: 'n', branch: 'b', path: '/p' }).success,
    ).toBe(true);
    expect(taskInputSchema.safeParse({ name: 'n' }).success).toBe(false);
  });

  it('taskInputSchema holds each linked item to its provider', () => {
    const task = { projectId: 'a', name: 'n', branch: 'b', path: '/p' };
    const github = { provider: 'github', id: 1, title: 't', url: 'u' };
    const ado = { provider: 'ado', id: 2, title: 't', url: 'u', type: 'Bug', state: 'New' };
    expect(taskInputSchema.safeParse({ ...task, linkedItems: [github, ado] }).success).toBe(true);
    const adoWithoutType = { provider: 'ado', id: 2, title: 't', url: 'u', state: 'New' };
    expect(taskInputSchema.safeParse({ ...task, linkedItems: [adoWithoutType] }).success).toBe(
      false,
    );
  });

  it('taskInputSchema rejects an invalid permissionMode', () => {
    const bad = taskInputSchema.safeParse({
      projectId: 'a',
      name: 'n',
      branch: 'b',
      path: '/p',
      permissionMode: 'nope',
    });
    expect(bad.success).toBe(false);
  });

  it('permissionModeSchema accepts the three valid modes', () => {
    for (const m of ['default', 'acceptEdits', 'bypassPermissions']) {
      expect(permissionModeSchema.safeParse(m).success).toBe(true);
    }
  });
});

describe('portsTuiToMainSchema', () => {
  /** One of each PortsTuiToMain variant, every choice value included. */
  const every: PortsTuiToMain[] = [
    { type: 'ready', version: 1 },
    { type: 'choice', screen: 'onboarding', value: 'setup' },
    { type: 'choice', screen: 'onboarding', value: 'not-now' },
    { type: 'choice', screen: 'onboarding', value: 'not-relevant' },
    { type: 'choice', screen: 'done', value: 'restart' },
    { type: 'choice', screen: 'done', value: 'later' },
    { type: 'exit', reason: 'user' },
    { type: 'exit', reason: 'shutdown-ack' },
    { type: 'exit', reason: 'error' },
    { type: 'error', message: 'boom' },
  ];

  it('has a schema for every variant: a new one fails to compile until it gets one', () => {
    expectTypeOf<PortsTuiToMain>().toExtend<z.output<typeof portsTuiToMainSchema>>();
    expectTypeOf<z.output<typeof portsTuiToMainSchema>>().toExtend<PortsTuiToMain>();
  });

  it.each(every)('accepts %o', (msg) => {
    expect(portsTuiToMainSchema.safeParse(msg).success).toBe(true);
  });

  it('refuses a choice its screen does not offer', () => {
    expect(
      portsTuiToMainSchema.safeParse({ type: 'choice', screen: 'done', value: 'setup' }).success,
    ).toBe(false);
  });
});
