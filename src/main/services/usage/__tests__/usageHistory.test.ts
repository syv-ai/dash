import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ClaudeHome } from '@main/services/claude';
import { tallyTranscripts } from '../transcriptTally';
import { readUsageHistory } from '../usageHistory';

const h = vi.hoisted(() => ({ userData: '' }));
vi.mock('electron', () => ({ app: { getPath: () => h.userData } }));

const TODAY = new Date(2026, 11, 27, 9);
let root: string;
let home: ClaudeHome;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'usage-history-'));
  h.userData = path.join(root, 'dash');
  fs.mkdirSync(path.join(root, 'claude/projects/p/s2/subagents'), { recursive: true });
  home = {
    id: 'default',
    configDir: () => path.join(root, 'claude'),
    projectsDir: () => path.join(root, 'claude/projects'),
  } as ClaudeHome;
  vi.useFakeTimers({ toFake: ['Date'], now: TODAY });
});
afterEach(() => {
  vi.useRealTimers();
  fs.rmSync(root, { recursive: true });
});

const read = () =>
  readUsageHistory(home, ({ projectsDir, since }) => tallyTranscripts(projectsDir, since));

const at = (day: number, hour = 12) => new Date(2026, 11, day, hour).toISOString();
const said = (type: string, timestamp: string) => ({ type, timestamp });
const reply = (timestamp: string, id: string, output: number, model = 'claude-opus-5-6') => ({
  ...said('assistant', timestamp),
  message: { id, model, usage: { input_tokens: 1, output_tokens: output } },
});
const transcript = (name: string, lines: object[]) =>
  fs.writeFileSync(
    path.join(root, 'claude/projects/p', name),
    lines.map((line) => `${JSON.stringify(line)}\n`).join(''),
  );
const cache = (lastComputedDate: string, date: string) =>
  fs.writeFileSync(
    path.join(root, 'claude/stats-cache.json'),
    JSON.stringify({
      lastComputedDate,
      dailyActivity: [{ date, messageCount: 7, sessionCount: 3 }],
      modelUsage: {
        'claude-opus-5-5': {
          inputTokens: 100,
          outputTokens: 200,
          cacheReadInputTokens: 300,
          cacheCreationInputTokens: 400,
        },
      },
      totalSessions: 3,
    }),
  );

it("counts the days after Claude Code's own as it does", async () => {
  cache('2026-12-25', '2026-12-25');
  transcript('s1.jsonl', [
    said('user', at(25)),
    said('user', at(26)),
    // Two parts of one reply, each with the usage of the whole.
    reply(at(26), 'm1', 50),
    reply(at(26), 'm1', 50),
    said('queue-operation', at(26)),
  ]);
  transcript('s2.jsonl', [said('user', at(27, 8)), said('attachment', at(27, 8))]);
  transcript('s2/subagents/agent-a.jsonl', [said('user', at(27, 8)), reply(at(27, 8), 'm2', 9)]);

  expect(await read()).toEqual({
    days: [
      { date: '2026-12-25', messages: 7, sessions: 3 },
      { date: '2026-12-26', messages: 3, sessions: 0 },
      { date: '2026-12-27', messages: 2, sessions: 1 },
    ],
    sessions: 4,
    tokens: { input: 102, output: 259, cacheRead: 300, cacheWrite: 400 },
    topModel: 'claude-opus-5-5',
  });
});

it('keeps the days it counted once their transcripts are gone, but for one still going on', async () => {
  transcript('s1.jsonl', [said('user', at(26)), said('user', at(27, 8))]);
  const first = await read();
  expect(first.days.map(({ date }) => date)).toEqual(['2026-12-26', '2026-12-27']);
  fs.rmSync(path.join(root, 'claude/projects/p/s1.jsonl'));
  expect(await read()).toMatchObject({
    days: [{ date: '2026-12-26', messages: 1 }],
    sessions: 1,
  });
});

it('counts no day twice once Claude Code has counted it too', async () => {
  transcript('s1.jsonl', [said('user', at(26))]);
  await read();
  cache('2026-12-26', '2026-12-26');
  expect((await read()).days).toEqual([{ date: '2026-12-26', messages: 7, sessions: 3 }]);
});

it('is empty for an account that has done nothing', async () => {
  fs.rmSync(path.join(root, 'claude'), { recursive: true });
  expect(await read()).toMatchObject({ days: [], sessions: 0, topModel: null });
});
