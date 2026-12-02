import { describe, it, expect, beforeEach } from 'vitest';
import { __testReset, __registerForTest, listForTask } from '../ptyManager';

describe('ptyManager.listForTask', () => {
  beforeEach(() => __testReset());

  it('returns all PTYs for a task when no filter is given', () => {
    __registerForTest('t1', { kind: 'agent', taskId: 't1', featureId: null });
    __registerForTest('shell:t1', { kind: 'shell', taskId: 't1', featureId: null });
    __registerForTest('service:t1:web', { kind: 'service', taskId: 't1', featureId: 'ports' });
    expect(listForTask('t1').sort()).toEqual(['service:t1:web', 'shell:t1', 't1']);
  });

  it('filters by kinds', () => {
    __registerForTest('t1', { kind: 'agent', taskId: 't1', featureId: null });
    __registerForTest('shell:t1', { kind: 'shell', taskId: 't1', featureId: null });
    __registerForTest('service:t1:web', { kind: 'service', taskId: 't1', featureId: 'ports' });
    expect(listForTask('t1', { kinds: ['agent', 'shell'] }).sort()).toEqual(['shell:t1', 't1']);
    expect(listForTask('t1', { kinds: ['service'] })).toEqual(['service:t1:web']);
  });

  it('filters by featureId', () => {
    __registerForTest('service:t1:web', { kind: 'service', taskId: 't1', featureId: 'ports' });
    __registerForTest('service:t1:api', { kind: 'service', taskId: 't1', featureId: 'other' });
    expect(listForTask('t1', { featureId: 'ports' })).toEqual(['service:t1:web']);
  });

  it('does not return PTYs for other tasks', () => {
    __registerForTest('t1', { kind: 'agent', taskId: 't1', featureId: null });
    __registerForTest('t2', { kind: 'agent', taskId: 't2', featureId: null });
    expect(listForTask('t1')).toEqual(['t1']);
  });
});
