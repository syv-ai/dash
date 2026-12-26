import type { LeveledSetting, LevelPlace, PlacedReading } from '@shared/leveledSettings';
import { createResource, request } from '@renderer/platform';

/** A setting with levels as one place sees it: its own value, and what it inherits. */
export const levelReading = createResource<
  { key: LeveledSetting; place: LevelPlace },
  PlacedReading
>({
  name: 'levelReading',
  key: (k) => JSON.stringify(k),
  fetch: (k) => request('levels:get', k),
  staleMs: 0,
});
