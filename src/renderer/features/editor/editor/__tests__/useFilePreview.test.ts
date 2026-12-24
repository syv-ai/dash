// @vitest-environment happy-dom
import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { useFilePreview } from '../useFilePreview';

type Input = Parameters<typeof useFilePreview>[0];

/** An editor group's pane on `filePath`; `show` moves it to another file or open. */
function pane(filePath: string, over: Partial<Input> = {}) {
  const hook = renderHook((input: Input) => useFilePreview(input), {
    initialProps: { filePath, show: null, target: null, ...over },
  });
  return {
    rendered: () => hook.result.current.previewing,
    toggle: (on: boolean) => act(() => hook.result.current.setPreviewing(on)),
    show: (path: string, next: Partial<Input> = {}) =>
      hook.rerender({ filePath: path, show: null, target: null, ...next }),
  };
}

afterEach(() => localStorage.clear());

describe('useFilePreview', () => {
  it('opens every Markdown file rendered once one is, until it is turned off', () => {
    const p = pane('a.md');
    expect(p.rendered()).toBe(false);
    p.toggle(true);
    p.show('b.md');
    expect(p.rendered()).toBe(true);
    // A tab opened again, after a restart or in the other group.
    expect(pane('a.md').rendered()).toBe(true);
    p.toggle(false);
    p.show('a.md');
    expect(p.rendered()).toBe(false);
  });

  it('takes the choice made in the other editor group for the next file', () => {
    const p = pane('a.md');
    pane('b.md').toggle(true);
    expect(p.rendered()).toBe(false);
    p.show('c.md');
    expect(p.rendered()).toBe(true);
  });

  it('keeps HTML out of it: its toggle is the file it is on', () => {
    const p = pane('a.html');
    p.toggle(true);
    expect(p.rendered()).toBe(true);
    p.show('b.html');
    expect(p.rendered()).toBe(false);
    p.show('b.md');
    expect(p.rendered()).toBe(false);
  });

  it("follows dashctl show's own choice over the standing one", () => {
    const p = pane('a.md');
    p.show('b.md', { show: { nonce: 1, rendered: true } });
    expect(p.rendered()).toBe(true);
    p.toggle(true);
    p.show('b.md', { show: { nonce: 2, rendered: false } });
    expect(p.rendered()).toBe(false);
    // Another file shown ends this one's show: it stays as it is.
    p.show('b.md');
    expect(p.rendered()).toBe(false);
  });

  it('opens in the source, at the target, when the open points into it', () => {
    const p = pane('a.md');
    p.toggle(true);
    p.show('b.md', { target: 7 });
    expect(p.rendered()).toBe(false);
    // The reveal is done; the file stays in its source, and the choice stands.
    p.show('b.md');
    expect(p.rendered()).toBe(false);
    p.show('c.md');
    expect(p.rendered()).toBe(true);
    // Into the file already on screen.
    p.show('c.md', { target: 'comment-1' });
    expect(p.rendered()).toBe(false);
    // One still pending doesn't hold the toggle.
    p.toggle(true);
    expect(p.rendered()).toBe(true);
  });
});
