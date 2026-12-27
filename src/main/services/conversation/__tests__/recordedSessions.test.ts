import { readdirSync, readFileSync } from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';
import type { LivePost } from '@shared/conversation/live';
import { livePostSchema } from '@main/claudeContract/screenReader';
import { transcriptEntry } from '../transcriptEntry';

// What `pnpm parity` recorded of a session beside its screens: its transcript
// file (`.transcript.jsonl`), read here as `.entries.txt`, and the shape of what
// Dash's own mod posted.
const DIR = path.join(__dirname, '../../../claudeContract/screenReader/__tests__/screens');
const TRANSCRIPT = '.transcript.jsonl';
const read = (file: string) => readFileSync(path.join(DIR, file), 'utf8');
const names = readdirSync(DIR)
  .filter((file) => file.endsWith(TRANSCRIPT))
  .map((file) => file.slice(0, -TRANSCRIPT.length));

describe('recorded transcripts', () => {
  it.each(names)('%s', async (name) => {
    const entries = read(`${name}${TRANSCRIPT}`).trimEnd().split('\n').map(transcriptEntry);
    await expect(`${JSON.stringify(entries, null, 2)}\n`).toMatchFileSnapshot(
      path.join(DIR, `${name}.entries.txt`),
    );
  });
});

it("takes all that Dash's mod posts", () => {
  const { commands, ...post } = JSON.parse(read('dash-mod.post.txt')) as Required<LivePost>;
  const taken = livePostSchema.parse({ ...post, commands });
  expect(taken).toMatchObject(post);
  expect(taken.commands?.map(({ source }) => source)).toEqual(commands.map(({ source }) => source));
  // One of each kind there is to post, so that none is missed for not having come.
  expect(post).toMatchObject({
    blocks: [{ kind: 'text' }, { kind: 'tool' }],
    agents: [{}],
    scripts: [{}],
  });
});
