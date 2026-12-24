import { describe, expect, it } from 'vitest';
import type { SettingsSource } from '../claudeSettingsSources';
import { remoteControlDefault } from '../remoteControlDefault';

const source = (scope: SettingsSource['scope'], on: unknown): SettingsSource => ({
  scope,
  settings: { remoteControlAtStartup: on },
});

describe('remoteControlDefault', () => {
  it.each<[string, SettingsSource[], unknown, boolean]>([
    ['nothing sets it', [], undefined, false],
    ['the person turned it on', [source('user', true)], undefined, true],
    ['only the older state file has it', [], { remoteControlAtStartup: true }, true],
    [
      'the person turned it off since',
      [source('user', false)],
      { remoteControlAtStartup: true },
      false,
    ],
    [
      'managed settings turn it on over the person',
      [source('managed', true), source('user', false)],
      undefined,
      true,
    ],
    [
      'a project turns it off, over managed settings too',
      [source('managed', true), source('project', false)],
      undefined,
      false,
    ],
    ['only a project turns it on', [source('project', true)], undefined, false],
  ])('%s', (_, sources, legacy, on) => {
    expect(remoteControlDefault(sources, legacy)).toBe(on);
  });
});
