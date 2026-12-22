import { describe, it, expect } from 'vitest';
import { cpuBudget, cpuBudgetScript } from '../cpuBudget';

describe('cpuBudget', () => {
  it.each([
    // cores, working tasks, budget
    [12, 0, 12],
    [12, 1, 12],
    [12, 2, 6],
    [12, 3, 4],
    [12, 5, 2],
    [12, 6, 2],
    [12, 7, 2],
    [12, 1000, 2],
    [2, 1, 2],
    [2, 5, 2],
    [1, 0, 1],
    [1, 5, 1],
  ])('gives each task on %i cores, %i of them working, %i', (cores, working, budget) => {
    expect(cpuBudget(cores, working)).toBe(budget);
  });
});

describe('cpuBudgetScript', () => {
  it('exports the budget, and says Dash writes it', () => {
    expect(cpuBudgetScript(4)).toMatch(/^# Written by Dash.*\nexport DASH_CPU_BUDGET=4\n$/);
  });
});
