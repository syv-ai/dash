import { expect, it } from 'vitest';
import { issueUrl, screenReport } from '../screenReport';

const claude = { version: '2.2.0', checked: '2.1.358', isUntested: true };
const bodyOf = (url: string) => new URL(url).searchParams.get('body')!;

it('holds the lines of the panel, and the versions', () => {
  const text = screenReport(['Pick & choose', '1. Yes'], claude, '0.46.0');
  expect(text).toBe(
    'Claude Code 2.2.0 (checked: 2.1.358), Dash 0.46.0\n\n    Pick & choose\n    1. Yes',
  );
  expect(issueUrl(text)).toMatch(/^https:\/\/github\.com\/syv-ai\/dash\/issues\/new\?/);
  expect(bodyOf(issueUrl(text))).toBe(text);
});

it('loses its end where GitHub would refuse the address', () => {
  const text = 'é ✳ '.repeat(3000);
  const url = issueUrl(text);
  expect(url.length).toBeLessThanOrEqual(7000);
  expect(url.length).toBeGreaterThan(6900);
  const [kept, cut] = bodyOf(url).split('\n');
  expect(cut).toBe('(cut)');
  expect(text.startsWith(kept!)).toBe(true);
});
