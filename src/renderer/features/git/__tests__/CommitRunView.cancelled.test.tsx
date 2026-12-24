// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { CommitRunView } from '../CommitRunView';

afterEach(cleanup);

it.each([
  [true, 'the commit was created'],
  [false, 'no commit created'],
  [null, 'couldn’t tell if a commit was created'],
])('a cancelled run says whether the commit was made (%s)', (committed, said) => {
  render(
    <CommitRunView
      state={{ status: 'cancelled', hooks: [], raw: '', committed }}
      autoFixCount={0}
      onCancel={() => {}}
      onBackToFiles={() => {}}
      onStageFixesAndRetry={() => {}}
    />,
  );
  expect(screen.getByText(said)).toBeTruthy();
});
