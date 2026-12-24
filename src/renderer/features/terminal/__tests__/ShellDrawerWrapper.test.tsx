// @vitest-environment happy-dom
import { createRef } from 'react';
import { act, render } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { PanelImperativeHandle } from '@renderer/ui/primitives';
import { expandShellDrawer, ShellDrawerWrapper } from '../ShellDrawerWrapper';

vi.mock('../TerminalTabs', () => ({ TerminalTabs: () => null }));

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

/** The drawer as a launch with it hidden mounts it. */
function renderHidden(): PanelImperativeHandle {
  const panelRef = createRef<PanelImperativeHandle>();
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
  return panelRef.current!;
}
const share = (drawer: PanelImperativeHandle) => Math.round(drawer.getSize().asPercentage);

it('opens at its default height the first time after a launch with it hidden', () => {
  const drawer = renderHidden();
  expect(drawer.isCollapsed()).toBe(true);
  act(() => expandShellDrawer(drawer));
  expect(share(drawer)).toBe(40);
});

it('opens again at the height it was given', () => {
  const drawer = renderHidden();
  act(() => expandShellDrawer(drawer));
  act(() => drawer.resize('60%'));
  act(() => drawer.collapse());
  act(() => expandShellDrawer(drawer));
  expect(share(drawer)).toBe(60);
});
