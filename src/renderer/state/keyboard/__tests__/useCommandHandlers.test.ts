// @vitest-environment happy-dom
import { useLayoutEffect } from 'react';
import { renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Teardown } from '@renderer/platform';
import { commands } from '../commands';
import { useCommandHandlers } from '../usePane';

/*
 * A view on screen that renders again: the registry's subscribers (the app
 * menu) hear of it when it answers other commands than before.
 */

const listener = vi.fn();
let unsubscribe: Teardown;
beforeEach(() => {
  unsubscribe = commands.subscribe(listener);
});
afterEach(() => {
  unsubscribe();
  listener.mockClear();
});

/** A view on screen answering `ids`, with new handlers each render; what its mounting told is dropped. */
function view(...ids: string[]) {
  const element = document.createElement('div');
  const hook = renderHook(
    (answered: string[]) => {
      const ref = useCommandHandlers(Object.fromEntries(answered.map((id) => [id, () => {}])));
      // As a `ref` prop: attached as it mounts, let go as it unmounts.
      useLayoutEffect(() => ref(element), [ref]);
    },
    { initialProps: ids },
  );
  expect(listener).toHaveBeenCalledTimes(1);
  listener.mockClear();
  return { answers: (...next: string[]) => hook.rerender(next), leave: () => hook.unmount() };
}

describe('useCommandHandlers', () => {
  it('rendering again with the same commands tells nobody', () => {
    const shown = view('view.files', 'view.history');
    shown.answers('view.files', 'view.history');
    expect(listener).not.toHaveBeenCalled();
  });

  it('rendering again with one more command tells once', () => {
    const shown = view('view.files');
    shown.answers('view.files', 'view.prs');
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('rendering again with one fewer tells once', () => {
    const shown = view('view.files', 'view.prs');
    shown.answers('view.files');
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('leaving the screen tells once', () => {
    const shown = view('view.files');
    shown.leave();
    expect(listener).toHaveBeenCalledTimes(1);
  });
});
