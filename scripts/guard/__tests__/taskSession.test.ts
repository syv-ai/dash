import { describe, expect, it } from 'vitest';
import { ESLint } from 'eslint';
import { TASK_SESSION_OWNER } from '../selectors.mjs';

/** The repo's own config with only this rule, and no type information (it needs none). */
const eslint = new ESLint({
  ruleFilter: ({ ruleId }) => ruleId === 'db/task-session',
  overrideConfig: { languageOptions: { parserOptions: { project: false } } },
});

/** How often the rule fires on `code` as the content of `filePath`. */
async function findings(code: string, filePath: string): Promise<number> {
  const [result] = await eslint.lintText(code, { filePath });
  expect(result!.messages.filter((m) => m.fatal)).toEqual([]);
  return result!.messages.filter((m) => m.ruleId === 'db/task-session').length;
}

const SERVICE = 'src/main/services/session/TaskSessionService.ts';

describe('db/task-session', () => {
  it.each([
    'databaseService.setTaskSession(id, { jobId, sessionId });',
    'databaseService.noteTaskSession(id, sessionId);',
    'const { setTaskSession } = databaseService;',
  ])('flags %s', async (code) => {
    expect(await findings(code, SERVICE)).toBe(1);
  });

  it('lets the wrappers, other calls, their owner and tests through', async () => {
    expect(await findings('setTaskSession(id, session);', SERVICE)).toBe(0);
    expect(await findings('databaseService.getTaskSessions(id);', SERVICE)).toBe(0);
    const call = 'databaseService.setTaskSession(id, session);';
    expect(await findings(call, TASK_SESSION_OWNER)).toBe(0);
    expect(await findings(call, 'src/main/db/__tests__/x.test.ts')).toBe(0);
  });
});
