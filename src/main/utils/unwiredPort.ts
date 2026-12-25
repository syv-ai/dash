import { caught } from '@shared/caught';

/**
 * A port's stand-in until main.ts wires the real one. Each method answers as
 * `fallback`'s does (what the real one would before its service starts), and
 * the first call reports, once, that the port was reached unwired: a missed
 * wiring at boot, not a state to rely on. Nested objects are wrapped too.
 */
export function unwiredPort<T extends object>(name: string, fallback: T): T {
  let reported = false;
  const report = (method: string) => {
    if (reported) return;
    reported = true;
    caught('ports.unwired', new Error(), `${name} is not wired: ${method} ran its default`);
  };
  const wrap = (obj: object, prefix: string): object =>
    Object.fromEntries(
      Object.entries(obj).map(([key, value]) => {
        const at = prefix + key;
        if (typeof value === 'function') {
          return [
            key,
            (...args: unknown[]) => {
              report(at);
              return (value as (...a: unknown[]) => unknown)(...args);
            },
          ];
        }
        if (value && typeof value === 'object') return [key, wrap(value, `${at}.`)];
        return [key, value];
      }),
    );
  return wrap(fallback, '') as T;
}
