// @vitest-environment happy-dom
import { act, render, screen } from '@testing-library/react';
import { beforeEach, expect, it } from 'vitest';
import type { PrDetails, RelevantPr } from '@shared/pr';
import { makeElectronApiMock } from '@renderer/platform/__tests__/helpers/electronApiMock';
import { ListedPr } from '../ListedPr';
import { prDetails } from '../prStore';

const PR: RelevantPr = {
  number: 7,
  title: 'Seven',
  url: 'https://github.com/o/r/pull/7',
  state: 'open',
  author: 'alice',
  headRefName: 'feat/x',
  baseRefName: 'main',
  provider: 'github',
  fromFork: false,
  draft: false,
  updatedAt: null,
  additions: null,
  deletions: null,
  threads: null,
  ci: null,
  viewer: null,
  issues: null,
  verdict: null,
  headUrl: null,
  commits: null,
  headSha: null,
};

const card = (described: boolean) => (
  <ListedPr
    pr={PR}
    projectId="p1"
    remote={null}
    row={{} as never}
    described={described}
    onReview={() => {}}
  />
);
const title = () => screen.getByRole('button', { name: /Seven/ });
/** What folds the description, by the state its height follows. */
const fold = () => screen.getByText('What it does.').closest('[data-state]');

beforeEach(() => {
  window.electronAPI = makeElectronApiMock() as unknown as typeof window.electronAPI;
  prDetails.set({ projectId: 'p1', number: 7 }, {
    ...PR,
    body: 'What it does.',
    reviewers: [],
  } as unknown as PrDetails);
});

it('folds its description out and, still holding it, back in', () => {
  const { rerender } = render(card(false));
  expect(title().getAttribute('aria-expanded')).toBe('false');
  expect(screen.queryByText('What it does.')).toBeNull();

  act(() => rerender(card(true)));
  expect(title().getAttribute('aria-expanded')).toBe('true');
  expect(fold()?.getAttribute('data-state')).toBe('open');

  act(() => rerender(card(false)));
  expect(title().getAttribute('aria-expanded')).toBe('false');
  expect(fold()?.getAttribute('data-state')).toBe('closed');
});
