import { DEFAULT_ACCOUNT_ID } from './accounts';
import type { SettingLevel } from './settingLevels';

/** Where a setting's own value is kept. A main task's is its own as a task: the tasks under it inherit that. */
export type LevelScope =
  | { scope: 'app' }
  | { scope: 'project'; id: string }
  | { scope: 'task'; id: string };

/** What a value is asked for: a scope, or a task not made yet, by where it would go. */
export type LevelPlace =
  | LevelScope
  | { scope: 'newTask'; projectId: string; mainTaskId: string | null };

/** The settings main keeps at several levels, each with what it is when no level sets it. */
export const LEVELED_SETTINGS = {
  /** The account (shared/accounts) a session starts on, by id. */
  account: { appDefault: DEFAULT_ACCOUNT_ID },
} as const;
export type LeveledSetting = keyof typeof LEVELED_SETTINGS;

/** A setting as one place sees it. */
export interface LevelReading {
  /** What the place itself sets; null where it inherits. */
  own: string | null;
  /** What it gets when it sets nothing, and the level that says so. */
  inherited: { value: string; from: SettingLevel };
}

/** The value a place has whatever any level says now: a conversation is on its account until it is moved. */
export interface HeldValue {
  value: string;
  /** It is a main task's: its own value, which it can still set, decides for the tasks under it. */
  setsUnder: boolean;
}

/**
 * Whether a main task's own value is a choice for the tasks under it, apart
 * from its own conversation, which is on another: a move of that leaves it.
 */
export const choosesForUnder = (own: string | null, { value, setsUnder }: HeldValue): boolean =>
  setsUnder && own !== null && own !== value;

/** What ties a place to a value apart from the levels. */
export interface Placement {
  /** Null when the levels decide. */
  held: HeldValue | null;
  /** The value a running session goes on with until it next starts, where that isn't what the levels say now. */
  runsOn: string | null;
}

/** A reading with what the place is tied to. */
export interface PlacedReading extends LevelReading, Placement {}
