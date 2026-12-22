import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { Task } from '@shared/types';
import { ORCHESTRATOR_TASK_ID } from '@shared/orchestrator';

/* Task settings opens on a task and on Dash's orchestrator: its hints name
 * whichever session they change. */

// Static markup has no portal and no open tooltip: the dialog shows in place,
// each ⓘ as its text.
vi.mock('@renderer/ui/components', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@renderer/ui/components')>()),
  InfoTip: ({ content }: { content: React.ReactNode }) => content,
}));
vi.mock('@renderer/ui/blocks', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@renderer/ui/blocks')>()),
  Dialog: ({ children }: { children: React.ReactNode }) => children,
  DialogHeader: () => null,
}));
vi.mock('@renderer/platform', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@renderer/platform')>()),
  useResource: () => ({ data: undefined }),
}));
const { TaskSettingsModal } = await import('../TaskSettingsModal');

const settingsOf = (id: string) => {
  const task = {
    id,
    projectId: 'p',
    name: 'Fix login',
    branch: 'main',
    path: '/repo',
    permissionMode: 'default',
    model: 'default',
    effort: null,
    // An extra argument opens Advanced, where most of the hints are.
    extraArgs: '--chrome',
    addDirs: [],
    env: {},
  } as unknown as Task;
  const onChange = vi.fn();
  return renderToStaticMarkup(
    React.createElement(TaskSettingsModal, {
      task,
      onClose: onChange,
      onRename: onChange,
      onSessionSettingChange: onChange,
    }),
  ).replace(/&#x27;/g, "'");
};

const SESSION_HINTS = [
  (whose: string) => `edit in ${whose}'s session`,
  (whose: string) => `Environment variables for ${whose}'s session`,
  (whose: string) => `claude flags for ${whose}'s session`,
];

describe("Task settings' hints", () => {
  it('name the orchestrator in its settings, never "this task"', () => {
    const html = settingsOf(ORCHESTRATOR_TASK_ID);
    for (const hint of SESSION_HINTS) expect(html).toContain(hint('the orchestrator'));
    expect(html).not.toMatch(/this task/i);
  });

  it("say this task in a task's", () => {
    const html = settingsOf('t1');
    for (const hint of SESSION_HINTS) expect(html).toContain(hint('this task'));
  });
});
