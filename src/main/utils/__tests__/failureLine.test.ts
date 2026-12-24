import { describe, expect, it } from 'vitest';
import { failureLine } from '../failureLine';

describe('failureLine', () => {
  it.each([
    [
      '/me/.zprofile:3: no such file or directory: /x\nError response from daemon: not running',
      'Error response from daemon: not running',
    ],
    [
      'npm warn optional dependency failed to load\nnpm error Missing script: "stop"',
      'npm error Missing script: "stop"',
    ],
    ['Compiled with 0 errors\ncannot reach the server', 'cannot reach the server'],
    ['no errors found\nport 3000 is in use', 'port 3000 is in use'],
    [
      "/x/a.js:3\n    throw new Error('boom')\n    ^\n\nTypeError: boom\n    at f (/x/a.js:3:9)",
      'TypeError: boom',
    ],
    ['Stopping web\nfatal: no such container', 'fatal: no such container'],
    ['Stopping web\ncannot stop it', 'cannot stop it'],
    ['Warning: old config', 'Warning: old config'],
    [' \n', ''],
  ])('says why: %j', (output, line) => {
    expect(failureLine(output)).toBe(line);
  });
});
