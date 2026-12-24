// @vitest-environment happy-dom
import { act, render } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { runInit } from '@renderer/platform';
import { expandShellDrawer, ShellDrawerWrapper } from '@renderer/features/terminal/views';
import { createLayout } from '../layoutStore';

vi.mock('@renderer/features/terminal/TerminalTabs', () => ({ TerminalTabs: () => null }));

const GROUP_PX = 550;

beforeEach(() => {
  // happy-dom lays nothing out: a panel is as high as its rendered share of the group.
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (
    this: HTMLElement,
  ) {
    const share = this.hasAttribute('data-panel') ? Number(this.style.flexGrow) : 100;
    return (GROUP_PX * share) / 100;
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
});

it('opens the terminal drawer at its default height the first time after a launch with it hidden', () => {
  const layout = createLayout();
  const stop = runInit(
    layout.module({
      focusPane: () => {},
      healFocus: () => {},
      focusDrawer: () => {},
      expandShellDrawer,
      loadEditor: () => Promise.resolve(),
      editorWidthPx: () => 0,
    }).init,
  );
  const panelRef = layout.refs.shellDrawerPanel;
  render(
    <ShellDrawerWrapper
      taskId="t1"
      cwd="/repo"
      collapsed
      panelRef={panelRef}
      animating={false}
      onAnimate={() => {}}
      onCollapse={() => {}}
      onExpand={() => {}}
    >
      files
    </ShellDrawerWrapper>,
  );
  expect(panelRef.current!.isCollapsed()).toBe(true);
  act(() => layout.actions.toggleShellDrawer());
  expect(Math.round(panelRef.current!.getSize().asPercentage)).toBe(40);
  stop();
});
