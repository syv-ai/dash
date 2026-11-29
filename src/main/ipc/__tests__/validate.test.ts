import { describe, it, expect, expectTypeOf } from 'vitest';
import { z } from 'zod';
import { parseWire } from '../validate';
import { IpcError, errorResponse } from '@main/utils/errors';
import {
  diffCommentInputSchema,
  diffCommentMoveSchema,
  diffCommentMovesSchema,
  portsTuiToMainSchema,
  projectInputSchema,
  taskInputSchema,
} from '../schemas';
import { MAX_DIFF_COMMENT_MOVES } from '@shared/diffComments';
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

describe('diffCommentMovesSchema', () => {
  const lines = (startLine: number, endLine = startLine) => ({ startLine, endLine });
  const move = { id: 'c1', from: lines(3, 5), to: lines(6, 8) };
  const ok = (moves: unknown[], taskId = 't1') =>
    diffCommentMovesSchema.safeParse({ taskId, moves }).success;
  /** Each move is checked on its own: main skips one that fails (`moveEach`). */
  const isMove = (candidate: unknown) => diffCommentMoveSchema.safeParse(candidate).success;

  it('takes one task’s moves: to new lines, or to none', () => {
    expect(ok([move, { ...move, to: null }])).toBe(true);
    expect([move, { ...move, to: null }].every(isMove)).toBe(true);
    expect(ok([])).toBe(true);
  });

  it('refuses a write with no task, and a move with no id, lines that end before they start, and lines before the first', () => {
    expect(ok([move], '')).toBe(false);
    expect(ok([move, 'not a move'])).toBe(false);
    expect(isMove({ ...move, id: '' })).toBe(false);
    expect(isMove({ ...move, to: lines(8, 6) })).toBe(false);
    expect(isMove({ ...move, from: lines(5, 3) })).toBe(false);
    expect(isMove({ ...move, to: lines(0) })).toBe(false);
    expect(isMove({ ...move, to: lines(1.5) })).toBe(false);
  });

  it('refuses more moves than one write takes', () => {
    const many = (n: number) => Array.from({ length: n }, (_, i) => ({ ...move, id: `c${i}` }));
    expect(ok(many(MAX_DIFF_COMMENT_MOVES))).toBe(true);
    expect(ok(many(MAX_DIFF_COMMENT_MOVES + 1))).toBe(false);
  });
});

describe('diffCommentInputSchema', () => {
  const input = {
    id: 'c1',
    taskId: 't1',
    filePath: 'a.ts',
    text: 'x',
    sent: false,
    viewScope: 'live',
  };
  const ok = (over: object) =>
    diffCommentInputSchema.safeParse({ ...input, startLine: 3, endLine: 5, ...over }).success;

  it('takes lines of a file, a revision to guard the write with, and one to write past', () => {
    expect(ok({})).toBe(true);
    expect(ok({ startLine: 5 })).toBe(true);
    expect(ok({ ifUnchangedSince: 0 })).toBe(true);
    expect(ok({ afterRevision: 3 })).toBe(true);
  });

  it('refuses lines before the first, lines that end before they start, part lines, and a version that is no revision', () => {
    expect(ok({ startLine: 0 })).toBe(false);
    expect(ok({ endLine: 2 })).toBe(false);
    expect(ok({ endLine: 5.5 })).toBe(false);
    expect(ok({ ifUnchangedSince: '2026-01-01T00:00:00Z' })).toBe(false);
    expect(ok({ ifUnchangedSince: 1.5 })).toBe(false);
    expect(ok({ afterRevision: -1 })).toBe(false);
    expect(ok({ afterRevision: 1.5 })).toBe(false);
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
