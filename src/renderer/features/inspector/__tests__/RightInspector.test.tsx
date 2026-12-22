// @vitest-environment happy-dom
import { createRef } from 'react';
import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Task } from '@shared/types';
import { installElectronApiStub } from '@renderer/platform';
import { RightInspector } from '../RightInspector';

const TASK: Task = {
  id: 't1',
  projectId: 'p1',
  name: 'Fix the header',
  branch: 'fix/header',
  path: '/Users/me/repo/.claude/worktrees/fix-header',
  useWorktree: true,
  permissionMode: 'acceptEdits',
  model: 'opus',
  branchCreatedByDash: true,
  linkedItems: null,
  contextPrompt: null,
  previousPath: null,
  jobId: null,
  sessionId: null,
  sessionStoppedAt: null,
  archivedAt: null,
  dashAccess: false,
  extraArgs: null,
  addDirs: [],
  effort: null,
  agent: null,
  env: {},
  denyInsteadOfPrompting: false,
  parentTaskId: null,
  favorite: false,
  protected: false,
  sortOrder: 0,
  tokensBackfilledAt: null,
  createdAt: '2026-11-20T10:00:00.000Z',
  updatedAt: '2026-11-20T10:00:20.000Z',
};

beforeEach(() => {
  vi.useFakeTimers();
  installElectronApiStub();
  // happy-dom lays nothing out; the panel library shares out its panels' widths.
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(1000);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it('gives the list column the planned share, and says once that it has', async () => {
  const onPlannedListOver = vi.fn();
  render(
    <RightInspector
      task={TASK}
      diff={{ cwd: TASK.path, filePath: '' }}
      expanded
      motion={null}
      plannedListPct={22}
      onPlannedListOver={onPlannedListOver}
      terminalTheme={{}}
      isDark
      onViewDiff={() => {}}
      onOpenEditor={() => {}}
      onNarrow={() => {}}
      onCloseDiff={() => {}}
      shellDrawerRef={createRef()}
      onTaskSettings={() => {}}
      railed={false}
      onShow={() => {}}
    />,
  );
  await act(() => vi.advanceTimersByTimeAsync(20));

  expect(screen.getByTestId('list').style.flexGrow).toBe('22');
  expect(onPlannedListOver).toHaveBeenCalledOnce();
});
