/**
 * `tasks.env` as stored: a JSON object of the task's env vars, the
 * names readable and each value marked by how it is kept. A bare string is a
 * value from before the mark, in plain text.
 */
import { caught } from '@shared/caught';
import type { TaskEnvChange, TaskEnvValue } from '@shared/taskEnv';
import { decryptSecret, encryptSecret, keychainAvailable } from '@main/utils/keychain';
import { IpcError } from '@main/utils/errors';

type StoredValue =
  | string
  /** A safeStorage blob, base64. */
  | { safeStorage: string }
  /** Written where there is no keychain. */
  | { plain: string };

type StoredEnv = Record<string, StoredValue>;

function isStoredValue(value: unknown): value is StoredValue {
  if (typeof value === 'string') return true;
  if (!value || typeof value !== 'object') return false;
  const v = value as Record<string, unknown>;
  return typeof v.safeStorage === 'string' || typeof v.plain === 'string';
}

/** The column as read: a broken value, or a broken entry, reads as none. */
function parse(column: string | null): StoredEnv {
  if (!column) return {};
  try {
    const parsed: unknown = JSON.parse(column);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return Object.fromEntries(Object.entries(parsed).filter((e) => isStoredValue(e[1])));
  } catch (err) {
    caught('db.parseTaskEnv', err);
    return {};
  }
}

function serialize(env: StoredEnv): string | null {
  return Object.keys(env).length > 0 ? JSON.stringify(env) : null;
}

/** A value as it goes to disk: encrypted under a keychain, else plain (the
 *  database is the user's own, 0600, and the env must outlive a restart). */
function store(value: string): StoredValue {
  return keychainAvailable() ? { safeStorage: encryptSecret(value) } : { plain: value };
}

/** A stored value's text, or null when this build can't decrypt it. */
function read(value: StoredValue): string | null {
  if (typeof value === 'string') return value;
  return 'plain' in value ? value.plain : decryptSecret(value.safeStorage);
}

/** A new task's env as stored; null for none. */
export function encodeTaskEnv(env: Readonly<Record<string, string>> | undefined): string | null {
  return serialize(Object.fromEntries(Object.entries(env ?? {}).map(([k, v]) => [k, store(v)])));
}

/**
 * The column after `patch`, which names every var the task keeps: a value
 * replaces, null keeps the stored one as it is (unreadable included). Throws
 * on a null for a var the task doesn't have.
 */
export function changeTaskEnv(column: string | null, patch: TaskEnvChange): string | null {
  const saved = parse(column);
  const next: StoredEnv = {};
  for (const [key, value] of Object.entries(patch)) {
    if (value !== null) {
      next[key] = store(value);
      continue;
    }
    const kept = saved[key];
    if (kept === undefined) throw new IpcError(`${key} has no saved value to keep.`, 'VALIDATION');
    next[key] = kept;
  }
  return serialize(next);
}

/** Each var's name and whether its value can be read, never the value: by
 *  how it is stored, without decrypting (the task list reads it often), and
 *  `unreadable` for the names a session start failed to decrypt. */
export function taskEnvStates(
  column: string | null,
  unreadable: ReadonlySet<string>,
): Record<string, TaskEnvValue> {
  return Object.fromEntries(
    Object.keys(parse(column)).map((k) => [k, unreadable.has(k) ? 'unreadable' : 'saved']),
  );
}

/** The env a session starts with, and the vars whose value can't be read. */
export function decodeTaskEnv(column: string | null): {
  env: Record<string, string>;
  unreadable: string[];
} {
  const env: Record<string, string> = {};
  const unreadable: string[] = [];
  for (const [key, stored] of Object.entries(parse(column))) {
    const value = read(stored);
    if (value === null) unreadable.push(key);
    else env[key] = value;
  }
  return { env, unreadable };
}

/** The column with every plain value encrypted, or null when nothing is
 *  plain. Only where `keychainAvailable()`. */
export function sealTaskEnv(column: string | null): string | null {
  const saved = parse(column);
  let changed = false;
  const next: StoredEnv = {};
  for (const [key, stored] of Object.entries(saved)) {
    const plain = typeof stored === 'string' ? stored : 'plain' in stored ? stored.plain : null;
    next[key] = plain === null ? stored : store(plain);
    if (plain !== null) changed = true;
  }
  return changed ? serialize(next) : null;
}
