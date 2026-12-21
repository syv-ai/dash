import * as React from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { Task } from '@shared/types';
import { tags } from '@renderer/ui/__tests__/helpers/markup';

/* Settings › Claude holds the orchestrator's settings below the defaults for
 * new tasks, whose rows have the same names (Model, Permission mode): each
 * of the orchestrator's selects says whose it is in its accessible name. */

const orchestrator = {
  id: 'orchestrator',
  projectId: 'dash',
  name: 'Orchestrator',
  branch: 'main',
  path: '/dash/orchestrator',
  useWorktree: false,
  permissionMode: 'default',
  model: 'default',
  extraArgs: null,
} as unknown as Task;

// A browser-only module (xterm) the orchestrator's restart reaches.
vi.mock('@renderer/features/terminal/browser', () => ({ sessionRegistry: {} }));
vi.mock('@renderer/platform', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@renderer/platform')>()),
  useResource: () => ({ data: undefined }),
}));
const { OrchestratorSettings } = await import('../OrchestratorSettings');

describe("Settings' orchestrator fields", () => {
  it('name their selects as the orchestrator’s, apart from the new-task defaults’', () => {
    const selects = tags(React.createElement(OrchestratorSettings, { task: orchestrator }))
      .filter((t) => t.attrs.role === 'combobox')
      .map((t) => t.attrs['aria-label']);
    expect(selects).toEqual(['Orchestrator model', 'Orchestrator permission mode']);
  });
});
