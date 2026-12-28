import { expect, it } from 'vitest';
import type { PanelItem } from '@shared/conversation/panel';
import { isNamed } from '@shared/conversation/backgroundTasks';
import { shownScriptIn, watchedArtifact } from '../readers/scripts';
import { tasksIn } from '../readers/tasks';
import { panelOf } from './recorded';

const panel = panelOf('background-shells-in-turn.open');
const LOOP = `for n in 1 2 3 4 5 6 7 8 9 10 11 12; do\n  echo "still waiting for the file"; sleep 5\ndone # ${'and on '.repeat(20)}`;

const scriptIn = (from: typeof panel, command: string) =>
  tasksIn(from)?.find((task) => isNamed(task, command)) ?? null;

it('finds a script in the list by its command, over however many lines that is', () => {
  expect(scriptIn(panel, 'sleep 45')?.key).toBe('2');
  expect(scriptIn(panel, LOOP)?.key).toBe('1');
});

it('finds none that only begins alike, and one the line cut short', () => {
  for (const command of ['sleep 4', 'sleep 450', '', 'Earlier in this session'])
    expect(scriptIn(panel, command)).toBeNull();
  const label = 'running: for n in 1 2 3 4 5 6 7 8 9 10 11 12; do echo';
  const cut = panel.items.map((item) => (item.kind === 'option' ? { ...item, label } : item));
  expect(scriptIn({ ...panel, items: cut }, LOOP)?.key).toBe('1');
});

it('reads what a script runs, over its lines, and wrote', () => {
  const shown = (...texts: string[]) =>
    shownScriptIn({ items: texts.map((text) => ({ kind: 'text', text })) });
  const head = ['shell', 'Status: running', 'Runtime: 2m 1s', 'Command: until ready; do', 'done'];
  expect(shown(...head, 'Output', 'one', 'two', 'Showing 2 lines')).toEqual({
    facts: ['running', '2m 1s'],
    command: 'until ready; do\ndone',
    output: 'one\ntwo',
    extent: 'Showing 2 lines',
  });
  expect(shown(...head, 'Output', 'No output yet')?.output).toBeNull();
  expect(shown(...head)).toBeNull();
});

it('lists what runs by its kind, without the rows that only unfold others', () => {
  const kinds = (name: string) =>
    panelOf(name).tasks?.map(({ type, name: of, about }) => [type, of, about]);
  expect(kinds('background-shell.tasks')).toEqual([
    ['Shell', 'sleep 45', null],
    ['Shell', 'sleep 45', null],
  ]);
  expect(kinds('background-mixed.list')).toEqual([
    ['Shell', 'sleep 45', null],
    ['Subagent', 'Look around', 'Opus 5.6'],
  ]);
  expect(kinds('signed-in.background-watch')).toEqual([]);
  expect(kinds('background-mixed.menu')).toBeUndefined();
});

it('knows the watch on an artifact from other tasks', () => {
  const url = 'https://claude.ai/artifact/U0000000000000000000000';
  expect(watchedArtifact(`live updates for artifact ${url} (auto-armed on publish)`)).toBe(url);
  expect(watchedArtifact('Wait for the artifact')).toBeNull();
});

it('lists no task that is over', () => {
  const option = (key: string, label: string) => ({ ...panel.items[1]!, key, label }) as PanelItem;
  const items: PanelItem[] = [
    { kind: 'text', text: '2 background tasks' },
    option('1', 'running: sleep 45, running'),
    { kind: 'text', text: 'Completed' },
    option('2', 'completed: Look around, completed · Opus 5.6'),
  ];
  expect(tasksIn({ title: 'Background', items })?.map(({ key }) => key)).toEqual(['1']);
});
