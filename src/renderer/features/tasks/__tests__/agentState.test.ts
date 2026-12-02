import { describe, it, expect } from 'vitest';
import { agentState, failureReason, stateTooltip } from '../agentState';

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

describe('failureReason', () => {
  it("prefers the error's message", () => {
    expect(failureReason({ type: 'supervisor', message: 'Process exited' })).toBe('Process exited');
  });

  it('falls back to a label for the type', () => {
    expect(failureReason({ type: 'rate_limit' })).toBe('Rate limited');
    expect(failureReason({ type: 'authentication_failed', message: '  ' })).toBe(
      'Authentication failed',
    );
    expect(failureReason({ type: 'model_not_found' })).toBe('Model not found');
    expect(failureReason({ type: 'server_error' })).toBe('API server error');
    expect(failureReason(undefined)).toBe('Failed');
  });
});

describe('stateTooltip', () => {
  it('says what a working task is doing after the state', () => {
    expect(
      stateTooltip('work', { state: 'busy', tool: { toolName: 'Read', label: 'Reading a.ts' } }),
    ).toBe('Working: Reading a.ts');
    expect(stateTooltip('work', { state: 'busy', compacting: true })).toBe(
      'Working: Compacting context…',
    );
    expect(stateTooltip('work', { state: 'busy' })).toBe('Working');
  });

  it('says what a task waits on, and why it failed, after the state unless the reason says it', () => {
    expect(stateTooltip('needs', { state: 'waiting', detail: 'Approve Bash' })).toBe(
      'Needs you: Approve Bash',
    );
    expect(stateTooltip('needs', { state: 'waiting' })).toBe('Needs you');
    expect(stateTooltip('fail', { state: 'error', error: { type: 'authentication_failed' } })).toBe(
      'Authentication failed',
    );
    expect(stateTooltip('fail', { state: 'error', error: { type: 'rate_limit' } })).toBe(
      'Failed: Rate limited',
    );
    expect(stateTooltip('fail', { state: 'error' })).toBe('Failed');
  });

  it('names a state at rest by its label', () => {
    expect(stateTooltip('idle', { state: 'idle' })).toBe('Idle');
    expect(stateTooltip('done', { state: 'idle' })).toBe('Done');
  });
});
