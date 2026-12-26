import { z } from 'zod';
import {
  LEVELED_SETTINGS,
  type LeveledSetting,
  type LevelPlace,
  type PlacedReading,
  type LevelScope,
} from '../../leveledSettings';
import { invoke, returns, type DomainContract } from './define';

const key = z.enum(Object.keys(LEVELED_SETTINGS) as [LeveledSetting, ...LeveledSetting[]]);
const id = z.string().min(1);

const scope = z.discriminatedUnion('scope', [
  z.object({ scope: z.literal('app') }),
  z.object({ scope: z.literal('project'), id }),
  z.object({ scope: z.literal('task'), id }),
]) satisfies z.ZodType<LevelScope, LevelScope>;

const place = z.discriminatedUnion('scope', [
  ...scope.options,
  z.object({ scope: z.literal('newTask'), projectId: id, mainTaskId: id.nullable() }),
]) satisfies z.ZodType<LevelPlace, LevelPlace>;

/** The settings kept at several levels: a task's, its main task's, its project's and the app's. */
export const levelsContract = {
  /** What a place sets itself, and what it would inherit, and what it is held to. */
  'levels:get': invoke([z.object({ key, place })], returns<PlacedReading>()),
  /** Set a place's own value; null leaves it to the wider levels. Refused where the setting can't change there now. */
  'levels:set': invoke([z.object({ key, scope, value: z.string().min(1).nullable() })]),
} satisfies DomainContract<'levels'>;
