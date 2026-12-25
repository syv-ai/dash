import { afterEach, describe, expect, it, vi } from 'vitest';
import { unwiredPort } from '../unwiredPort';

afterEach(() => vi.restoreAllMocks());

describe('unwiredPort', () => {
  it('answers as the fallback does, nested methods too', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const port = unwiredPort('demo', {
      count: () => 0,
      load: async () => 'none',
      usage: { limit: (n: number) => n * 2 },
    });
    expect(port.count()).toBe(0);
    await expect(port.load()).resolves.toBe('none');
    expect(port.usage.limit(2)).toBe(4);
  });

  it('reports once that the port was reached unwired, naming the first method', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const port = unwiredPort('demo', { a: () => {}, nested: { b: () => {} } });
    expect(error).not.toHaveBeenCalled();
    port.nested.b();
    port.a();
    port.nested.b();
    expect(error).toHaveBeenCalledTimes(1);
    expect(error).toHaveBeenCalledWith(
      '[fault] [ports.unwired] demo is not wired: nested.b ran its default',
      expect.any(Error),
    );
  });
});
