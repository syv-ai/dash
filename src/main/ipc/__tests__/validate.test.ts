import { describe, it, expect } from 'vitest';
import { z } from 'zod';
import { parseArgs } from '../validate';
import { IpcError, errorResponse } from '@main/utils/errors';

describe('parseArgs', () => {
  it('returns the parsed values, one per schema', () => {
    expect(parseArgs('test:channel', [z.string(), z.number().optional()], ['hello'])).toEqual([
      'hello',
      undefined,
    ]);
  });

  it('throws with a channel-tagged, readable message on invalid input', () => {
    expect(() => parseArgs('project:delete', [z.string()], [42])).toThrow(
      /Invalid IPC arguments for project:delete/,
    );
  });

  it('names the offending argument and path', () => {
    const schemas = [z.string(), z.object({ id: z.string() })];
    expect(() => parseArgs('x', schemas, ['a', { id: 1 }])).toThrow(/\[1\] id:/);
  });

  it('throws an IpcError that errorResponse maps to a VALIDATION code', () => {
    let thrown: unknown;
    try {
      parseArgs('project:delete', [z.string()], [42]);
    } catch (e) {
      thrown = e;
    }
    expect(thrown).toBeInstanceOf(IpcError);
    expect(errorResponse(thrown)).toMatchObject({ success: false, code: 'VALIDATION' });
  });
});
