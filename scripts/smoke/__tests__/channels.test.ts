import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { CHANNELS, DRAWER, GIT_WATCH, LSP, NOT_IDLE } from '../channels.mjs';

// - A subscriber is a literal `bus.on('<channel>'` call; a channel passed
//   through a variable or a per-id template literal (PER_ID) is missed.
// - Handler counts are the smoke run's to check, not this test's.

const RENDERER = join(resolve(__dirname, '../../..'), 'src/renderer');

function rendererSubscriptions(): Map<string, string[]> {
  const files = readdirSync(RENDERER, { recursive: true, encoding: 'utf8' }).filter(
    (file) => /\.tsx?$/.test(file) && !/(^|[\\/])__tests__[\\/]|\.test\.tsx?$/.test(file),
  );
  const subscribers = new Map<string, string[]>();
  for (const file of files) {
    const source = readFileSync(join(RENDERER, file), 'utf8');
    for (const [, channel] of source.matchAll(/\bbus\.on\(\s*['"]([^'"]+)['"]/g)) {
      subscribers.set(channel, [...(subscribers.get(channel) ?? []), file]);
    }
  }
  return subscribers;
}

const expected = new Set(
  [CHANNELS, DRAWER, GIT_WATCH, LSP].flatMap((counts) => Object.keys(counts)),
);
const subscribed = rendererSubscriptions();

describe('smoke bus channels', () => {
  it('reads the renderer subscribers', () => {
    expect(subscribed.size).toBeGreaterThan(10);
  });

  it('expects or excuses every channel the renderer subscribes to', () => {
    const unaccounted = [...subscribed]
      .filter(([channel]) => !expected.has(channel) && !NOT_IDLE.includes(channel))
      .map(([channel, files]) => `${channel} (${files.join(', ')})`);
    expect(
      unaccounted,
      'add each to CHANNELS or an overlay in scripts/smoke/channels.mjs, or to NOT_IDLE with why',
    ).toEqual([]);
  });

  it('expects or excuses only channels the renderer subscribes to', () => {
    const stale = [...expected, ...NOT_IDLE].filter((channel) => !subscribed.has(channel));
    expect(
      stale,
      'remove each from scripts/smoke/channels.mjs, or the renderer stopped subscribing to it',
    ).toEqual([]);
  });

  it('excuses no channel it expects', () => {
    expect(NOT_IDLE.filter((channel) => expected.has(channel))).toEqual([]);
  });
});
