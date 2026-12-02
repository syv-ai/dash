import { describe, it, expect } from 'vitest';
import { parsePtyId, ptyTaskId, servicePtyId, sessionPtyId, shellPtyId, tuiPtyId } from '../ptyIds';

describe('PTY ids', () => {
  it.each([
    [shellPtyId('t1'), { kind: 'shell', taskId: 't1' }],
    [shellPtyId('t1', 't9'), { kind: 'shell', taskId: 't1', tab: 't9' }],
    [servicePtyId('t1', 'web'), { kind: 'service', taskId: 't1', slug: 'web', logs: false }],
    [servicePtyId('t1', 'web', true), { kind: 'service', taskId: 't1', slug: 'web', logs: true }],
    [tuiPtyId('ports', 't1'), { kind: 'tui', featureId: 'ports', taskId: 't1' }],
    [sessionPtyId('5ebbd6cc'), { kind: 'session', jobId: '5ebbd6cc' }],
    ['t1', { kind: 'agent', taskId: 't1' }],
  ])('reads %s back as what built it', (id, parts) => {
    expect(parsePtyId(id)).toEqual(parts);
  });

  it('builds the forms main and the renderer have always shared', () => {
    expect([shellPtyId('t1'), shellPtyId('t1', 't9')]).toEqual(['shell:t1', 'shell:t1:t9']);
    expect(servicePtyId('t1', 'web', true)).toBe('service:t1:web:logs');
    expect(sessionPtyId('j1')).toBe('session:j1');
  });

  it('names the task of every kind but a foreign session', () => {
    expect(
      ['t1', shellPtyId('t1', 'a'), servicePtyId('t1', 'web'), tuiPtyId('ports', 't1')].map(
        ptyTaskId,
      ),
    ).toEqual(['t1', 't1', 't1', 't1']);
    expect(ptyTaskId(sessionPtyId('j1'))).toBeNull();
  });

  it('reads a kind only from a prefix with its colon', () => {
    expect(parsePtyId('shell')).toEqual({ kind: 'agent', taskId: 'shell' });
    expect(ptyTaskId('shell:t10')).toBe('t10');
  });
});
