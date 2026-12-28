import { z } from 'zod';
import { driftValue, type DriftFinding } from './types';

/**
 * The drift in `value` against a contract schema: a strict object reports a
 * field Claude Code added as `unexpected-field`. The parsed result is never
 * used, so a mismatch changes nothing downstream.
 */
export function checkShape(schema: z.ZodType, value: unknown): DriftFinding[] {
  const result = schema.safeParse(value, { reportInput: true });
  if (result.success) return [];
  const findings = new Map<string, DriftFinding>();
  const add = (f: DriftFinding) => {
    const key = `${f.kind}\0${f.path}\0${f.value ?? ''}`;
    if (!findings.has(key)) findings.set(key, f);
  };
  for (const issue of result.error.issues) {
    const at = fieldPath(schema, issue.path) || '$';
    switch (issue.code) {
      case 'unrecognized_keys':
        for (const key of issue.keys) {
          const name = driftValue(key) ?? '*';
          add({ kind: 'unexpected-field', path: at === '$' ? name : `${at}.${name}` });
        }
        break;
      case 'invalid_type':
        add({
          kind: 'input' in issue && issue.input !== undefined ? 'wrong-type' : 'missing-field',
          path: at,
        });
        break;
      case 'invalid_value': {
        const input = 'input' in issue ? issue.input : undefined;
        if (input === undefined) {
          add({ kind: 'missing-field', path: at });
          break;
        }
        const value = driftValue(input);
        add({ kind: 'unknown-enum-value', path: at, ...(value === undefined ? {} : { value }) });
        break;
      }
      default:
        add({ kind: 'wrong-type', path: at });
    }
  }
  return [...findings.values()];
}

/** The findings of a value that stands at `base` in what was read. */
export function under(base: string, findings: readonly DriftFinding[]): DriftFinding[] {
  return findings.map((f) => ({ ...f, path: f.path === '$' ? base : `${base}.${f.path}` }));
}

/**
 * `['background_tasks', 0, 'type']` → `background_tasks[].type`. Only keys the
 * schema names are written: any other (a `z.record`'s) is data, such as the
 * person's plugin or folder, and reads `*`.
 */
function fieldPath(schema: z.ZodType, segments: readonly PropertyKey[]): string {
  let out = '';
  let at: unknown = schema;
  for (const segment of segments) {
    while (at instanceof z.ZodOptional || at instanceof z.ZodNullable) at = at.unwrap();
    if (typeof segment === 'number') {
      out += '[]';
      at = at instanceof z.ZodArray ? at.element : undefined;
      continue;
    }
    const field: unknown = at instanceof z.ZodObject ? at.shape[String(segment)] : undefined;
    out = join(out, field ? String(segment) : '*');
    at = field ?? (at instanceof z.ZodRecord ? at.valueType : undefined);
  }
  return out;
}

function join(base: string, key: string): string {
  return base ? `${base}.${key}` : key;
}
