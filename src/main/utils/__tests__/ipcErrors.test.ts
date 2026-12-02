import { describe, it, expect } from 'vitest';
import { IpcError, errorResponse } from '../errors';

describe('IpcError', () => {
  it('is an Error carrying a code', () => {
    const e = new IpcError('nope', 'NOT_FOUND');
    expect(e).toBeInstanceOf(Error);
    expect(e.name).toBe('IpcError');
    expect(e.message).toBe('nope');
    expect(e.code).toBe('NOT_FOUND');
  });
});

describe('errorResponse', () => {
  it('uses an IpcError code and its plain message', () => {
    expect(errorResponse(new IpcError('bad args', 'VALIDATION'))).toEqual({
      success: false,
      error: 'bad args',
      code: 'VALIDATION',
    });
  });

  it("carries an IpcError's link and data", () => {
    const current = { id: 'c1' };
    expect(errorResponse(new IpcError('changed', 'CONFLICT', { data: current }))).toEqual({
      success: false,
      error: 'changed',
      code: 'CONFLICT',
      data: current,
    });
    expect(
      errorResponse(
        new IpcError('refused', 'REMOTE', { link: 'https://aka.ms/ado-ssh-public-key-expired' }),
      ),
    ).toMatchObject({ code: 'REMOTE', link: 'https://aka.ms/ado-ssh-public-key-expired' });
  });

  it('maps a plain Error to UNKNOWN with no "Error:" prefix', () => {
    expect(errorResponse(new Error('boom'))).toEqual({
      success: false,
      error: 'boom',
      code: 'UNKNOWN',
    });
  });

  it('stringifies a non-Error value as UNKNOWN', () => {
    expect(errorResponse('plain reason')).toEqual({
      success: false,
      error: 'plain reason',
      code: 'UNKNOWN',
    });
  });
});
