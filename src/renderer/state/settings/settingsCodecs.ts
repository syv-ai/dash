/** A codec maps a typed setting value to/from its stored string form.
 *  `decode` receives null when the key is absent and must return a default. */
export interface Codec<T> {
  decode: (raw: string | null) => T;
  encode: (value: T) => string;
}

/** Raw string value; `def` used when the key is absent. */
export function str(def: string): Codec<string> {
  return { decode: (raw) => (raw === null ? def : raw), encode: (v) => v };
}

/** Boolean stored as 'true'/'false', defaulting to true when the key is absent. */
export function boolDefaultTrue(): Codec<boolean> {
  return { decode: (raw) => (raw === null ? true : raw === 'true'), encode: (v) => String(v) };
}

/** Boolean stored as 'true'/'false', defaulting to false when absent. */
export function boolDefaultFalse(): Codec<boolean> {
  return { decode: (raw) => raw === 'true', encode: (v) => String(v) };
}

/** Boolean defaulting to true unless explicitly 'false'. */
export function boolNotFalse(): Codec<boolean> {
  return { decode: (raw) => raw !== 'false', encode: (v) => String(v) };
}

/** String constrained to `allowed`; invalid/absent values fall back to `def`. */
export function strEnum<T extends string>(allowed: readonly T[], def: T): Codec<T> {
  return {
    decode: (raw) => (raw !== null && allowed.includes(raw as T) ? (raw as T) : def),
    encode: (v) => v,
  };
}

/** string | undefined: an absent key decodes to undefined; any stored string is kept verbatim. */
export function strOrUndefined(): Codec<string | undefined> {
  return {
    decode: (raw) => (raw === null ? undefined : raw),
    encode: (v) => v ?? '',
  };
}

/** Set<string> stored as a JSON string array. Parse failure → empty Set. */
export function stringSet(): Codec<Set<string>> {
  return {
    decode: (raw) => {
      if (raw === null) return new Set();
      try {
        const arr: unknown = JSON.parse(raw);
        return Array.isArray(arr)
          ? new Set(arr.filter((x): x is string => typeof x === 'string'))
          : new Set();
      } catch {
        return new Set();
      }
    },
    encode: (v) => JSON.stringify([...v]),
  };
}

/**
 * JSON value read through `parse`, which gets `undefined` for an absent key or
 * invalid JSON and returns the value to use.
 */
export function jsonParsed<T>(parse: (value: unknown) => T): Codec<T> {
  return {
    decode: (raw) => {
      let value: unknown;
      try {
        value = raw === null ? undefined : JSON.parse(raw);
      } catch {
        value = undefined;
      }
      return parse(value);
    },
    encode: (v) => JSON.stringify(v),
  };
}

/** JSON value; a parse failure, or a value `validate` rejects or throws on, falls back to `def`. */
export function json<T>(def: T, validate?: (v: unknown) => boolean): Codec<T> {
  const accepts = (v: unknown): boolean => {
    try {
      return !validate || validate(v);
    } catch {
      return false;
    }
  };
  // JSON.parse never yields undefined, so undefined is the absent or broken value.
  return jsonParsed((v) => (v !== undefined && accepts(v) ? (v as T) : def));
}
