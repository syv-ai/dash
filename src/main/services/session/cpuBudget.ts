/** Below this a heavy run crawls, so many tasks may share a core between them. */
const MIN_BUDGET = 2;

/** One task's share of `cores` while `workingTasks` of them work. */
export function cpuBudget(cores: number, workingTasks: number): number {
  const share = Math.floor(cores / Math.max(1, workingTasks));
  return Math.min(cores, Math.max(MIN_BUDGET, share));
}

/** The file every Bash command of a task's session sources. */
export function cpuBudgetScript(budget: number): string {
  return `# Written by Dash: this task's share of the cores, rewritten as tasks start and stop working.
export DASH_CPU_BUDGET=${budget}
`;
}
