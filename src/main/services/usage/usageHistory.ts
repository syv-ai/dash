import * as fs from 'fs';
import * as path from 'path';
import { Worker } from 'worker_threads';
import { app } from 'electron';
import { caught } from '@shared/caught';
import {
  addDays,
  dateOf,
  type DayActivity,
  type TokenSplit,
  type UsageHistory,
} from '@shared/usageHistory';
import { claudeVersionFor } from '@main/claudeContract/claudeVersions';
import { reportFindings } from '@main/claudeContract/driftReporter';
import { readStatsCache, type StatsCache } from '@main/claudeContract/usageStats';
import type { ClaudeHome } from '@main/services/claude';
import { writeFileAtomicAsync } from '@main/utils/atomicWrite';
import type { DayTally, Tallies } from './transcriptTally';
import type { TallyJob } from './transcriptTallyThread';

/** The days Dash counted itself, whole ones only, up to `countedTo`. */
interface Kept {
  countedTo: string;
  days: Record<string, DayTally>;
}

const isMissing = (err: unknown) => (err as NodeJS.ErrnoException).code === 'ENOENT';

/** A JSON file's content; null for none, and for one that can't be read, which is reported. */
async function readJson(file: string): Promise<unknown> {
  try {
    return JSON.parse(await fs.promises.readFile(file, 'utf8'));
  } catch (err) {
    if (!isMissing(err)) caught('usage.readHistory', err);
    return null;
  }
}

async function statsCacheOf(home: ClaudeHome): Promise<StatsCache | null> {
  const raw = await readJson(path.join(home.configDir(), 'stats-cache.json'));
  if (raw === null) return null;
  const { cache, drift } = readStatsCache(raw);
  reportFindings('stats-cache', drift, claudeVersionFor());
  return cache;
}

const keptFile = (home: ClaudeHome) =>
  path.join(app.getPath('userData'), 'usage-history', `${home.id}.json`);

async function keep(file: string, kept: Kept): Promise<void> {
  await fs.promises.mkdir(path.dirname(file), { recursive: true });
  await writeFileAtomicAsync(file, JSON.stringify(kept));
}

const countInThread = (job: TallyJob): Promise<Tallies> =>
  new Promise((resolve, reject) => {
    const thread = new Worker(path.join(__dirname, 'transcriptTallyThread.js'), {
      workerData: job,
    });
    thread.once('message', resolve);
    thread.once('error', reject);
    // Does nothing once it has answered.
    thread.once('exit', () => reject(new Error('The transcripts were not counted')));
  });

/**
 * What the account did, by day: what Claude Code counted, and from there on
 * what the transcripts say. Claude Code counts only as its own Stats are opened
 * and removes transcripts after a month, so Dash keeps the days it counted.
 */
export async function readUsageHistory(
  home: ClaudeHome,
  count: (job: TallyJob) => Promise<Tallies> = countInThread,
): Promise<UsageHistory> {
  const file = keptFile(home);
  const cache = await statsCacheOf(home);
  const kept = (await readJson(file)) as Kept | null;
  const cachedTo = cache?.lastComputedDate ?? '';
  const countedTo = kept && kept.countedTo > cachedTo ? kept.countedTo : cachedTo;
  const since = countedTo ? new Date(`${addDays(countedTo, 1)}T00:00`).getTime() : 0;
  const tallies = await count({ projectsDir: home.projectsDir(), since });
  const counted = Object.fromEntries([...tallies].map(([begins, day]) => [dateOf(begins), day]));

  const own = Object.entries({ ...kept?.days, ...counted }).filter(([date]) => date > cachedTo);
  const today = dateOf(Date.now());
  const wholeDays = own.filter(([date]) => date < today);
  await keep(file, { countedTo: addDays(today, -1), days: Object.fromEntries(wholeDays) }).catch(
    (err: unknown) => caught('usage.keepHistory', err),
  );
  return together(cache, own);
}

const addTo = (sum: TokenSplit, more: TokenSplit): void => {
  sum.input += more.input;
  sum.output += more.output;
  sum.cacheRead += more.cacheRead;
  sum.cacheWrite += more.cacheWrite;
};

const nothing = (): TokenSplit => ({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0 });

function together(cache: StatsCache | null, own: [string, DayTally][]): UsageHistory {
  const models = new Map<string, TokenSplit>();
  const add = (model: string, split: TokenSplit) => {
    const sum = models.get(model) ?? nothing();
    addTo(sum, split);
    models.set(model, sum);
  };
  for (const [model, used] of Object.entries(cache?.modelUsage ?? {})) {
    add(model, {
      input: used.inputTokens,
      output: used.outputTokens,
      cacheRead: used.cacheReadInputTokens,
      cacheWrite: used.cacheCreationInputTokens,
    });
  }
  for (const [, day] of own) {
    for (const [model, split] of Object.entries(day.models)) add(model, split);
  }
  const days: DayActivity[] = [
    ...(cache?.dailyActivity ?? []).map(({ date, messageCount, sessionCount }) => ({
      date,
      messages: messageCount,
      sessions: sessionCount,
    })),
    ...own.map(([date, { messages, sessions }]) => ({ date, messages, sessions })),
  ].filter(({ messages }) => messages > 0);
  const tokens = nothing();
  for (const split of models.values()) addTo(tokens, split);
  const [top] = [...models].sort(([, a], [, b]) => b.input + b.output - (a.input + a.output));
  return {
    days: days.sort((a, b) => (a.date < b.date ? -1 : 1)),
    sessions: (cache?.totalSessions ?? 0) + own.reduce((sum, [, day]) => sum + day.sessions, 0),
    tokens,
    topModel: top?.[0] ?? null,
  };
}
