import { describe, expect, it, vi } from 'vitest';
import { listen } from '../useDomEvent';

describe("useDomEvent's listener (listen)", () => {
  it('follows a target change: off the old target, on the new one', () => {
    const a = new EventTarget();
    const b = new EventTarget();
    const handler = vi.fn();
    // React's order when the target changes: the old effect's cleanup, then the new effect.
    const offA = listen(a, 'resize', () => handler, {});
    a.dispatchEvent(new Event('resize'));
    offA?.();
    listen(b, 'resize', () => handler, {});
    a.dispatchEvent(new Event('resize'));
    b.dispatchEvent(new Event('resize'));
    expect(handler.mock.calls.map(([e]) => (e as Event).target)).toEqual([a, b]);
  });

  it('calls the latest handler without re-subscribing', () => {
    const target = new EventTarget();
    const add = vi.spyOn(target, 'addEventListener');
    let current = vi.fn();
    const first = current;
    listen(target, 'keydown', () => current, {});
    target.dispatchEvent(new Event('keydown'));
    current = vi.fn();
    target.dispatchEvent(new Event('keydown'));
    expect(first).toHaveBeenCalledOnce();
    expect(current).toHaveBeenCalledOnce();
    expect(add).toHaveBeenCalledOnce();
  });

  it('removes with the options it added with (a capture listener comes off)', () => {
    const target = new EventTarget();
    const handler = vi.fn();
    listen(target, 'click', () => handler, { capture: true })?.();
    target.dispatchEvent(new Event('click'));
    expect(handler).not.toHaveBeenCalled();
  });

  it('listens to nothing for no target', () => {
    expect(listen(null, 'click', () => () => {}, {})).toBeUndefined();
  });
});
