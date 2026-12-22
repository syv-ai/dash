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
});

describe('maskCommandSecrets', () => {
  it.each([
    ['npx x --api-key sk-123 --port 3', 'npx x --api-key *** --port 3'],
    ['npx x --apiKey=sk-123', 'npx x --apiKey=***'],
    ['gh --GITHUB_TOKEN ghp_1 run', 'gh --GITHUB_TOKEN *** run'],
    ['a --client-secret=-x= --db.password  p@ss/w', 'a --client-secret=*** --db.password  ***'],
    [`sh -c 'a --token "two words" b'`, `sh -c 'a --token *** b'`],
    ['psql postgres://me:pw@db:5432/app', 'psql postgres://***@db:5432/app'],
  ])('%s', (command, masked) => {
    expect(maskCommandSecrets(command)).toBe(masked);
  });

  it.each(['cp --token --verbose', 'node app.js --keyboard da --port 3', 'vite --host 0.0.0.0'])(
    'leaves %s alone',
    (command) => {
      expect(maskCommandSecrets(command)).toBe(command);
    },
  );
});
