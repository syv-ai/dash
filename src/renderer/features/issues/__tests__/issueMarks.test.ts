import { Circle, CircleCheck, CircleDot, CircleSlash } from 'lucide-react';
import { describe, expect, it } from 'vitest';
import type { IssuePhase } from '@shared/issues';
import { stateLook } from '../issueMarks';
import { ISSUE_WORDS } from '../issueRows';

const github = (phase: IssuePhase) =>
  stateLook(
    {
      provider: 'github',
      state: phase === 'active' ? 'Open' : 'Closed',
      phase,
      stateColor: null,
    },
    ISSUE_WORDS.issues,
  );
const ado = (state: string, phase: IssuePhase, stateColor: string | null = '#007acc') =>
  stateLook({ provider: 'ado', kind: 'Bug', state, phase, stateColor }, ISSUE_WORDS.workItems);

describe('stateLook', () => {
  it("shows a GitHub issue's state in GitHub's own terms: open, completed, or closed without", () => {
    expect(github('active')).toMatchObject({ icon: CircleDot, label: 'Open issue' });
    expect(github('completed')).toMatchObject({ icon: CircleCheck, label: 'Closed issue' });
    expect(github('dropped')).toMatchObject({
      icon: CircleSlash,
      label: 'Closed issue, not completed',
    });
    const tones = (['active', 'completed', 'dropped'] as const).map((p) => github(p)!.tone);
    expect(new Set(tones).size).toBe(3);
  });

  it("paints a work item's state in its process's colour, its shape saying where it stands", () => {
    expect(ado('New', 'proposed')).toMatchObject({ icon: Circle, color: '#007acc' });
    expect(ado('Active', 'active')).toMatchObject({ icon: CircleDot, label: 'Active Bug' });
    expect(ado('Closed', 'completed')).toMatchObject({ icon: CircleCheck, color: '#007acc' });
  });

  it('keeps a removed work item neutral: its default colour is white, which a light card hides', () => {
    expect(ado('Removed', 'dropped', '#ffffff')).toMatchObject({ icon: CircleSlash, color: null });
  });

  it('has none while only the link is known', () => {
    expect(
      stateLook(
        { provider: 'github', state: null, phase: null, stateColor: null },
        ISSUE_WORDS.issues,
      ),
    ).toBeNull();
  });
});
