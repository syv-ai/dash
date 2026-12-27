// @vitest-environment happy-dom
import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Orchestrator } from '@shared/orchestrator';
import { ORCHESTRATOR_PROJECT_ID, ORCHESTRATOR_TASK_ID } from '@shared/orchestrator';
import type { Task } from '@shared/types';
import { makeElectronApiMock } from '@renderer/platform/__tests__/helpers/electronApiMock';
import { useProjects } from '@renderer/state/projects';
import { useUi } from '@renderer/state/ui';
import { SettingsModal } from '../SettingsModal';
import { settingsCommands } from '../commands';

/* Settings' pages as the palette opens them: a setting is on the page named
 * for what it changes, and on no other. */

const orchestrator = {
  project: { id: ORCHESTRATOR_PROJECT_ID },
  task: {
    id: ORCHESTRATOR_TASK_ID,
    projectId: ORCHESTRATOR_PROJECT_ID,
    name: 'Orchestrator',
    path: '/dash/orchestrator',
    permissionMode: 'default',
    model: 'default',
    extraArgs: null,
  },
} as unknown as Orchestrator<Task>;

const PAGES = ['Claude', 'Orchestrator', 'Performance'];

beforeEach(() => {
  window.electronAPI = makeElectronApiMock({
    'app:getControlInfo': vi.fn(() =>
      Promise.resolve({
        success: true,
        data: { supported: true, dashctlPath: '/dash/bin/dashctl' },
      }),
    ),
  }) as unknown as typeof window.electronAPI;
  useProjects.setState({ orchestrator });
});

const openPage = async (name: string) => {
  await act(async () => {
    settingsCommands.find((c) => c.label === `Settings: ${name}`)?.run?.();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  expect(screen.getByRole('heading', { name })).toBeTruthy();
};

describe("Settings' pages", () => {
  it.each([
    ['switch', 'Orchestrator', 'Orchestrator'],
    ['combobox', 'Orchestrator model', 'Orchestrator'],
    ['textbox', 'Role prompt', 'Orchestrator'],
    ['switch', 'Let other agents control Dash', 'Orchestrator'],
    ['switch', 'Stop sessions on quit', 'Performance'],
    ['combobox', 'Sleep idle sessions', 'Performance'],
    ['switch', 'Inherit shell environment', 'Claude'],
    ['textbox', 'New variable name', 'Claude'],
  ])('the %s "%s" is on %s alone', async (role, name, page) => {
    useUi.getState().openSettings();
    render(<SettingsModal onShowWhatsNew={() => {}} onClose={() => {}} />);
    const on: string[] = [];
    for (const candidate of PAGES) {
      await openPage(candidate);
      if (screen.queryByRole(role, { name })) on.push(candidate);
    }
    expect(on).toEqual([page]);
  });

  // A narrow window shows it in place of the nav column.
  it('turns to the page picked in the menu', async () => {
    useUi.getState().openSettings();
    render(<SettingsModal onShowWhatsNew={() => {}} onClose={() => {}} />);
    fireEvent.keyDown(screen.getByRole('combobox', { name: 'Settings' }), { key: 'Enter' });
    fireEvent.keyDown(await screen.findByRole('option', { name: 'Performance' }), { key: 'Enter' });
    expect(await screen.findByRole('heading', { name: 'Performance' })).toBeTruthy();
  });
});
