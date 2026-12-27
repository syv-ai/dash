import * as fs from 'fs';
import * as path from 'path';
import { expect, it } from 'vitest';
import type { Panel } from '@shared/conversation/panel';
import { scriptIn, shownScriptIn } from '../readers/scripts';

const frame = fs.readFileSync(
  path.join(__dirname, 'screens/background-shells-in-turn.open.frame.txt'),
  'utf8',
);
const { panel } = JSON.parse(frame) as { panel: Panel };
const LOOP = `until [ -f /nowhere/ready ]; do\n  echo "still waiting for the file"; sleep 5\ndone # ${'and on '.repeat(20)}`;

it('finds a script in the list by its command, over however many lines that is', () => {
  expect(scriptIn(panel, 'sleep 45')?.key).toBe('2');
  expect(scriptIn(panel, LOOP)?.key).toBe('1');
});

it('finds none that only begins alike, and one the line cut short', () => {
  for (const command of ['sleep 4', 'sleep 450', '', 'Earlier in this session'])
    expect(scriptIn(panel, command)).toBeNull();
  const label = 'running: until [ -f /nowhere/ready ]; do echo';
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
