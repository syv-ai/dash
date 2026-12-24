import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { removeDir } from '@shared/__tests__/helpers/removeDir';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { HookEvent } from '@shared/git';
import { runGit } from '../gitCommand';
import { streamGitCommit } from '../gitCommit';

/** Real git, started by a Dash whose person set another language every way there is. */
let repo: string;
const git = (...args: string[]) => execFileSync('git', args, { cwd: repo, stdio: 'ignore' });

beforeAll(() => {
  repo = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-git-env-'));
  git('init', '-q');
  git('config', 'user.name', 't');
  git('config', 'user.email', 't@t');
  // What the system makes of the environment git hands on, whatever languages this git has.
  git('config', 'alias.locale', '!locale; echo "LANGUAGE=$LANGUAGE"');
  fs.writeFileSync(path.join(repo, 'blåbær.txt'), 'x\n');
  git('add', '.');
  git('commit', '-q', '-m', 'Tilføj blåbær');
});
beforeEach(() => {
  vi.stubEnv('LC_ALL', 'da_DK.UTF-8');
  vi.stubEnv('LANGUAGE', 'da');
});
afterEach(() => vi.unstubAllEnvs());
afterAll(() => removeDir(repo));

describe("Dash's own git", () => {
  it("speaks English and keeps the rest of the person's locale", async () => {
    // Outranked by LC_ALL, so it must not come back as LC_ALL goes.
    vi.stubEnv('LC_COLLATE', 'C');
    const inTerminal = execFileSync('git', ['locale'], { cwd: repo, encoding: 'utf8' });
    const inDash = await runGit(repo, ['locale'], 5000);
    const categories = (out: string) =>
      out
        .replace(/"/g, '')
        .split('\n')
        .filter((line) => /^LC_(?!ALL|MESSAGES)/.test(line));
    expect(categories(inDash)).toContain('LC_COLLATE=da_DK.UTF-8');
    expect(categories(inDash)).toEqual(categories(inTerminal));
    expect(inDash).toMatch(/^LC_MESSAGES="?C"?$/m);
    expect(inDash).toMatch(/^LANGUAGE=$/m);
  });

  it('speaks English on a commit too', async () => {
    const hook = path.join(repo, '.git', 'hooks', 'pre-commit');
    fs.mkdirSync(path.dirname(hook), { recursive: true });
    fs.writeFileSync(hook, '#!/bin/sh\nlocale\nexit 1\n', { mode: 0o755 });
    const lines: string[] = [];
    const onEvent = (e: HookEvent) => void (e.type === 'rawOutput' && lines.push(e.text));
    await new Promise(
      (resolve) => void streamGitCommit(repo, 'm', { allowEmpty: true }, onEvent, resolve),
    );
    expect(lines.map((line) => line.replace(/"/g, ''))).toContain('LC_MESSAGES=C');
  });

  it('reads a non-ASCII file name and commit subject back as written', async () => {
    expect(await runGit(repo, ['ls-files', '-z'], 5000)).toBe('blåbær.txt\0');
    expect(await runGit(repo, ['log', '-1', '--format=%s'], 5000)).toBe('Tilføj blåbær\n');
  });
});
