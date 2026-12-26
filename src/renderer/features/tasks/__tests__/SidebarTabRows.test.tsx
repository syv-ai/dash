// @vitest-environment happy-dom
import { render, screen } from '@testing-library/react';
import { expect, it, onTestFinished } from 'vitest';
import { useSettings } from '@renderer/state/settings';
import { SidebarTabRows } from '../SidebarTabRows';

const shown = (tab: string) => screen.getByRole('combobox', { name: `${tab} tab` }).textContent;

it('names what a tab with no choice of its own takes, and from which level', () => {
  render(
    <SidebarTabRows
      value={{ agent: 'show' }}
      inherits={{ app: { prs: 'hide' }, project: { history: 'hide' } }}
      onPick={() => {}}
    />,
  );
  expect(shown('History')).toBe('Hidden, from the project');
  expect(shown('Agent')).toBe('Show');
  expect(shown('Issues')).toBe('Shown, from the app');
  expect(shown('PRs')).toBe('Hidden, from the app');
});

it("has nothing to inherit at the app's level", () => {
  render(<SidebarTabRows value={{ prs: 'hide' }} onPick={() => {}} />);
  expect(shown('PRs')).toBe('Hide');
  expect(shown('History')).toBe('Show');
});

it('calls Agent what its tab is called', () => {
  useSettings.setState({ contextTab: true });
  onTestFinished(() => {
    useSettings.setState({ contextTab: false });
  });
  render(<SidebarTabRows value={{ agent: 'hide' }} onPick={() => {}} />);
  expect(shown('Context')).toBe('Hide');
  expect(screen.queryByRole('combobox', { name: 'Agent tab' })).toBeNull();
});
