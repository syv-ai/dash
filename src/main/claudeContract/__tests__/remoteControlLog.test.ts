import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

const reportFindings = vi.hoisted(() => vi.fn());
vi.mock('../driftReporter', () => ({ reportFindings }));

import { readRemoteControlLog } from '../remoteControlLog';

let dir: string;
let file: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-rc-log-'));
  file = path.join(dir, 's.jsonl');
  reportFindings.mockClear();
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

const line = (subtype: string, content: string, at = 1000, type = 'system') =>
  JSON.stringify({
    type,
    subtype,
    content,
    timestamp: new Date(at).toISOString(),
    version: '2.1.357',
  }) + '\n';
const said = async (...lines: string[]) => {
  fs.writeFileSync(file, lines.join(''));
  return (await readRemoteControlLog(file, null)).event;
};
const command = line(
  'local_command',
  '<command-name>/remote-control</command-name>\n <command-args></command-args>',
);
const active = line('bridge_status', '/remote-control is active · Continue here');

describe('readRemoteControlLog', () => {
  it('tells a connection the person asked for from Claude Code’s own', async () => {
    expect(await said(command, active)).toEqual({ kind: 'connected', asked: true });
    expect(await said(command, active, active)).toEqual({ kind: 'connected', asked: false });
  });

  it('reads the person’s disconnect', async () => {
    const out = '<local-command-stdout>Remote Control disconnected.</local-command-stdout>';
    expect(await said(active, command, line('local_command', out))).toEqual({
      kind: 'disconnected',
    });
  });

  it('reads that the person ended it from another device', async () => {
    const text =
      'Remote Control disconnected — this session was ended or archived from another device or app (code 4090) — run /remote-control to reconnect';
    expect(await said(active, line('informational', text))).toEqual({ kind: 'disconnected' });
  });

  it('takes its word on earlier messages for no loss, and nothing new', async () => {
    const text =
      'Remote Control doesn’t show this conversation’s earlier messages on your other devices, because their session there is no longer available.';
    expect(await said(active, line('informational', text))).toEqual({
      kind: 'connected',
      asked: false,
    });
    expect(reportFindings).not.toHaveBeenCalled();
  });

  it('keeps what it had of a file it cannot read', async () => {
    await said(active);
    const log = await readRemoteControlLog(file, null);
    fs.rmSync(file);
    fs.mkdirSync(file);
    expect(await readRemoteControlLog(file, log)).toEqual(log);
  });

  it.each([
    [
      'Remote Control couldn’t verify the signed-in account',
      'Remote Control couldn’t verify the signed-in account.',
    ],
    [
      'Remote Control stopped — the app running this session is signed out of Claude. Sign in there, then turn Remote Control back on',
      'The app running this session is signed out of Claude.',
    ],
    [
      "Remote Control was turned off by your organization's policy.",
      "Remote Control was turned off by your organization's policy.",
    ],
    [
      "Remote Control disconnected — Couldn't reconnect to your Remote Control session. Retry, or start a fresh session without --resume. — run /remote-control to reconnect",
      "Couldn't reconnect to your Remote Control session.",
    ],
    [
      'Remote Control disconnected — signed-in account changed — run /remote-control to reconnect',
      'Signed-in account changed.',
    ],
  ])('reads why Claude Code lost it: %s', async (text, reason) => {
    expect(await said(active, line('informational', text))).toEqual({ kind: 'lost', reason });
  });

  it('takes no message that quotes its words, and reports words it doesn’t know as drift', async () => {
    const quote = line('informational', 'Remote Control disconnected — x', 1000, 'user');
    expect(await said(active, quote)).toEqual({ kind: 'connected', asked: false });
    expect(reportFindings).not.toHaveBeenCalled();
    await said(line('informational', 'Remote Control went for a walk.'));
    expect(reportFindings).toHaveBeenCalledOnce();
  });

  it('passes over what an earlier process wrote, and reads on where it stopped', async () => {
    fs.writeFileSync(file, line('informational', 'Remote Control disconnected — x', 1000));
    let log = await readRemoteControlLog(file, null, 2000);
    expect(log.event).toBeNull();
    // Half a line, as Claude Code writes it, waits for its end; a long one spans reads.
    const next = line('bridge_status', `/remote-control is active${' '.repeat(3_000_000)}`, 3000);
    fs.appendFileSync(file, next.slice(0, 2_000_000));
    log = await readRemoteControlLog(file, log, 2000);
    expect(log.event).toBeNull();
    fs.appendFileSync(file, next.slice(2_000_000));
    log = await readRemoteControlLog(file, log, 2000);
    expect(log.event).toEqual({ kind: 'connected', asked: false });
  });
});
