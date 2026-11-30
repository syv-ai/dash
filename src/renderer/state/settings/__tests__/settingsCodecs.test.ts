import { describe, it, expect } from 'vitest';
import {
  str,
  boolDefaultTrue,
  boolDefaultFalse,
  boolNotFalse,
  strEnum,
  json,
  jsonParsed,
  stringSet,
  strOrUndefined,
} from '../settingsCodecs';

describe('str codec', () => {
  const c = str('dark');
  it('decodes a stored string', () => expect(c.decode('light')).toBe('light'));
  it('falls back to default when absent', () => expect(c.decode(null)).toBe('dark'));
  it('encodes back to the raw string', () => expect(c.encode('light')).toBe('light'));
});

describe('boolean codecs', () => {
  const codecs = { boolDefaultTrue, boolDefaultFalse, boolNotFalse };

  // 'yes' (a hand-edited store) is where boolDefaultTrue and boolNotFalse part.
  it.each([
    ['boolDefaultTrue', null, true],
    ['boolDefaultTrue', 'true', true],
    ['boolDefaultTrue', 'false', false],
    ['boolDefaultTrue', 'yes', false],
    ['boolDefaultFalse', null, false],
    ['boolDefaultFalse', 'true', true],
    ['boolDefaultFalse', 'false', false],
    ['boolDefaultFalse', 'yes', false],
    ['boolNotFalse', null, true],
    ['boolNotFalse', 'true', true],
    ['boolNotFalse', 'false', false],
    ['boolNotFalse', 'yes', true],
  ] as const)('%s decodes %s as %s', (codec, raw, expected) => {
    expect(codecs[codec]().decode(raw)).toBe(expected);
  });

  it.each(Object.keys(codecs) as (keyof typeof codecs)[])(
    '%s encodes a boolean as its string',
    (codec) => {
      expect(codecs[codec]().encode(true)).toBe('true');
      expect(codecs[codec]().encode(false)).toBe('false');
    },
  );
});

describe('strEnum codec', () => {
  const c = strEnum(['main', 'right'] as const, 'right');
  it('decodes an allowed value', () => expect(c.decode('main')).toBe('main'));
  it('absent falls back to default', () => expect(c.decode(null)).toBe('right'));
  it('invalid value falls back to default', () => expect(c.decode('bogus')).toBe('right'));
  it('encodes the raw string', () => expect(c.encode('main')).toBe('main'));
});

describe('json codec', () => {
  const c = json<{ a: number }>({ a: 0 });
  it('parses stored JSON', () => expect(c.decode('{"a":5}')).toEqual({ a: 5 }));
  it('absent falls back to default', () => expect(c.decode(null)).toEqual({ a: 0 }));
  it('invalid JSON falls back to default', () => expect(c.decode('{bad')).toEqual({ a: 0 }));
  it('encodes as JSON', () => expect(c.encode({ a: 5 })).toBe('{"a":5}'));

  it('honors a validator, falling back when it fails', () => {
    const v = json<{ p: string }>({ p: '' }, (x) => typeof (x as { p?: unknown }).p === 'string');
    expect(v.decode('{"p":"ok"}')).toEqual({ p: 'ok' });
    expect(v.decode('{"p":123}')).toEqual({ p: '' });
  });

  it('falls back when the validator throws', () => {
    const v = json<{ p: string }>({ p: '' }, (x) => (x as { p: string }).p.length > 0);
    expect(v.decode('null')).toEqual({ p: '' });
  });
});

describe('jsonParsed codec', () => {
  const c = jsonParsed((v) => (typeof v === 'number' ? Math.max(0, v) : 0));
  it('reads stored JSON through parse', () => expect(c.decode('-3')).toBe(0));
  it('hands parse undefined for an absent key', () => expect(c.decode(null)).toBe(0));
  it('hands parse undefined for invalid JSON', () => expect(c.decode('{bad')).toBe(0));
  it('round-trips a value parse keeps', () => expect(c.decode(c.encode(7))).toBe(7));
  it('lets a throwing parse surface', () => {
    const throwing = jsonParsed(() => {
      throw new Error('bad');
    });
    expect(() => throwing.decode('1')).toThrow('bad');
  });
});

describe('stringSet codec', () => {
  const c = stringSet();
  it('decodes a JSON array into a Set', () => {
    const s = c.decode('["a","b"]');
    expect(s instanceof Set).toBe(true);
    expect([...s]).toEqual(['a', 'b']);
  });
  it('absent yields an empty Set', () => expect([...c.decode(null)]).toEqual([]));
  it('invalid JSON yields an empty Set', () => expect([...c.decode('{bad')]).toEqual([]));
  it('drops non-string members', () => expect([...c.decode('["a",1,null]')]).toEqual(['a']));
  it('encodes a Set as a JSON array', () =>
    expect(c.encode(new Set(['a', 'b']))).toBe('["a","b"]'));
});

describe('strOrUndefined codec', () => {
  const c = strOrUndefined();
  it('absent decodes to undefined', () => expect(c.decode(null)).toBeUndefined());
  it('empty string is preserved', () => expect(c.decode('')).toBe(''));
  it('custom string is preserved', () => expect(c.decode('x')).toBe('x'));
  it('encodes a string as itself', () => expect(c.encode('x')).toBe('x'));
});
