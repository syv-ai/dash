import { describe, expect, it } from 'vitest';
import { maskCommandSecrets, maskCredentials } from '../maskCredentials';

describe('maskCredentials', () => {
  it("masks a URL's user info up to the last @ before its host, and scp-style users", () => {
    expect(maskCredentials("for 'https://me:s3cr3t!x@dev.azure.com/o/p'")).toBe(
      "for 'https://***@dev.azure.com/o/p'",
    );
    expect(maskCredentials('https://me:p@ss@host/r')).toBe('https://***@host/r');
    expect(maskCredentials("from 'deploy@git.example.com:o/r.git'")).toBe(
      "from '***@git.example.com:o/r.git'",
    );
  });

  it('masks token-like query parameters in any URL', () => {
    expect(
      maskCredentials(
        "at 'https://h/o/r.git?private_token=abc&ref=main' and https://h/x?access_token=def#top, https://b/blob?sv=1&sig=ghi",
      ),
    ).toBe(
      "at 'https://h/o/r.git?private_token=***&ref=main' and https://h/x?access_token=***#top, https://b/blob?sv=1&sig=***",
    );
  });

  it('masks a personal access token’s parameter, and no path', () => {
    expect(maskCredentials('https://h/x?pat=abc&path=src&compat=1')).toBe(
      'https://h/x?pat=***&path=src&compat=1',
    );
  });
});

// Command lines as `ps` prints them: the arguments' own quotes are gone, and only
// those inside a shell's script are left.
describe('maskCommandSecrets', () => {
  it.each([
    ['npx x --api-key sk-123 --port 3', 'npx x --api-key *** --port 3'],
    ['npx x --apiKey=sk-123', 'npx x --apiKey=***'],
    ['ngrok --authtoken 2abc http 80', 'ngrok --authtoken *** http 80'],
    ['x --GITHUB_TOKEN ghp_1 run', 'x --GITHUB_TOKEN *** run'],
    ['a --client-secret=-x= --db.password  p@ss/w', 'a --client-secret=*** --db.password  ***'],
    ['a --passwd x --auth me:pw', 'a --passwd *** --auth ***'],
    ['a --credentials x --azure-pat y', 'a --credentials *** --azure-pat ***'],
    ['mcp --auth-token Bearer eyJ.a.b --port 3', 'mcp --auth-token *** --port 3'],
    [
      'curl -H Authorization: Bearer eyJ.a.b https://h/x',
      'curl -H Authorization: Bearer *** https://h/x',
    ],
    [
      'curl -H Authorization: Basic bWU6cHc= https://h/x',
      'curl -H Authorization: Basic *** https://h/x',
    ],
    ['sh -c a --token "two words" b', 'sh -c a --token *** b'],
    ['psql postgres://me:pw@db:5432/app', 'psql postgres://***@db:5432/app'],
    [
      'my title    HOME=/Users/me GITHUB_TOKEN=ghp_1 PATH=/bin:/usr/bin DASH_TOKEN=abc TERM=xterm',
      'my title    HOME=/Users/me GITHUB_TOKEN=*** PATH=/bin:/usr/bin DASH_TOKEN=*** TERM=xterm',
    ],
    [
      'AWS_ACCESS_KEY_ID=AKIA1 SECRET_KEY_BASE=f00 run',
      'AWS_ACCESS_KEY_ID=*** SECRET_KEY_BASE=*** run',
    ],
    [
      'docker run -e API_KEY=k --env=DB_PASSWORD=p img',
      'docker run -e API_KEY=*** --env=DB_PASSWORD=*** img',
    ],
    ['java -Dapi.token=x -jar a.jar', 'java -Dapi.token=*** -jar a.jar'],
    [`sh -c TOKEN="two words" AUTH=Bearer eyJ.a run`, 'sh -c TOKEN=*** AUTH=*** run'],
    ['curl https://h/x?private_token=abc&ref=main', 'curl https://h/x?private_token=***&ref=main'],
    // Named for a secret, whatever they mean to their program: masked to be safe.
    ['node --use-token server.js', 'node --use-token ***'],
    ['ls --sort-key name', 'ls --sort-key ***'],
  ])('%s', (command, masked) => {
    expect(maskCommandSecrets(command)).toBe(masked);
  });

  it.each([
    'cp --token --verbose',
    'NODE_ENV=production PATH=/bin:/opt/key TOKEN= node app.js',
    'x --token-file=/run/token',
    'vite --no-token build',
    'x --token-file /run/token --key-id 7',
    'git log --author me --path src --compat 1',
    'node app.js --keyboard da --port 3',
    'docker run postgres@sha256:0a1b',
    'pnpm add react@npm:preact',
  ])('leaves %s alone', (command) => {
    expect(maskCommandSecrets(command)).toBe(command);
  });
});
