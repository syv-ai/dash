import { describe, it, expect } from 'vitest';
import { agentState } from '../agentState';

describe('agentState', () => {
  it('maps activity onto the agent states', () => {
    expect(agentState({ state: 'waiting' }, false)).toBe('needs');
    expect(agentState({ state: 'error' }, false)).toBe('fail');
    expect(agentState({ state: 'busy' }, true)).toBe('work');
    expect(agentState({ state: 'idle' }, true)).toBe('done');
    expect(agentState({ state: 'idle' }, false)).toBe('idle');
  });

  it('keeps a live session at rest apart from a sleeping one or none, so it keeps its dot', () => {
    expect(agentState({ state: 'idle' }, false)).toBe('idle');
    expect(agentState({ state: 'stopped' }, true)).toBe('asleep');
    expect(agentState(undefined, true)).toBe('asleep');
  });
});
