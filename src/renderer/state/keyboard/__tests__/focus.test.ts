import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Teardown } from '@renderer/platform';
import { focus } from '../focus';

/*
 * Fake elements: a pane's root carries data-pane, and a focused element
 * finds it with closest, as on the page.
 */

const root = (pane: string) => ({ dataset: { pane } }) as unknown as HTMLElement;
const inside = (host: HTMLElement | null) => ({ closest: () => host });

const teardowns: Teardown[] = [];
afterEach(() => {
  for (const teardown of teardowns.splice(0)) teardown();
  vi.unstubAllGlobals();
});
const activate = (active: unknown) => vi.stubGlobal('document', { activeElement: active });

describe('focus', () => {
  it('finds the registered pane holding the active element', () => {
    const el = root('editor:0');
    teardowns.push(focus.register({ id: 'editor:0', kind: 'editor', el }));
    activate(inside(el));
    expect(focus.pane()?.id).toBe('editor:0');
  });

  it('is null on <body>, outside any pane, and in a pane not registered', () => {
    activate({ closest: () => null });
    expect(focus.pane()).toBeNull();
    activate(null);
    expect(focus.pane()).toBeNull();
    activate(inside(root('list')));
    expect(focus.pane()).toBeNull();
  });

  it('a second registration of an id replaces the first, and the first’s teardown leaves the second in place', () => {
    const first = root('agent');
    const second = root('agent');
    const dropFirst = focus.register({ id: 'agent', kind: 'agentTerminal', el: first });
    teardowns.push(focus.register({ id: 'agent', kind: 'agentTerminal', el: second }));
    dropFirst();
    expect(focus.get('agent')?.el).toBe(second);
    activate(inside(second));
    expect(focus.pane()?.el).toBe(second);
    activate(inside(first));
    expect(focus.pane()).toBeNull();
  });

  it('the second’s teardown brings back the first', () => {
    const first = root('agent');
    teardowns.push(focus.register({ id: 'agent', kind: 'agentTerminal', el: first }));
    const dropSecond = focus.register({ id: 'agent', kind: 'agentTerminal', el: root('agent') });
    dropSecond();
    activate(inside(first));
    expect(focus.pane()?.el).toBe(first);
  });
});
