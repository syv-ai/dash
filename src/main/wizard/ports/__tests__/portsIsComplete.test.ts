import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { isPortsSetupComplete } from '../index';

let dir: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-ports-complete-'));
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('isPortsSetupComplete', () => {
  it('not complete when the worktree has no .dash/ports.json', () => {
    expect(isPortsSetupComplete(dir)).toBe(false);
  });

  it('complete when .dash/ports.json already exists', () => {
    fs.mkdirSync(path.join(dir, '.dash'));
    fs.writeFileSync(path.join(dir, '.dash', 'ports.json'), '{"services":[]}');
    expect(isPortsSetupComplete(dir)).toBe(true);
  });

  it('not complete with an empty .dash dir alone', () => {
    fs.mkdirSync(path.join(dir, '.dash'));
    expect(isPortsSetupComplete(dir)).toBe(false);
  });
});
