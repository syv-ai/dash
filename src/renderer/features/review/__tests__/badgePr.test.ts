import { describe, expect, it } from 'vitest';
import type { PullRequestInfo } from '@shared/pr';
import { badgePr } from '../badgePr';

const pr = (number: number, over: Partial<PullRequestInfo> = {}): PullRequestInfo => ({
  number,
  title: `PR ${number}`,
  url: `u${number}`,
  state: 'open',
  provider: 'github',
  current: true,
  ...over,
});
/** A linked PR as main answers it: no `current`, which only the branch's carry. */
const linked = (number: number, state: PullRequestInfo['state'] = 'open') =>
  pr(number, { state, current: undefined });

describe('badgePr', () => {
  it("shows the branch's current PR over any linked one", () => {
    const shown = badgePr([pr(7)], [pr(7), pr(3, { current: false })], [linked(12)]);
    expect(shown).toMatchObject({ pr: { number: 7 }, isCurrent: true, isLinked: false });
    expect(shown?.fromBranch.map((p) => p.number)).toEqual([7, 3]);
    expect(shown?.linked.map((p) => p.number)).toEqual([12]);
  });

  it('with none, shows the newest open linked PR as current, over a past one of the branch', () => {
    const shown = badgePr(
      [],
      [pr(3, { state: 'merged', current: false })],
      [linked(14, 'merged'), linked(12), linked(9)],
    );
    expect(shown).toMatchObject({ pr: { number: 12 }, isCurrent: true, isLinked: true });
  });

  it("else the branch's newest past PR, then a linked one, muted", () => {
    const past = pr(3, { state: 'merged', current: false });
    expect(badgePr([], [past], [linked(14, 'merged')])).toMatchObject({
      pr: { number: 3 },
      isCurrent: false,
      isLinked: false,
    });
    expect(badgePr([], [], [linked(14, 'closed')])).toMatchObject({
      pr: { number: 14 },
      isCurrent: false,
      isLinked: true,
    });
  });

  it('is null with no PR at all, and lists the current ones without a full list', () => {
    expect(badgePr([], [], [])).toBeNull();
    expect(badgePr([pr(7)])?.fromBranch.map((p) => p.number)).toEqual([7]);
  });
});
