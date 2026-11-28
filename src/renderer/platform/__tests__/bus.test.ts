import { describe, expect, expectTypeOf, it, vi } from 'vitest';
import { createBus } from '../bus';

interface Events {
  changed: { id: string };
  tick: number;
  reset: void;
}

describe('createBus', () => {
  it('on returns an unsubscribe that stops delivery', () => {
    const bus = createBus<Events>();
    const seen: string[] = [];
    const off = bus.on('changed', ({ id }) => seen.push(id));
    bus.emit('changed', { id: 'a' });
    off();
    bus.emit('changed', { id: 'b' });
    expect(seen).toEqual(['a']);
  });

  it('delivers to every handler of the channel, and to no other channel', () => {
    const bus = createBus<Events>();
    const first = vi.fn();
    const second = vi.fn();
    const other = vi.fn();
    bus.on('tick', first);
    bus.on('tick', second);
    bus.on('changed', other);
    bus.emit('tick', 1);
    expect(first).toHaveBeenCalledWith(1);
    expect(second).toHaveBeenCalledWith(1);
    expect(other).not.toHaveBeenCalled();
  });

  it('a throwing handler does not stop the next', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const bus = createBus<Events>();
    const next = vi.fn();
    bus.on('tick', () => {
      throw new Error('boom');
    });
    bus.on('tick', next);
    expect(() => bus.emit('tick', 1)).not.toThrow();
    expect(next).toHaveBeenCalledWith(1);
    expect(error).toHaveBeenCalled();
    error.mockRestore();
  });

  it('unsubscribing inside a handler is safe', () => {
    const bus = createBus<Events>();
    const seen: string[] = [];
    const offFirst = bus.on('tick', () => {
      seen.push('first');
      offFirst();
      offThird();
    });
    bus.on('tick', () => seen.push('second'));
    const offThird = bus.on('tick', () => seen.push('third'));

    bus.emit('tick', 1);
    // The third was removed before its turn; the second still ran.
    expect(seen).toEqual(['first', 'second']);
    bus.emit('tick', 2);
    expect(seen).toEqual(['first', 'second', 'second']);
  });

  it('an unsubscribe called twice removes only its own handler', () => {
    const bus = createBus<Events>();
    const handler = vi.fn();
    const off = bus.on('tick', handler);
    bus.on('tick', handler);
    off();
    off();
    bus.emit('tick', 1);
    expect(handler).toHaveBeenCalledOnce();
  });

  it('onFirst runs on the first handler and its return on the last leaving', () => {
    const detach = vi.fn();
    const onFirst = vi.fn(() => detach);
    const bus = createBus<Events>({ onFirst });

    const offA = bus.on('tick', () => {});
    const offB = bus.on('tick', () => {});
    expect(onFirst.mock.calls).toEqual([['tick']]);

    offA();
    expect(detach).not.toHaveBeenCalled();
    offB();
    expect(detach).toHaveBeenCalledOnce();

    // A channel that emptied attaches again.
    bus.on('tick', () => {});
    expect(onFirst).toHaveBeenCalledTimes(2);
  });

  it('registers nothing when onFirst refuses the channel', () => {
    const bus = createBus<Events>({
      onFirst: () => {
        throw new Error('not a channel');
      },
    });
    expect(() => bus.on('tick', () => {})).toThrow('not a channel');
    expect(bus.counts()).toEqual({});
  });

  it('emit inside emit delivers in order', () => {
    const bus = createBus<Events>();
    const seen: string[] = [];
    bus.on('tick', (n) => {
      seen.push(`a${n}`);
      if (n === 1) bus.emit('tick', 2);
    });
    bus.on('tick', (n) => seen.push(`b${n}`));
    bus.emit('tick', 1);
    expect(seen).toEqual(['a1', 'b1', 'a2', 'b2']);
  });

  it('counts() reports handlers per channel', () => {
    const bus = createBus<Events>();
    expect(bus.counts()).toEqual({});
    const off = bus.on('tick', () => {});
    bus.on('tick', () => {});
    bus.on('changed', () => {});
    expect(bus.counts()).toEqual({ tick: 2, changed: 1 });
    off();
    expect(bus.counts()).toEqual({ tick: 1, changed: 1 });
  });

  it('void events take no payload', () => {
    const bus = createBus<Events>();
    const handler = vi.fn();
    bus.on('reset', handler);
    bus.emit('reset');
    expect(handler).toHaveBeenCalledWith();

    expectTypeOf(bus.emit<'reset'>).parameters.toEqualTypeOf<[channel: 'reset']>();
    expectTypeOf(bus.emit<'tick'>).parameters.toEqualTypeOf<[channel: 'tick', payload: number]>();
    // @ts-expect-error reset has no payload
    bus.emit('reset', 1);
    // @ts-expect-error tick needs its payload
    bus.emit('tick');
    // @ts-expect-error not a channel
    bus.on('nope', () => {});
  });
});
