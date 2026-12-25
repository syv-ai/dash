import { execFile } from 'node:child_process';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  caught,
  caughtAs,
  caughtParts,
  ExpectedError,
  isExpected,
  setFaultSink,
  TakenErrors,
} from '../caught';

/** What Node really rejects with, for a program run with `args`. */
const childFailure = (args: string[], options = {}) =>
  new Promise<unknown>((resolve) =>
    execFile(process.execPath, args, options, (error) => resolve(error)),
  );
const coded = (code: unknown) => Object.assign(new Error('x'), { code });
const thrownBy = (run: () => unknown): unknown => {
  try {
    return run();
  } catch (error) {
    return error;
  }
};

const circular = () => {
  const error = new ExpectedError('no');
  return Object.assign(error, { cause: error });
};

describe('isExpected', () => {
  class Refused extends ExpectedError {}
  it.each([
    ['a class that says so', new Refused('no')],
    ['an aborted call', new DOMException('stop', 'AbortError')],
    ["Monaco's cancelled call", Object.assign(new Error('Canceled'), { name: 'Canceled' })],
    ['a refusal made of an answer', new Refused('no', { cause: coded('ENOENT') })],
    ['a refusal of a refusal', new Refused('no', { cause: new Refused('no') })],
    [
      'a fetch with no network',
      Object.assign(new TypeError('fetch failed'), { cause: coded('ENOTFOUND') }),
    ],
    [
      'a fetch behind a proxy whose certificate is not trusted',
      Object.assign(new TypeError('fetch failed'), { cause: coded('SELF_SIGNED_CERT_IN_CHAIN') }),
    ],
    ['a network that is down', coded('ENETDOWN')],
    ["Node's abort code", coded('ABORT_ERR')],
    ['a file that is not there', coded('ENOENT')],
    ['a host out of reach', coded('ENOTFOUND')],
    ['text that is not JSON', thrownBy(() => JSON.parse('{'))],
    ['text that is not an address', thrownBy(() => new URL('::'))],
    ['text that is not percent-encoded', thrownBy(() => decodeURIComponent('%'))],
    ['a call out of its time', new DOMException('late', 'TimeoutError')],
    [
      'a host that never took the connection',
      Object.assign(new TypeError('fetch failed'), { cause: coded('UND_ERR_CONNECT_TIMEOUT') }),
    ],
  ])('takes %s for an answer', (_what, error) => {
    expect(isExpected(error)).toBe(true);
  });

  it('takes a program that ran and failed, or was stopped, for an answer', async () => {
    expect(isExpected(await childFailure(['-e', 'process.exit(3)']))).toBe(true);
    expect(
      isExpected(await childFailure(['-e', 'setTimeout(() => {}, 9e4)'], { timeout: 1 })),
    ).toBe(true);
  });

  it.each([
    ['a bare Error', new Error('x')],
    ['a refusal made of a bug', new ExpectedError('no', { cause: new TypeError('x') })],
    [
      'a refusal of one made of what the system refused',
      new ExpectedError('no', { cause: new ExpectedError('no', { cause: coded('EPERM') }) }),
    ],
    ['a refusal whose cause leads back to itself', circular()],
    ['a TypeError', new TypeError('x')],
    ['what the system refused', coded('EPERM')],
    ['a path too long', coded('ENAMETOOLONG')],
    ["a DOMException, for all its class's numeric code", new DOMException('x', 'DataCloneError')],
    ['a thrown string', 'x'],
    ['nothing', undefined],
  ])('takes %s for a fault', (_what, error) => {
    expect(isExpected(error)).toBe(false);
  });
});

describe('caught', () => {
  const sink = vi.fn();
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    setFaultSink(sink);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    sink.mockClear();
    setFaultSink(null);
  });

  it('logs a fault with its note and sends it without', () => {
    const error = new TypeError('x');
    caught('demo.write', error, 'task 7');
    expect(console.error).toHaveBeenCalledWith('[fault] [demo.write] task 7', error);
    expect(sink.mock.calls).toEqual([['demo.write', error]]);
  });

  it('sends no expected error, and logs one only with a note', () => {
    const error = coded('ENOENT');
    caught('demo.read', error);
    expect(console.warn).not.toHaveBeenCalled();
    caught('demo.read', error, 'task 7');
    expect(console.warn).toHaveBeenCalledWith('[demo.read] task 7', error);
    expect(console.error).not.toHaveBeenCalled();
    expect(sink).not.toHaveBeenCalled();
  });

  it('goes on with a value', async () => {
    const error = new TypeError('x');
    await expect(Promise.reject(error).catch(caughtAs('demo.read', null))).resolves.toBeNull();
    expect(sink.mock.calls).toEqual([['demo.read', error]]);
  });

  it('sends what of several reads was a fault', async () => {
    const error = new TypeError('x');
    const reads = [Promise.resolve(1), Promise.reject(error), Promise.reject(coded('ENOENT'))];
    caughtParts('demo.read', await Promise.allSettled(reads));
    expect(sink.mock.calls).toEqual([['demo.read', error]]);
  });

  it('only logs before a sink is set', () => {
    setFaultSink(null);
    expect(() => caught('demo.write', new Error('x'))).not.toThrow();
    expect(console.error).toHaveBeenCalledOnce();
  });
});

describe('TakenErrors', () => {
  it('takes one fault once, whichever error of its chain comes first', () => {
    const wrap = (cause: unknown) => Object.assign(new Error('wrapped'), { cause });
    const [inner, outer] = [new Error('x'), new Error('y')];
    const taken = new TakenErrors();
    expect(taken.take(inner)).toBe(true);
    expect(taken.take(wrap(wrap(inner)))).toBe(false);
    const wrapped = wrap(outer);
    expect(taken.take(wrapped)).toBe(true);
    expect(taken.take(outer)).toBe(false);
    expect(taken.take(wrap(outer))).toBe(false);
    expect(taken.take(new Error('x'))).toBe(true);
  });

  it('takes what is no object each time, and ends on a chain that leads back', () => {
    const taken = new TakenErrors();
    expect([taken.take('x'), taken.take('x')]).toEqual([true, true]);
    const loop: Error & { cause?: unknown } = new Error('x');
    loop.cause = loop;
    expect([taken.take(loop), taken.take(loop)]).toEqual([true, false]);
  });
});
