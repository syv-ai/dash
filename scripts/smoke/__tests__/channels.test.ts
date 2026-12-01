import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { CHANNELS, DRAWER, GIT_WATCH, LSP, NOT_IDLE } from '../channels.mjs';

// The smoke run's bus expectations (channels.mjs) held statically against
// the channels main sends and the ones the renderer subscribes to, so a renamed
// channel or a new subscriber fails here, not only in `pnpm smoke`.
//
// Both sides are read from source, so the limits are a regex's:
// - The preload is sandboxed and imports types only, so STATIC_EVENTS can't be
//   imported; it is read from the `const STATIC_EVENTS = [...]` literal. The
//   compiler already holds that list equal to MainEvents' static channels.
// - A subscriber is a `bus.on('<channel>'` call with a literal channel, in any
//   renderer file but a test, the only way the renderer subscribes
//   (platform/ipc.ts). A channel passed through a variable or a helper is
//   missed, as is a template literal (the per-id families, PER_ID).
// - It checks which channels, not how many handlers: a call site's count at
//   run time (a loop, a view mounted twice) is the smoke run's to check.

const ROOT = resolve(__dirname, '../../..');
const RENDERER = join(ROOT, 'src/renderer');

function staticEvents(): string[] {
  const source = readFileSync(join(ROOT, 'src/main/preload.ts'), 'utf8');
  const list = /const STATIC_EVENTS = \[([^\]]*)\]/.exec(source)?.[1] ?? '';
  return [...list.matchAll(/'([^']+)'/g)].map((match) => match[1]);
}

function rendererSubscriptions(): Map<string, string[]> {
  const files = readdirSync(RENDERER, { recursive: true, encoding: 'utf8' }).filter(
    (file) => /\.tsx?$/.test(file) && !/(^|\/)__tests__\/|\.test\.tsx?$/.test(file),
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
const events = new Set(staticEvents());
const subscribed = rendererSubscriptions();

describe('smoke bus channels', () => {
  it('reads both sides', () => {
    expect(events.size).toBeGreaterThan(10);
    expect(subscribed.size).toBeGreaterThan(10);
  });

  it('names only channels main sends', () => {
    const unknown = [...expected, ...NOT_IDLE].filter((channel) => !events.has(channel));
    expect(unknown).toEqual([]);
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
    expect(stale).toEqual([]);
  });

  it('excuses no channel it expects', () => {
    expect(NOT_IDLE.filter((channel) => expected.has(channel))).toEqual([]);
  });
});
