// @vitest-environment happy-dom
import { render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { SidebarTabRows } from '../SidebarTabRows';

const shown = (tab: string) => screen.getByRole('combobox', { name: `${tab} tab` }).textContent;

it('names what a tab with no choice of its own takes, and from which level', () => {
  render(
    <SidebarTabRows
      value={{ agent: 'show' }}
      inherits={{ app: { prs: 'hide' }, project: { history: 'hide' } }}
      onChange={() => {}}
    />,
  );
  expect(shown('History')).toBe('Hidden, from the project');
  expect(shown('Agent')).toBe('Show');
  expect(shown('Issues')).toBe('Shown, from the app');
  expect(shown('PRs')).toBe('Hidden, from the app');
});

it("has nothing to inherit at the app's level", () => {
  render(<SidebarTabRows value={{ prs: 'hide' }} onChange={() => {}} />);
  expect(shown('PRs')).toBe('Hide');
  expect(shown('History')).toBe('Show');
});
