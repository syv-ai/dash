// A session's screen as Dash's hidden attach sees it: `claude attach` in a PTY,
// drawn into a headless terminal.

import { createRequire } from 'node:module';
import { sleep } from '../instance/process.mjs';

const require = createRequire(import.meta.url);
const pty = require('node-pty');
const { Terminal } = require('@xterm/headless');

const COLS = 300;
const ROWS = 400;
const QUIET_MS = 700;
const LIMIT_MS = 25_000;

/** Attach to the fixture's session. */
export function attach({ claude, fixture }) {
  const terminal = new Terminal({ cols: COLS, rows: ROWS, scrollback: 0, allowProposedApi: true });
  const client = pty.spawn(claude, ['attach', fixture.id], {
    cols: COLS,
    rows: ROWS,
    cwd: fixture.project,
    env: fixture.env,
  });
  let changedAt = Date.now();
  client.onData((data) => {
    changedAt = Date.now();
    terminal.write(data);
  });
  terminal.onData((data) => client.write(data));

  const read = () => {
    const buffer = terminal.buffer.active;
    const lines = [];
    for (let i = 0; i < buffer.length; i++) lines.push(buffer.getLine(i).translateToString(true));
    while (lines.length && !lines.at(-1).trim()) lines.pop();
    return { lines, cursor: { x: buffer.cursorX, y: buffer.cursorY } };
  };

  const settle = async (quiet = QUIET_MS) => {
    const deadline = Date.now() + LIMIT_MS;
    await sleep(150);
    while (Date.now() - changedAt < quiet && Date.now() < deadline) await sleep(50);
    await new Promise((resolve) => terminal.write('', resolve));
  };

  return {
    read,
    settle,
    write: async (keys) => {
      client.write(keys);
      await settle();
    },
    /** Wait for `times` lines on screen to match. */
    until: async (pattern, times = 1) => {
      const deadline = Date.now() + LIMIT_MS;
      while (read().lines.filter((line) => pattern.test(line)).length < times) {
        if (Date.now() > deadline) {
          throw new Error(
            `Never saw ${pattern}${times > 1 ? ` ${times} times` : ''}:\n${read().lines.slice(-30).join('\n')}`,
          );
        }
        await sleep(100);
      }
    },
    close: () => client.kill(),
  };
}
