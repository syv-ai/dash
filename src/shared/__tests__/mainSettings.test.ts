import { describe, expect, it } from 'vitest';
import { mainSettingDefaults } from '../mainSettings';
import { mainSettingSchemas } from '../schemas/mainSettings';
import { ORCHESTRATOR_PROMPT_MAX } from '../orchestrator';

describe('mainSettingSchemas', () => {
  it('take every default as it is', () => {
    for (const isMac of [true, false]) {
      const defaults = mainSettingDefaults(isMac);
      for (const [key, schema] of Object.entries(mainSettingSchemas)) {
        expect(schema.parse(defaults[key as keyof typeof defaults])).toEqual(
          defaults[key as keyof typeof defaults],
        );
      }
    }
  });

  it.each([
    ['customClaudeEnvVars', { FOO: 1 }],
    ['effortLevel', 'extreme'],
    ['orchestratorPrompt', 'x'.repeat(ORCHESTRATOR_PROMPT_MAX + 1)],
    ['memoryWarningGb', 1000],
    ['commandPriority', 'background'],
    ['links', ['foo']],
  ] as const)('refuse a %s that isn’t one', (key, value) => {
    expect(mainSettingSchemas[key].safeParse(value).success).toBe(false);
  });

  it('cut links to what Dash would itself have saved', () => {
    const raw = { schemes: ['javascript', 'foo', 7], alwaysOpenSchemes: 'slack', extra: true };
    expect(mainSettingSchemas.links.parse(raw)).toEqual({
      schemes: ['foo'],
      alwaysOpenSchemes: [],
      alwaysOpenFileTypes: [],
    });
  });
});
