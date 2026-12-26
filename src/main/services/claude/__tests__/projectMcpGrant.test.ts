import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { DEFAULT_HOME } from '../claudePaths';
import { preGrantsProjectMcp } from '../projectMcpGrant';

let root: string;
const ORIGINAL_CONFIG_DIR = process.env.CLAUDE_CONFIG_DIR;
const cwd = () => path.join(root, 'wt');
const write = (file: string, settings: unknown) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(settings));
};

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-mcp-grant-'));
  process.env.CLAUDE_CONFIG_DIR = path.join(root, 'config');
  fs.mkdirSync(cwd(), { recursive: true });
});
afterEach(() => {
  if (ORIGINAL_CONFIG_DIR === undefined) delete process.env.CLAUDE_CONFIG_DIR;
  else process.env.CLAUDE_CONFIG_DIR = ORIGINAL_CONFIG_DIR;
  fs.rmSync(root, { recursive: true, force: true });
});

describe('preGrantsProjectMcp', () => {
  it("approves the project's servers when no settings file says which are", () => {
    write(path.join(cwd(), '.claude', 'settings.json'), { permissions: {} });
    fs.writeFileSync(path.join(cwd(), '.claude', 'settings.local.json'), '{ not json');
    expect(preGrantsProjectMcp(DEFAULT_HOME, cwd())).toBe(true);
  });

  it.each([
    ['the person', () => path.join(root, 'config', 'settings.json')],
    ['the project', () => path.join(cwd(), '.claude', 'settings.json')],
    ['the folder', () => path.join(cwd(), '.claude', 'settings.local.json')],
  ])('leaves the answer to %s once their settings give one, a refusal too', (_who, file) => {
    write(file(), { enableAllProjectMcpServers: false });
    expect(preGrantsProjectMcp(DEFAULT_HOME, cwd())).toBe(false);
    write(file(), { enabledMcpjsonServers: ['github'] });
    expect(preGrantsProjectMcp(DEFAULT_HOME, cwd())).toBe(false);
  });
});
