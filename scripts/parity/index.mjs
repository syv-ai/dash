// Records what Claude Code shows in screen-reader mode, and of some sessions the
// transcript and what Dash's mod posts, as the files the tests read:
//
//   pnpm parity [--only <scenario,…>] [--claude <path>]
//
// Each scenario runs in its own throwaway fixture against a mock API, so it
// needs no account. `git diff` afterwards is what a Claude Code version changed;
// `pnpm parity:read` writes what Dash makes of it.
// macOS, as the committed screens are: Claude Code names keys by OS.

import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { ROOT } from '../instance/process.mjs';
import { closeAll, startFixture } from './fixture.mjs';
import { shapeOfPosts } from './modPosts.mjs';
import { lastDrawn, normalise } from './normalise.mjs';
import { SCENARIOS } from './scenarios.mjs';
import { attach } from './screen.mjs';
import { readTranscript } from './transcript.mjs';

const SCREENS = join(ROOT, 'src/main/claudeContract/screenReader/__tests__/screens');
const CHECKED_VERSION = join(ROOT, 'src/main/claudeContract/screenReader/checkedVersion.ts');
const AT_ONCE = 8;

const { values } = parseArgs({
  options: { only: { type: 'string' }, claude: { type: 'string', default: 'claude' } },
});
const names = values.only?.split(',') ?? Object.keys(SCENARIOS);
const unknown = names.filter((name) => !(name in SCENARIOS));
if (unknown.length) {
  console.error(
    `No scenario ${unknown.join(', ')}. There are: ${Object.keys(SCENARIOS).join(', ')}`,
  );
  process.exit(2);
}

const write = (file, lines) => writeFileSync(join(SCREENS, file), `${lines.join('\n')}\n`);

function writeLists({ commands, settings }) {
  write('commands.txt', commands.toSorted());
  write(
    'settings.txt',
    settings
      .map(({ key, kind, options }) => [key, kind, ...(options ?? [])].join(' · '))
      .toSorted(),
  );
}

async function record(name) {
  const { steps, transcript, ...world } = SCENARIOS[name];
  const fixture = await startFixture({ claude: values.claude, ...world, onLists: writeLists });
  const places = [
    [fixture.root, '/fixture'],
    [ROOT, '/dash'],
    [process.execPath, 'node'],
    [homedir(), '/home'],
  ];
  const screen = attach({ claude: values.claude, fixture });
  try {
    await screen.until(/^claude: Hello from the mock\.$/);
    await screen.until(/^\$/);
    await screen.settle();
    for (const step of steps) {
      if (typeof step === 'string') await screen.write(step);
      else if (step.until) {
        await screen.until(step.until, step.times);
        await screen.settle();
      } else {
        const { lines, cursor } = lastDrawn(screen.read());
        write(`${name}.${step.shot}.screen.txt`, [
          `cursor ${cursor.x},${cursor.y}`,
          ...normalise(lines, places),
        ]);
      }
    }
    if (transcript) {
      write(`${name}.transcript.jsonl`, normalise(await readTranscript(fixture.config), places));
    }
    if (world.dashMod) write(`${name}.post.txt`, shapeOfPosts(fixture.posts));
  } finally {
    screen.close();
    closing.push(
      fixture.close().catch((error) => fail(name, `its session didn't end: ${error.message}`)),
    );
  }
}

for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  process.once(signal, () => void closeAll().finally(() => process.exit(130)));
}
mkdirSync(SCREENS, { recursive: true });
const queue = [...names];
const failed = new Set();
const closing = [];
/** Printed as `report.mjs` reads it. */
function fail(name, why) {
  failed.add(name);
  console.error(`failed ${name}: ${why}`);
}
await Promise.all(
  Array.from({ length: AT_ONCE }, async () => {
    for (let name = queue.shift(); name; name = queue.shift()) {
      try {
        await record(name);
        console.info(`recorded ${name}`);
      } catch (error) {
        fail(name, error.message);
      }
    }
  }),
);
await Promise.all(closing);
// Written last, and only by a full run: the version every screen here is from.
if (!failed.size && !values.only) {
  const version = execFileSync(values.claude, ['--version'], { encoding: 'utf8' }).split(' ')[0];
  const said = readFileSync(CHECKED_VERSION, 'utf8');
  writeFileSync(CHECKED_VERSION, said.replace(/'[^']*';/, `'${version}';`));
}
process.exit(failed.size ? 1 : 0);
