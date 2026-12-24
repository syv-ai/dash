import { GitPullRequestArrow } from 'lucide-react';
import type { IssueLabel } from '@shared/issues';
import type { PullRequestInfo } from '@shared/pr';
import { Badge } from '@renderer/ui/primitives';
import { Banner, LineStats } from '@renderer/ui/blocks';
import { StatusDot, type AgentState } from '@renderer/ui/components';
import { prTone } from '@renderer/features/review';
import { TokenBadge } from '@renderer/features/usage/views';
import {
  ConnectForgeButton,
  ConnectForgeNote,
  PrBadge,
  PrRow,
} from '@renderer/features/review/views';
import { LabelBadge } from '@renderer/features/issues/views';
import { MainRepoBadge } from '@renderer/features/tasks/views';
import { STATE_LABELS } from '@renderer/features/tasks';
import { Section, Line } from '../GalleryParts';

const STATES: AgentState[] = ['needs', 'fail', 'work', 'done', 'idle'];

const PR_PASSING: PullRequestInfo = {
  number: 412,
  title: 'Primitives',
  url: '#',
  state: 'open',
  provider: 'github',
  ci: 'passing',
  current: true,
};

const PR_FAILING: PullRequestInfo = { ...PR_PASSING, number: 398, title: 'Shell', ci: 'failing' };

const PR_UNREAD: PullRequestInfo = {
  ...PR_PASSING,
  number: 405,
  title: 'Checks',
  provider: 'ado',
  ci: 'unknown',
};

const PR_MERGED: PullRequestInfo = {
  ...PR_PASSING,
  number: 377,
  title: 'Theme',
  state: 'merged',
  current: false,
};

const PRS = [PR_PASSING, PR_FAILING, PR_MERGED];

/** More PRs than a window shows at once: the badge's list scrolls. */
const MANY_PRS = Array.from(
  { length: 40 },
  (_, i): PullRequestInfo => ({ ...PR_PASSING, number: 540 - i, current: i === 0 }),
);

/** A PR linked to the task, not from its branch. */
const PR_LINKED: PullRequestInfo = {
  number: 451,
  title: 'Docs',
  url: '#',
  state: 'open',
  provider: 'github',
  ci: 'passing',
};

const LABELS: IssueLabel[] = [
  { name: 'white', color: '#ffffff' },
  { name: 'bug', color: '#d73a4a' },
  { name: 'near black', color: '#0b0b0f' },
  { name: 'a tag', color: null },
];

export function Badges() {
  return (
    <Section title="Badge · StatusDot">
      <Line>
        <Badge>neutral</Badge>
        <Badge tone="needs">needs you</Badge>
        <Badge tone="fail">failed</Badge>
        <Badge tone="work">working</Badge>
        <Badge tone="idle">idle</Badge>
        <Badge tone="bare">bare</Badge>
        <Badge tone="link">Author</Badge>
        <Badge tone="merged">Reviewer</Badge>
      </Line>
      <Line>
        <Badge size="sm">sm</Badge>
        <Badge size="sm">3</Badge>
        <Badge size="sm">128</Badge>
        <TokenBadge totalTokens={184_000} totalCostUsd={1.42} />
        <TokenBadge totalTokens={9_200} totalCostUsd={0.08} size="sm" />
        <MainRepoBadge
          task={{
            id: 'gallery',
            branch: 'main',
            projectId: 'gallery',
            path: '/gallery',
            useWorktree: false,
          }}
        />
        <LineStats add={128} del={14} />
        <span className="text-xs">
          <LineStats add={3} del={0} />
        </span>
      </Line>
      {/* A forge's labels: the palest and darkest colours, one between, and
          an Azure DevOps tag, which has none. */}
      <Line>
        {LABELS.map((label) => (
          <LabelBadge key={label.name} label={label} />
        ))}
      </Line>
      <Line>
        <Banner
          icon={<GitPullRequestArrow size={14} strokeWidth={1.8} />}
          dismissLabel="Exit review"
          onDismiss={() => {}}
          tone={prTone('open')}
          className="w-80"
        >
          Reviewing PR #412
        </Banner>
      </Line>
      <Line>
        <PrBadge prs={[PR_PASSING]} allPrs={PRS} />
        <PrBadge prs={[PR_FAILING]} allPrs={PRS} size="sm" taskId="gallery" />
        <PrBadge prs={[]} allPrs={[PR_MERGED]} />
        <PrBadge prs={MANY_PRS.slice(0, 1)} allPrs={MANY_PRS} />
        <PrBadge prs={[PR_PASSING]} variant="icon" />
        <PrBadge prs={[PR_UNREAD]} />
        <PrBadge prs={[PR_UNREAD]} variant="icon" />
        {/* The branch's PR merged, one linked to the task still open. */}
        <PrBadge prs={[]} allPrs={[PR_MERGED]} linkedPrs={[PR_LINKED]} taskId="gallery" />
      </Line>
      {/* Where the PR label and the details' PRs show, for each fix the
          person can make (`BranchPrLabel`): an Azure DevOps project with a
          refused PAT, or reached through an Azure CLI or, on
          GitHub, a GitHub CLI that isn't signed in or isn't installed. */}
      {(['reconnect', 'az-signed-out', 'az-missing', 'gh-signed-out', 'gh-missing'] as const).map(
        (unreachable) => (
          <Line key={unreachable}>
            <span data-gallery-connect-forge={unreachable} className="inline-flex">
              <ConnectForgeButton projectId="gallery" unreachable={unreachable} />
            </span>
            <div className="w-80" data-gallery-connect-note={unreachable}>
              <ConnectForgeNote projectId="gallery" unreachable={unreachable} />
            </div>
          </Line>
        ),
      )}
      {/* The task details' PR rows. */}
      <div className="grid w-80" data-gallery-pr-rows>
        {PRS.map((pr) => (
          <PrRow key={pr.number} pr={pr} taskId="gallery" />
        ))}
      </div>
      {/* The task details' rows of PRs linked to the task. */}
      <div className="grid w-80" data-gallery-linked-pr-rows>
        <PrRow pr={PR_LINKED} taskId="gallery" onUnlink={() => {}} />
      </div>
      <Line>
        {STATES.map((s) => (
          <span key={s} className="inline-flex items-center gap-1.5 text-sm text-ink-2">
            <StatusDot state={s} />
            {STATE_LABELS[s]}
          </span>
        ))}
      </Line>
    </Section>
  );
}
