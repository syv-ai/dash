// Run in the page by perf:renders, on a dev renderer only: React's dev build
// logs a `performance.measure` per component render, and Vite serves the
// stores by path. Pushes store updates the app gets while agents work and
// counts the component renders each causes (an observer, not the entry list:
// the platform module clears measures every minute).
async function run() {
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const { useRuntime } = await import('/state/runtime/index.ts');
  const { useProjects } = await import('/state/projects/index.ts');
  const projects = useProjects.getState();
  if (!projects.activeTaskId) {
    const first = Object.values(projects.tasksByProject).flat()[0];
    projects.selectTask(first.projectId, first.id);
    await sleep(1500);
  }
  const active = useProjects.getState().activeTaskId;

  let measures = [];
  const observer = new PerformanceObserver((list) => measures.push(...list.getEntries()));
  observer.observe({ type: 'measure' });
  /** The renders `update` causes in the next 500 ms: a count and the most-rendered components. */
  const renders = async (update) => {
    await sleep(100);
    measures = [];
    update();
    await sleep(500);
    const byName = {};
    for (const { name } of measures) {
      const component = name.replace(/^​/, '');
      byName[component] = (byName[component] ?? 0) + 1;
    }
    const top = Object.entries(byName)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 12)
      .map(([name, n]) => `${name}:${n}`)
      .join(' ');
    return { renders: measures.length, top };
  };

  const now = Math.floor(Date.now() / 1000);
  const statusPush = (pct) => () =>
    useRuntime.setState((s) => {
      const rateLimits = {
        fiveHour: { usedPercentage: pct, resetsAt: now + 3600 },
        sevenDay: { usedPercentage: pct / 2, resetsAt: now + 86400 },
      };
      const line = {
        contextUsage: { used: 1000 * pct, total: 200000, percentage: pct / 2 },
        rateLimits,
        model: 'claude-opus',
        updatedAt: Date.now(),
      };
      return {
        statusLine: { ...s.statusLine, [active]: line },
        contextUsage: { ...s.contextUsage, [active]: line.contextUsage },
        rateLimits,
        shownLimits: { ...rateLimits },
        limitHistories: { ...s.limitHistories },
        paces: {
          fiveHour: { perHour: pct, projection: null },
          sevenDay: { perHour: pct / 2, projection: null },
        },
      };
    });
  const tokenStats = (task) => () =>
    useProjects.getState().applyTokenStats({
      taskId: task.id,
      totalTokens: (task.totalTokens ?? 0) + 123,
      totalCostUsd: (task.totalCostUsd ?? 0) + 0.01,
    });
  const tasks = Object.values(useProjects.getState().tasksByProject).flat();
  const other = tasks.find((task) => task.id !== active);
  const activeTask = tasks.find((task) => task.id === active);

  await renders(statusPush(10)); // the first push fills the maps; measure the next
  const result = {
    activeTask: active,
    runtimePush: await renders(statusPush(11)),
    pacesOnly: await renders(() =>
      useRuntime.setState((s) => ({
        paces: { fiveHour: { perHour: 3, projection: null } },
        limitHistories: { ...s.limitHistories },
      })),
    ),
    tokenStatsOtherTask: await renders(tokenStats(other)),
    tokenStatsActiveTask: await renders(tokenStats(activeTask)),
    idle: await renders(() => {}),
  };
  observer.disconnect();
  return result;
}
