import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { envFileHook } from '../envFileHook';

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dash env-'));
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

const run = (line: string, env: Record<string, string>) =>
  execFileSync('sh', ['-c', envFileHook(line).command], {
    cwd: dir,
    env: { PATH: process.env.PATH, ...env },
  });

describe('envFileHook', () => {
  it('adds each line once to the file, however often the hooks run', () => {
    const file = path.join(dir, 'env file.sh');
    const lines = [`export A='it'\\''s $HOME'`, 'export B=2'];
    for (let i = 0; i < 2; i++) for (const line of lines) run(line, { CLAUDE_ENV_FILE: file });
    expect(fs.readFileSync(file, 'utf8')).toBe(`${lines.join('\n')}\n`);
  });

  it('succeeds and writes nothing without CLAUDE_ENV_FILE', () => {
    expect(() => run('export A=1', {})).not.toThrow();
    expect(fs.readdirSync(dir)).toEqual([]);
  });
});
