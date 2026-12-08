import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Tab } from '@shared/drawerTabs';
import type { Teardown } from '@renderer/platform';
import {
  commands,
  focus,
  paneCommands,
  TAB_CLOSE,
  TAB_NEXT,
  TAB_PREV,
  type PaneOptions,
} from '@renderer/state/keyboard';
import { agentPane, drawerPane } from '../panes';

/*
 * Close tab in the terminals: never in the agent's (it would end a session),
 * and in the drawer only on a shown shell that is not the last tab.
 */

const teardowns: Teardown[] = [];
beforeEach(() => {
  teardowns.push(commands.register(paneCommands));
});
afterEach(() => {
  for (const teardown of teardowns.splice(0).reverse()) teardown();
});

/** Registers `options` as `usePane` does on mount. */
const mount = (options: PaneOptions) =>
  teardowns.push(
    focus.register({ ...options, el: {} as HTMLElement, handlers: () => options.handlers ?? {} }),
  );

const tab = (id: string, kind: Tab['kind']): Tab => ({
  id,
  taskId: 't1',
  kind,
  featureId: null,
  label: id,
  position: 0,
  createdAt: 0,
});
const TABS = [tab('shell-1', 'shell'), tab('shell-2', 'shell'), tab('svc', 'service')];
const select = vi.fn();
const drawer = (shown: string | null, tabs: readonly Tab[] = TABS) => {
  const close = vi.fn();
  mount(drawerPane({ tabs, shown, session: () => undefined, close, select }));
  return close;
};

describe('terminal panes', () => {
  it('the agent terminal has no Close tab', () => {
    mount(agentPane(() => undefined));
    expect(commands.handler(TAB_CLOSE, 'agent')).toBeNull();
    expect(commands.handler(TAB_NEXT, 'agent')).toBeNull();
  });

  it('the drawer steps along its tabs, wrapping', () => {
    select.mockClear();
    drawer('svc');
    commands.run(TAB_NEXT, 'drawer');
    commands.run(TAB_PREV, 'drawer');
    expect(select.mock.calls).toEqual([['shell-1'], ['shell-2']]);
  });

  it('a collapsed drawer has no tab to step from', () => {
    drawer(null);
    expect(commands.handler(TAB_NEXT, 'drawer')).toBeNull();
  });

  it("the drawer's Close tab closes the shown shell", () => {
    const close = drawer('shell-2');
    expect(commands.run(TAB_CLOSE, 'drawer')).toBe(true);
    expect(close).toHaveBeenCalledWith('shell-2');
  });

  it.each([
    ['a service tab', 'svc', TABS],
    ['the last tab', 'shell-1', [tab('shell-1', 'shell')]],
    ['a collapsed drawer', null, TABS],
  ] as const)('the drawer leaves %s alone', (_, shown, tabs) => {
    drawer(shown, tabs);
    expect(commands.handler(TAB_CLOSE, 'drawer')).toBeNull();
  });
});
