import { describe, expect, it } from 'vitest';
import { taskTooltip } from '../taskTooltip';

describe('taskTooltip', () => {
  it("lists a live session's memory after its state", () => {
    const tip = taskTooltip({ name: 'Fix login', stateLabel: 'Idle', memory: '1.2 GB' });
    expect(tip.lines).toEqual([
      { label: 'State', value: 'Idle' },
      { label: 'Memory', value: '1.2 GB' },
    ]);
  });

  it('leaves memory out without a reading', () => {
    const tip = taskTooltip({ name: 'Fix login', stateLabel: 'Asleep' });
    expect(tip.lines?.map((l) => l.label)).toEqual(['State']);
  });
});
