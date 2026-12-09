import * as React from 'react';
import {
  Archive,
  Bot,
  Copy,
  FileText,
  Flame,
  Folder,
  GitMerge,
  GitPullRequestArrow,
  Inbox,
  MoreHorizontal,
  Moon,
  Pencil,
  Plus,
  Search,
  Settings,
  Shield,
  Sun,
  Trash2,
  Zap,
} from 'lucide-react';
import type { PullRequestInfo, RelevantPr } from '@shared/pr';
import type { Task } from '@shared/types';
import {
  Avatar,
  Badge,
  Button,
  Card,
  Collapsible,
  CollapsibleContent,
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  ContextMenu,
  ContextMenuContent,
  ContextMenuItems,
  ContextMenuTrigger,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
  EmptyState,
  Form,
  HoverCard,
  Input,
  Kbd,
  Meter,
  Modal,
  Skeleton,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Select,
  Slider,
  Switch,
  Tabs,
  Textarea,
  Tooltip,
  useModalClose,
  FailMark,
} from '@renderer/ui/primitives';
import {
  ConfirmModal,
  Banner,
  DetailItem,
  DetailList,
  DetailSection,
  LineStats,
  OptionPicker,
  Dialog,
  DialogBody,
  DialogFooter,
  DialogHeader,
  Field,
  SwitchField,
  PillTab,
  PillTabIndicator,
  Tree,
  TreeRow,
  ViewPanel,
  ViewTabs,
  folderSheet,
  ownNode,
} from '@renderer/ui/blocks';
import {
  Combobox,
  DisclosureButton,
  Expandable,
  Overlay,
  IconButton,
  LIST_ROW_PX,
  ListRow,
  MovableSlot,
  ProgressRing,
  ScrollRail,
  type RailSpanTone,
  type RailTick,
  Segmented,
  StatusDot,
  type AgentState,
  useMovable,
} from '@renderer/ui/components';
import { useDomEvent, useRovingList } from '@renderer/ui/hooks';
import { prTone } from '@renderer/features/review';
import { cn, errorText } from '@renderer/lib';
import { ToastHost } from '../hosts/ToastHost';
import { ConfirmHost } from '../hosts/ConfirmHost';
import { TokenBadge } from '@renderer/features/usage/views';
import { CommentInputBar } from '@renderer/features/comments/views';
import {
  ConnectForgeButton,
  ConnectForgeNote,
  PrBadge,
  PrCard,
  PrRow,
} from '@renderer/features/review/views';
import { DeleteTaskModal, MainRepoBadge } from '@renderer/features/tasks/views';
import { STATE_LABELS } from '@renderer/features/tasks';
import { usageColor } from '@renderer/features/usage';
import { confirm, confirmWith, toast } from '@renderer/platform';

type Theme = 'dark' | 'light';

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
const PR_MERGED: PullRequestInfo = {
  ...PR_PASSING,
  number: 377,
  title: 'Theme',
  state: 'merged',
  current: false,
};
const PRS = [PR_PASSING, PR_FAILING, PR_MERGED];

const noop = () => {};

/** A worktree task to delete: its branch is not Dash's, so no remote is asked for. */
const DELETE_TASK: Task = {
  id: 'gallery-delete',
  projectId: 'gallery',
  name: 'Theme the scrollbars',
  branch: 'theme-scrollbars',
  path: '/repos/dash/.claude/worktrees/theme-scrollbars',
  useWorktree: true,
  permissionMode: 'default',
  model: 'default',
  branchCreatedByDash: false,
  linkedItems: null,
  contextPrompt: null,
  previousPath: null,
  jobId: null,
  sessionId: null,
  sessionStoppedAt: null,
  archivedAt: null,
  dashAccess: false,
  extraArgs: null,
  addDirs: [],
  effort: null,
  agent: null,
  env: {},
  denyInsteadOfPrompting: false,
  parentTaskId: null,
  favorite: false,
  protected: false,
  sortOrder: 0,
  tokensBackfilledAt: null,
  createdAt: '2026-11-29T00:00:00Z',
  updatedAt: '2026-11-29T00:00:00Z',
};

/** How long the gallery's delete runs: long enough to press keys while it does. */
const DELETE_MS = 1500;

declare global {
  interface WindowEventMap {
    /** The smoke run's: the delete fixture shows its other task. */
    'gallery:switch-delete-task': Event;
  }
}

/** Another worktree task, for the delete dialog to switch to. */
const DELETE_OTHER_TASK: Task = {
  ...DELETE_TASK,
  id: 'gallery-delete-other',
  name: 'Shell starts slowly',
  branch: 'shell-start',
  path: '/repos/dash/.claude/worktrees/shell-start',
};

/** The theme the URL asks for (`&theme=light`); dark otherwise. */
export function galleryTheme(): Theme {
  return new URLSearchParams(window.location.search).get('theme') === 'light' ? 'light' : 'dark';
}

/** Put the page in `theme`, over what the settings' theme sync set. */
export function showTheme(theme: Theme): void {
  document.documentElement.classList.toggle('dark', theme === 'dark');
}

/**
 * Dev-only page (`?gallery`, optional `&theme=light`) showing every primitive
 * in `ui/` and its states, for review in both themes. Menus,
 * popovers and the tooltip are pinned open; flip "Pin open" off to use them
 * normally. The dialogs open from their section (a modal dialog takes the
 * page, so it cannot be pinned beside the rest). It opens in `initialTheme`, shown before it mounts.
 */
export function Gallery({ initialTheme }: { initialTheme: Theme }) {
  const [theme, setTheme] = React.useState(initialTheme);
  const [pinned, setPinned] = React.useState(true);
  const pick = (next: Theme) => {
    showTheme(next);
    setTheme(next);
  };

  return (
    <div className="scrollbar-thin-hover h-screen overflow-y-auto bg-ground text-ink">
      <div className="mx-auto flex max-w-7xl flex-col gap-4 p-6">
        <header className="flex items-center gap-4">
          <h1 className="type-title flex-1">Primitives</h1>
          <span className="text-sm text-ink-2">Pin open</span>
          <Switch checked={pinned} onCheckedChange={setPinned} aria-label="Pin overlays open" />
          <Segmented<Theme>
            value={theme}
            onChange={pick}
            fullWidth={false}
            size="sm"
            aria-label="Theme"
            options={[
              { value: 'dark', label: 'Dark', icon: <Moon size={14} strokeWidth={1.8} /> },
              { value: 'light', label: 'Light', icon: <Sun size={14} strokeWidth={1.8} /> },
            ]}
          />
        </header>

        <div className="grid grid-cols-3 gap-4">
          <Buttons pinned={pinned} />
          <Fields />
          <OptionPickers />
          <Badges />
          <Meters />
          <Avatars />
          <HoverCards />
          <Rings />
          <Skeletons />
          <Rails />
          <Rows />
          <Disclosures />
          <PillTabs />
          <MovedStrip />
          <Switches />
          <Menus pinned={pinned} />
          <TypeRoles />
          <Toasts />
          <Banners />
          <Dialogs />
          <Comboboxes />
          <Mentions />
          <StretchedControls />
        </div>
      </div>
      <ToastHost />
      <ConfirmHost />
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-3 rounded-xl bg-well p-4">
      <h2 className="type-heading">{title}</h2>
      {children}
    </section>
  );
}

/** The type roles, each named in its own style. */
function TypeRoles() {
  return (
    <Section title="Type roles">
      <div className="grid gap-2">
        <p className="type-title">type-title · Delete task</p>
        <p className="type-heading">type-heading · Session</p>
        <p className="type-subheading">type-subheading · Staged</p>
        <p className="type-label">type-label · Last active</p>
        <p className="type-body">type-body · Fix the flaky test in the runner.</p>
        <p className="type-caption">type-caption · 4 minutes ago</p>
      </div>
    </Section>
  );
}

/** Banner's tones and actions; Overlay's two tones over a stand-in pane. */
function Banners() {
  return (
    <Section title="Banner · Overlay">
      <Banner
        tone="warn"
        actions={[
          { label: 'Overwrite', onAction: () => {}, variant: 'destructive' },
          { label: 'Reload from disk', onAction: () => {} },
          { label: 'Cancel', onAction: () => {}, variant: 'ghost' },
        ]}
      >
        This file changed on disk since you opened it.
      </Banner>
      <Banner
        icon={<FailMark />}
        actions={[
          { label: 'Retry', onAction: () => {} },
          { label: 'Dismiss', onAction: () => {}, variant: 'ghost' },
        ]}
      >
        Couldn’t save: EACCES: permission denied
      </Banner>
      <Banner actions={[{ label: 'Open', onAction: () => {} }]}>A neutral banner</Banner>
      <Line>
        <div className="relative h-24 flex-1 overflow-hidden rounded-lg bg-raised">
          <Overlay open>
            <span className="type-caption">Solid</span>
          </Overlay>
        </div>
        <div className="relative flex h-24 flex-1 items-center justify-center overflow-hidden rounded-lg bg-raised">
          <span className="type-caption">Content</span>
          <Overlay open tone="veil" />
        </div>
      </Line>
    </Section>
  );
}

function Line({ children }: { children: React.ReactNode }) {
  return <div className="flex flex-wrap items-center gap-2">{children}</div>;
}

/** A tab strip: positioned, so its sliding indicator places against it. */
function Strip({
  label,
  value,
  onValueChange = noop,
  children,
}: {
  label: string;
  value: string;
  onValueChange?: (value: string) => void;
  children: React.ReactNode;
}) {
  return (
    <Tabs
      aria-label={label}
      value={value}
      onValueChange={onValueChange}
      className="relative flex items-center gap-2"
    >
      {children}
    </Tabs>
  );
}

function Buttons({ pinned }: { pinned: boolean }) {
  return (
    <Section title="Button · IconButton · Tooltip · Kbd">
      <Line>
        <Button>Primary</Button>
        <Button variant="secondary">Secondary</Button>
        <Button variant="ghost">Ghost</Button>
        <Button variant="destructive">Delete</Button>
      </Line>
      <Line>
        <Button variant="pill">Save</Button>
        <Button variant="pill" disabled>
          Saving…
        </Button>
      </Line>
      <Line>
        <Button size="sm">Commit</Button>
        <Button size="sm" variant="secondary">
          <Plus size={14} strokeWidth={1.8} />
          New task
        </Button>
        <Button size="sm" variant="ghost">
          Cancel
        </Button>
        <Button size="sm" disabled>
          Disabled
        </Button>
      </Line>
      <Line>
        <IconButton title="Settings">
          <Settings size={14} strokeWidth={1.8} />
        </IconButton>
        <IconButton title="Copy" size="sm">
          <Copy size={14} strokeWidth={1.8} />
        </IconButton>
        <IconButton title="Delete" variant="destructive">
          <Trash2 size={14} strokeWidth={1.8} />
        </IconButton>
        <IconButton title="Unavailable while running" disabled>
          <Archive size={14} strokeWidth={1.8} />
        </IconButton>
        <IconButton title="Projects" pressed>
          <Folder size={14} strokeWidth={1.8} />
        </IconButton>
        <Button size="icon" variant="secondary" aria-label="Search">
          <Search size={14} strokeWidth={1.8} />
        </Button>
        <Tooltip
          content={{ title: 'Close editor', shortcut: ['⌘', 'W'] }}
          side="top"
          open={pinned || undefined}
        >
          <Button size="sm" variant="ghost">
            Shortcut
          </Button>
        </Tooltip>
        <Tooltip content="Open in editor" side="right" open={pinned || undefined}>
          <Button size="sm" variant="ghost">
            Tooltip
          </Button>
        </Tooltip>
        <Tooltip
          content={{
            title: '5-hour limit',
            shortcut: ['⌘', 'U'],
            body: 'Resets with the window; the next message after starts one.',
            lines: [
              { label: 'Used', value: '42%' },
              { label: 'Resets', value: 'Thu 26/11/2026, 09:00 (in 3h 12m)' },
            ],
          }}
          side="bottom"
          open={pinned || undefined}
        >
          <Button size="sm" variant="ghost">
            Rich tooltip
          </Button>
        </Tooltip>
      </Line>
      <Line>
        <span className="text-sm text-ink-2">Search</span>
        <Kbd>⌘K</Kbd>
        <Kbd>⇧</Kbd>
        <Kbd>Esc</Kbd>
      </Line>
      <IconButtonsInRow />
    </Section>
  );
}

/**
 * IconButtons in a clickable row, as a tree row holds them (a sidebar task):
 * the row counts what it hears. A disabled one's click and Enter stop at it;
 * an enabled one's reach the row, which is the caller's to stop (checked over
 * CDP, scripts/smoke/buttons.mjs).
 */
function IconButtonsInRow() {
  const [heard, setHeard] = React.useState(0);
  const hear = () => setHeard((n) => n + 1);
  return (
    <Tree
      rows={HEARING_ROWS}
      nodeOf={ownNode}
      isSelected={() => false}
      onToggle={() => {}}
      estimateSize={() => LIST_ROW_PX.sm}
      className="h-8"
      aria-label="A clickable row"
      renderRow={(_, ctx) => (
        <TreeRow
          ctx={ctx}
          size="sm"
          data-heard={heard}
          onActivate={hear}
          trailing={
            <>
              <IconButton title="Archive (unavailable)" size="sm" disabled>
                <Archive size={14} strokeWidth={1.8} />
              </IconButton>
              <IconButton title="Open folder" size="sm">
                <Folder size={14} strokeWidth={1.8} />
              </IconButton>
            </>
          }
        >
          <span className="tabular-nums">A clickable row, heard {heard}</span>
        </TreeRow>
      )}
    />
  );
}

const HEARING_ROWS = [{ key: 'row', depth: 0, focusable: true }];

function Fields() {
  const [text, setText] = React.useState('feat/primitives');
  const [model, setModel] = React.useState<'opus' | 'sonnet' | 'haiku'>('opus');
  const [mode, setMode] = React.useState<'ask' | 'edits' | 'yolo'>('ask');
  const [on, setOn] = React.useState(true);
  const [level, setLevel] = React.useState(40);
  const [view, setView] = React.useState<'changed' | 'all' | 'staged'>('changed');
  return (
    <Section title="Input · Textarea · Select · Switch · Slider · Segmented">
      <Input value={text} onChange={(e) => setText(e.target.value)} aria-label="Branch" />
      <Line>
        <Input placeholder="Placeholder" className="w-40" aria-label="Placeholder" />
        <Input placeholder="Disabled" disabled className="w-40" aria-label="Disabled" />
      </Line>
      <Textarea placeholder="Describe the task…" rows={2} aria-label="Prompt" />
      <Select
        value={model}
        onValueChange={setModel}
        aria-label="Model"
        options={[
          { value: 'opus', label: 'Opus' },
          { value: 'sonnet', label: 'Sonnet' },
          { value: 'haiku', label: 'Haiku' },
        ]}
      />
      <Select
        value={mode}
        onValueChange={setMode}
        aria-label="Permission mode"
        options={[
          { value: 'ask', label: 'Ask' },
          { value: 'edits', label: 'Accept edits' },
          {
            value: 'yolo',
            label: 'Yolo',
            disabled: true,
            disabledReason: 'Claude Code turns it off in this folder.',
          },
        ]}
      />
      <Line>
        <Switch checked={on} onCheckedChange={setOn} aria-label="On" />
        <Switch checked={false} onCheckedChange={noop} aria-label="Off" />
        <Switch checked size="sm" onCheckedChange={noop} aria-label="Small" />
        <Switch checked disabled onCheckedChange={noop} aria-label="Disabled" />
        <div className="flex-1">
          <Slider value={level} onValueChange={setLevel} min={0} max={100} aria-label="Level" />
        </div>
      </Line>
      <SwitchField
        label="Let the agent reach Dash"
        hint="Exposes dashctl inside the task."
        checked={on}
        onCheckedChange={setOn}
      />
      <Segmented
        value={view}
        onChange={setView}
        options={[
          { value: 'changed', label: 'Changed', count: 4 },
          { value: 'all', label: 'Files' },
          { value: 'staged', label: 'Staged', count: 0 },
        ]}
      />
      <Segmented
        value={view}
        onChange={setView}
        size="sm"
        fullWidth={false}
        options={[
          { value: 'changed', label: 'Changed' },
          { value: 'all', label: 'All' },
          { value: 'staged', label: 'Staged' },
        ]}
      />
    </Section>
  );
}

const APPROVALS = {
  careful: 'Asks before every tool use.',
  quick: 'Asks before shell commands only.',
  reckless: 'Never asks.',
};

/** An `OptionPicker` row: its ⓘ follows the pick; Reckless is off, with why. */
function OptionPickers() {
  const [approval, setApproval] = React.useState<keyof typeof APPROVALS>('careful');
  return (
    <Section title="OptionPicker">
      <OptionPicker<keyof typeof APPROVALS>
        label="Approval"
        icon={Shield}
        value={approval}
        options={[
          { value: 'careful', label: 'Careful' },
          { value: 'quick', label: 'Quick', icon: Zap },
          {
            value: 'reckless',
            label: 'Reckless',
            icon: Flame,
            disabled: true,
            disabledReason: 'Off in this folder.',
          },
        ]}
        hintFor={(v) => APPROVALS[v]}
        note="Applies from the next session."
        onChange={setApproval}
      />
    </Section>
  );
}

function Badges() {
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
        <PrBadge prs={[PR_PASSING]} variant="icon" />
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

function Meters() {
  return (
    <Section title="Meter">
      {[0, 70, 90].map((v) => (
        <Meter key={v} label={`Usage ${v}%`} value={v} color={usageColor(v)} detail="resets 4h" />
      ))}
      <Meter label="Session context" value={62} />
      <Meter value={35} role="progressbar" aria-label="Downloading" />
      <Meter value={70} tone="work" size="sm" aria-label="Context" />
    </Section>
  );
}

function Avatars() {
  return (
    <Section title="Avatar">
      <Line>
        {['Ann Reviewer', 'nthomsencph', 'jo-ann_lee', ''].map((name) => (
          <Avatar key={name} name={name} />
        ))}
        <Avatar name="Claude" icon={Bot} />
      </Line>
    </Section>
  );
}

/** Hover a row (or tab to it) to open its card; the count shows `onOpen`. */
function HoverCards() {
  const [opens, setOpens] = React.useState(0);
  return (
    <Section title="HoverCard">
      <HoverCard
        onOpen={() => setOpens((n) => n + 1)}
        footer={<div className="type-caption">a1b2c3d · Ann Reviewer · 2h</div>}
        content={
          <>
            <div className="type-heading">Build the primitives on Radix</div>
            <div className="type-body">
              The card opens after a short rest, stays while the pointer is on it and never takes
              focus.
            </div>
          </>
        }
      >
        <ListRow size="sm" leading={<GitMerge size={14} strokeWidth={1.8} />} onClick={noop}>
          Hover this commit
        </ListRow>
      </HoverCard>
      <p className="type-caption tabular-nums">Opened {opens} times</p>
    </Section>
  );
}

const RAIL_TICKS: [RailTick, number, number, string][] = [
  ['faint', 0.15, 0, 'L12 · @ana: Resolved thread'],
  ['strong', 0.4, 0.05, 'L48 · @ana: Unresolved thread'],
  ['hollow', 0.62, 0, 'L80 · Note to agent: Check the guard'],
  ['solid', 0.85, 0.02, 'L110 · Comment: Rename this'],
];

const RAIL_SPANS: [RailSpanTone, number, number, string][] = [
  ['add', 0.1, 0.12, 'Added L10–24'],
  ['del', 0.3, 0, 'Removed after L36'],
  ['mod', 0.38, 0.06, 'Changed L44–50'],
  ['add', 0.8, 0.08, 'Added L102–112'],
];

function Rails() {
  return (
    <Section title="ScrollRail">
      <div className="relative h-40 rounded-md bg-ground">
        <ScrollRail
          aria-label="Review marks"
          height={160}
          marks={RAIL_TICKS.map(([tick, at, size, label]) => ({
            key: label,
            tick,
            at,
            size,
            label,
            onSelect: () => toast.info(label),
          }))}
          spans={RAIL_SPANS.map(([tone, at, size, label]) => ({
            key: label,
            tone,
            at,
            size,
            label,
            onSelect: () => toast.info(label),
          }))}
        />
      </div>
    </Section>
  );
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** One button per toast variant, for review in both themes. */
function Toasts() {
  const raise: Array<[string, () => void]> = [
    [
      'Info',
      () =>
        toast.info('No failed checks on PR #212', { description: 'They may have been re-run.' }),
    ],
    ['Success', () => toast.success('Review posted', { meta: 'sidebar-rail' })],
    [
      'Warning',
      () => toast.warning('Context at 80%', { description: 'sidebar-rail is near its limit.' }),
    ],
    [
      'Error',
      () =>
        toast.error('Setup failed for sidebar-rail', {
          description: 'pnpm install exited with code 1',
          action: { label: 'View output', onClick: noop },
        }),
    ],
    ['Copied', () => toast.copied('path', 'src/renderer/components/ui/Toaster.tsx')],
    [
      'Offer',
      () =>
        toast.offer('PR #212 merged', {
          meta: 'Archive sidebar-rail?',
          icon: GitMerge,
          action: { label: 'Archive', onClick: noop },
        }),
    ],
    [
      'Progress → success',
      () =>
        void toast.progress(sleep(1500), {
          loading: 'Fetching failed checks of PR #212…',
          success: () => ({
            kind: 'success',
            title: 'Fix CI prompt typed into sidebar-rail',
            description: 'Review it, then press Enter to send.',
          }),
          error: () => ({ kind: 'error', title: 'Unreachable' }),
        }),
    ],
    [
      'Progress → error',
      () =>
        void toast
          .progress(
            sleep(1500).then(() => Promise.reject(new Error('gh: not logged in'))),
            {
              loading: 'Fetching failed checks of PR #212…',
              success: () => null,
              error: (e) => ({
                kind: 'error',
                title: 'Couldn’t fetch checks',
                description: errorText(e),
              }),
            },
          )
          .catch(noop),
    ],
    [
      'Custom',
      () =>
        toast.custom('gallery-custom', (id) => (
          <div className="flex items-center gap-2 px-3 py-2.5">
            <span className="type-body flex-1">A persistent custom toast</span>
            <Button size="sm" variant="ghost" onClick={() => toast.dismiss(String(id))}>
              Close
            </Button>
          </div>
        )),
    ],
  ];
  return (
    <Section title="Toast">
      <div className="flex flex-wrap gap-2">
        {raise.map(([label, run]) => (
          <Button key={label} size="sm" variant="secondary" onClick={run}>
            {label}
          </Button>
        ))}
      </div>
    </Section>
  );
}

function Rings() {
  return (
    <Section title="ProgressRing · usageColor">
      <div className="grid grid-cols-5 justify-items-center gap-2">
        {[10, 45, 70, 95].map((v) => (
          <ProgressRing
            key={v}
            value={v}
            size={44}
            stroke={4}
            color={usageColor(v)}
            aria-label={`Usage ${v}%`}
          >
            <span className="text-sm font-semibold tabular-nums">{v}%</span>
          </ProgressRing>
        ))}
        <ProgressRing value={null} size={44} stroke={4} aria-label="No reading">
          <span className="text-sm font-semibold text-ink-3">—</span>
        </ProgressRing>
      </div>
      {/* The colour ramp: ink below 65 %, amber at 65 %, red at 100 %. */}
      <div className="flex h-3 overflow-hidden rounded-full">
        {Array.from({ length: 51 }, (_, i) => (
          <div
            key={i}
            className="flex-1 bg-(--swatch)"
            style={{ '--swatch': usageColor(i * 2) } as React.CSSProperties}
          />
        ))}
      </div>
      <div className="grid grid-cols-5 justify-items-center gap-2">
        {[0, 40, 65, 82, 100].map((v) => (
          <ProgressRing
            key={v}
            value={v}
            size={32}
            stroke={3}
            color={usageColor(v)}
            aria-label={`Usage ${v}%`}
          >
            <span className="text-xs font-semibold tabular-nums">{v}</span>
          </ProgressRing>
        ))}
      </div>
    </Section>
  );
}

/** Placeholders the size of what is loading: a usage ring's column (ring,
 *  label, reset time) and a list row's two lines. */
function Skeletons() {
  return (
    <Section title="Skeleton">
      <div className="flex items-start gap-6">
        <div className="flex flex-col items-center gap-2">
          <Skeleton shape="circle" className="size-16" />
          <Skeleton className="h-4 w-10" />
          <Skeleton className="h-4 w-14" />
        </div>
        <div className="flex flex-1 flex-col gap-2 pt-1">
          <Skeleton className="h-4 w-2/3" />
          <Skeleton className="h-4 w-1/2" />
        </div>
      </div>
    </Section>
  );
}

function Rows() {
  const [current, setCurrent] = React.useState('primitives');
  const tasks: Array<{ id: string; state: AgentState; time: string }> = [
    { id: 'needs-review', state: 'needs', time: '2m' },
    { id: 'flaky-test', state: 'fail', time: '9m' },
    { id: 'primitives', state: 'work', time: 'now' },
    { id: 'theme-tokens', state: 'done', time: '1h' },
    { id: 'old-spike', state: 'idle', time: '3d' },
  ];
  return (
    <Section title="ListRow · DetailList · EmptyState">
      <div className="flex flex-col">
        {tasks.map((t) => (
          <ListRow
            key={t.id}
            selected={t.id === current}
            onClick={() => setCurrent(t.id)}
            dimmed={t.state === 'idle'}
            leading={<StatusDot state={t.state} />}
            description={t.state === 'needs' ? 'Approve Bash: pnpm test' : undefined}
            trailing={t.time}
          >
            {t.id}
          </ListRow>
        ))}
        <ListRow size="sm" leading={<Folder size={14} strokeWidth={1.8} />} trailing="3">
          src/renderer
        </ListRow>
        <ListRow size="sm" leading={<FileText size={14} strokeWidth={1.8} />} trailing="M">
          Button.tsx
        </ListRow>
      </div>
      <div className="w-80">
        <DetailSection
          title="Task"
          action={
            <Button size="sm" variant="ghost">
              Edit
            </Button>
          }
        >
          <DetailList>
            <DetailItem label="Name">Fix the header</DetailItem>
            <DetailItem label="Branch" copy="fix/header">
              fix/header
            </DetailItem>
            <DetailItem label="Tokens" title="184,000 tokens">
              184k
            </DetailItem>
          </DetailList>
        </DetailSection>
      </div>
      <EmptyState
        icon={<Inbox size={14} strokeWidth={1.8} />}
        title="No archived tasks"
        description="Archived tasks show here"
        action={
          <Button size="sm" variant="secondary">
            Show all
          </Button>
        }
      />
    </Section>
  );
}

/** Every fold: a band in a view, a card's header, a form's optional fields.
 *  Type in a field, fold it and unfold it: the text is still there. */
function Disclosures() {
  return (
    <Section title="DetailSection · DisclosureButton · Expandable">
      <div>
        <DetailSection title="Checks" summary="2" collapsible closedHint={<Badge>passing</Badge>}>
          <DetailList>
            <DetailItem label="Build">passing</DetailItem>
            <DetailItem label="Lint">passing</DetailItem>
          </DetailList>
        </DetailSection>
        <DetailSection title="Context prompt" collapsible defaultOpen={false}>
          <Input aria-label="Fold keeps this" placeholder="Type, fold, unfold" />
        </DetailSection>
      </div>
      <Collapsible asChild>
        <Card padding="none">
          <header className="flex min-w-0 items-start gap-1.5 p-1.5">
            <DisclosureButton>
              <span className="flex h-7 min-w-0 items-center gap-2">
                <Avatar name="Ann Reviewer" />
                <span className="type-heading truncate">Ann Reviewer</span>
                <span className="type-caption">2 replies</span>
              </span>
            </DisclosureButton>
          </header>
          <CollapsibleContent>
            <div className="border-t border-line px-4 pt-3.5 pb-3 type-body">
              Rename this; the old name reads as a verb.
            </div>
          </CollapsibleContent>
        </Card>
      </Collapsible>
      <Expandable label="Advanced" hint="optional">
        <Textarea aria-label="Extra arguments" rows={2} placeholder="--verbose" />
      </Expandable>
    </Section>
  );
}

function PillTabs() {
  const [tabs, setTabs] = React.useState(['App.tsx', 'index.css', 'README.md']);
  const [active, setActive] = React.useState('App.tsx');
  return (
    <Section title="PillTab">
      <Strip label="Open files" value={active} onValueChange={setActive}>
        <PillTabIndicator active={active} />
        {tabs.map((t) => (
          <PillTab
            key={t}
            value={t}
            onClose={() => setTabs((all) => all.filter((x) => x !== t))}
            closeLabel={`Close ${t}`}
            indicator={
              <span className={`size-1.5 rounded-full ${t === 'index.css' ? 'bg-ink-2' : ''}`} />
            }
          >
            {t}
          </PillTab>
        ))}
      </Strip>
      <Strip label="Services" value="dev">
        <PillTabIndicator active="dev" tone="service" />
        <PillTab tone="service" value="dev">
          dev
        </PillTab>
        <PillTab tone="service" value="api">
          api
        </PillTab>
      </Strip>
    </Section>
  );
}

/** A pill strip that moves between two `MovableSlot`s of one width (no resize
 *  to hear), rendered again in the same commit: its indicator places while the
 *  strip is out of the document, so it must look again next frame.
 *  `scripts/smoke/tabs.mjs` drives it. */
function MovedStrip() {
  const [left, setLeft] = React.useState(true);
  // Before the slots, so its layout effects run while the strip is out.
  const moved = useMovable(
    <Strip label="Moved strip" value="dev">
      <PillTabIndicator active="dev" />
      <PillTab value="dev">dev</PillTab>
      <PillTab value="api">api</PillTab>
    </Strip>,
  );
  return (
    <Section title="MovableSlot">
      {moved.portal}
      <div className="flex items-center gap-4">
        <div className="w-40">{left && <MovableSlot host={moved.host} />}</div>
        <div className="w-40">{!left && <MovableSlot host={moved.host} />}</div>
        <Button variant="secondary" size="sm" onClick={() => setLeft((l) => !l)}>
          Move strip
        </Button>
      </div>
    </Section>
  );
}

type GalleryFilter = 'changed' | 'all' | 'staged' | 'stash';
type GalleryView = 'files' | 'history' | 'agent';
const GALLERY_VIEWS: GalleryView[] = ['files', 'history', 'agent'];

/** A segmented row at 320px and at the 56px rail, with counts and a disabled
 *  option; the view tabs in both looks, counting reselects (the double click
 *  that toggles the task sidebar). `scripts/smoke/tabs.mjs` drives them. */
function Switches() {
  const [filter, setFilter] = React.useState<GalleryFilter>('changed');
  const [view, setView] = React.useState<GalleryView>('files');
  const [reselected, setReselected] = React.useState(0);
  const filters = [
    { value: 'changed' as const, label: 'Changed', count: 4 },
    { value: 'all' as const, label: 'All files' },
    { value: 'staged' as const, label: 'Staged', count: 12, countLabel: 'Staged files' },
    { value: 'stash' as const, label: 'Stash', disabled: true, title: 'Nothing stashed' },
  ];
  const views = [
    { value: 'files' as const, label: 'Files', count: 3 },
    { value: 'history' as const, label: 'History' },
    { value: 'agent' as const, label: 'Agent' },
  ];
  const reselect = () => setReselected((n) => n + 1);
  return (
    <Section title="Segmented · ViewTabs">
      <div data-gallery-fit className="w-80">
        <Segmented
          value={filter}
          onChange={setFilter}
          aria-label="Changes filter"
          options={filters}
        />
      </div>
      <div className="w-14">
        <Segmented value={filter} onChange={setFilter} aria-label="Rail filter" options={filters} />
      </div>
      <div className="flex flex-col">
        <div className="relative z-10 -mb-px flex h-9">
          <ViewTabs
            variant="folder"
            aria-label="Folder views"
            value={view}
            onChange={setView}
            onReselect={reselect}
            options={views}
          />
        </div>
        <div className={cn('h-12 p-3', folderSheet)}>
          <ViewPanel value={view} order={GALLERY_VIEWS} onChange={setView}>
            <span className="type-body">{view}</span>
          </ViewPanel>
        </div>
      </div>
      <div className="flex h-9 items-center">
        <ViewTabs
          variant="pill"
          aria-label="Pill views"
          value={view}
          onChange={setView}
          onReselect={reselect}
          options={views}
        />
      </div>
      <span data-gallery-reselected={reselected} className="type-caption">
        Reselected {reselected} times
      </span>
    </Section>
  );
}

function Menus({ pinned }: { pinned: boolean }) {
  // Controlled throughout: `pinned` holds them open, and a switch between
  // controlled and not is one React warns about.
  const [menuOpen, setMenuOpen] = React.useState(false);
  const [popoverOpen, setPopoverOpen] = React.useState(false);
  return (
    <Section title="DropdownMenu · Popover · ContextMenu · Command">
      <DropdownMenu open={pinned || menuOpen} onOpenChange={setMenuOpen} modal={false}>
        <DropdownMenuTrigger asChild>
          <IconButton title="More actions">
            <MoreHorizontal size={14} strokeWidth={1.8} />
          </IconButton>
        </DropdownMenuTrigger>
        <DropdownMenuContent side="bottom">
          <DropdownMenuLabel>Task</DropdownMenuLabel>
          <DropdownMenuItem>
            <Pencil size={14} strokeWidth={1.8} />
            Rename
            <DropdownMenuShortcut>⌘R</DropdownMenuShortcut>
          </DropdownMenuItem>
          <DropdownMenuItem>
            <Copy size={14} strokeWidth={1.8} />
            Copy branch
          </DropdownMenuItem>
          <DropdownMenuItem disabled>
            <Archive size={14} strokeWidth={1.8} />
            Archive
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem>
            <Trash2 size={14} strokeWidth={1.8} />
            Delete
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <div className="h-44" />
      <Line>
        <Popover open={pinned || popoverOpen} onOpenChange={setPopoverOpen} modal={false}>
          <PopoverTrigger asChild>
            <Button size="sm" variant="secondary">
              Popover
            </Button>
          </PopoverTrigger>
          <PopoverContent side="right" align="start" className="w-56">
            <p className="p-3 text-sm text-ink-2">A popover holds a small form or details.</p>
          </PopoverContent>
        </Popover>
      </Line>
      <div className="h-8" />
      <ContextMenu>
        <ContextMenuTrigger asChild>
          <div className="rounded-lg bg-hover p-3 text-center text-sm text-ink-3">
            Right-click for a context menu
          </div>
        </ContextMenuTrigger>
        <ContextMenuContent>
          <ContextMenuItems
            items={[
              { label: 'Open', icon: FileText, onSelect: () => {} },
              { label: 'Copy path', icon: Copy, shortcut: '⌥⌘C', onSelect: () => {} },
              { label: 'Archive', icon: Archive, disabled: true, onSelect: () => {} },
              'separator',
              { label: 'Delete', icon: Trash2, destructive: true, onSelect: () => {} },
            ]}
          />
        </ContextMenuContent>
      </ContextMenu>
      <div className="rounded-lg bg-raised shadow-raised">
        <Command>
          <CommandInput placeholder="Search tasks and actions…" />
          <CommandList>
            <CommandEmpty>Nothing found.</CommandEmpty>
            <CommandGroup heading="Tasks">
              <CommandItem>
                <StatusDot state="needs" />
                needs-review
              </CommandItem>
              <CommandItem>
                <StatusDot state="work" />
                primitives
              </CommandItem>
            </CommandGroup>
            <CommandGroup heading="Actions">
              <CommandItem>
                <Plus size={14} strokeWidth={1.8} />
                New task
              </CommandItem>
            </CommandGroup>
          </CommandList>
        </Command>
      </div>
    </Section>
  );
}

/**
 * A live dialog with one of each thing its behaviours concern: a popover, a
 * field that owns Esc, a hold on closing, a dialog and a confirm over it, a
 * toast, a `Movable` whose portal sits outside the dialog; and beside it a
 * select whose pick asks the app's `confirm()` (a restart), and an app link's
 * `confirmWith()` with a checkbox. The smoke run's dialog checks
 * (scripts/smoke/dialogs.mjs, confirmCheckbox.mjs) drive it by these labels
 * and read what happened from the log line.
 */
function Dialogs() {
  const [open, setOpen] = React.useState(false);
  const [deleting, setDeleting] = React.useState(false);
  const [log, setLog] = React.useState<string[]>([]);
  const [effort, setEffort] = React.useState('high');
  const note = React.useCallback((what: string) => setLog((was) => [...was, what]), []);
  return (
    <Section title="Dialog">
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="secondary" onClick={() => setOpen(true)}>
          Open dialog
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="sm" variant="secondary">
              Dialog menu
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent side="bottom">
            <DropdownMenuItem onSelect={() => setOpen(true)}>Open from menu</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <ContextMenu>
          {/* Focusable, as a tree row is: a right-click focuses it before the menu opens. */}
          <ContextMenuTrigger asChild>
            <div tabIndex={0} className="rounded-lg bg-hover px-3 py-1.5 text-sm text-ink-3">
              Dialog row
            </div>
          </ContextMenuTrigger>
          <ContextMenuContent>
            <ContextMenuItems
              items={[{ label: 'Open from context menu', onSelect: () => setOpen(true) }]}
            />
          </ContextMenuContent>
        </ContextMenu>
        <Select
          value={effort}
          onValueChange={(next) =>
            void confirm({
              message: 'Restart the session to switch?',
              confirmLabel: 'Restart',
            }).then((yes) => {
              note(yes ? 'restarted' : 'kept');
              if (yes) setEffort(next);
            })
          }
          aria-label="Effort"
          className="w-28"
          options={[
            { value: 'low', label: 'Low' },
            { value: 'high', label: 'High' },
          ]}
        />
        <Button
          size="sm"
          variant="secondary"
          onClick={() =>
            void confirmWith({
              title: 'Open in Smoke App?',
              // Taller than the dialog's cap, so the message scrolls under a checkbox that stays.
              message: `dash-smoke://open/${'a-long-path-segment/'.repeat(160)}?ref=gallery`,
              confirmLabel: 'Open',
              checkbox: "Don't ask again for dash-smoke: links",
              focusCancel: true,
            }).then((answer) => note(`link ${JSON.stringify(answer)}`))
          }
        >
          Open app link
        </Button>
        <Button size="sm" variant="secondary" onClick={() => setDeleting(true)}>
          Delete task
        </Button>
        <Button size="sm" variant="ghost" onClick={() => setLog([])}>
          Clear log
        </Button>
      </div>
      <p className="type-caption" data-gallery-log>
        {log.join(' · ') || 'Nothing yet'}
      </p>
      {deleting && <DeleteFixture note={note} onDone={() => setDeleting(false)} />}
      {open && (
        <DialogFixture
          note={note}
          onClose={() => {
            note('closed');
            setOpen(false);
          }}
        />
      )}
    </Section>
  );
}

/**
 * The delete-task dialog on a fake worktree task. A `gallery:switch-delete-task`
 * event on window swaps the task it shows, as the app's target can change while
 * the dialog is open (scripts/smoke/dialogs.mjs, race #220).
 */
function DeleteFixture({ note, onDone }: { note: (what: string) => void; onDone: () => void }) {
  const [task, setTask] = React.useState(DELETE_TASK);
  useDomEvent(window, 'gallery:switch-delete-task', () =>
    setTask((t) => (t === DELETE_TASK ? DELETE_OTHER_TASK : DELETE_TASK)),
  );
  return (
    <DeleteTaskModal
      task={task}
      onClose={() => {
        note('delete closed');
        onDone();
      }}
      // As the app's: the delete runs, then the dialog goes.
      onConfirm={async (_task, options) => {
        await new Promise((resolve) => setTimeout(resolve, DELETE_MS));
        note(`deleted ${JSON.stringify(options)}`);
        onDone();
      }}
    />
  );
}

function DialogFixture({ note, onClose }: { note: (what: string) => void; onClose: () => void }) {
  const [held, setHeld] = React.useState(false);
  const [nested, setNested] = React.useState(false);
  const [asking, setAsking] = React.useState(false);
  const moved = useMovable(
    <Button size="sm" variant="secondary" onClick={() => note('movable')}>
      Moved button
    </Button>,
  );
  return (
    <>
      {moved.portal}
      <Dialog
        size="md"
        onClose={onClose}
        canClose={() => {
          note('asked');
          return !held;
        }}
      >
        <DialogHeader title="Dialog behaviours" />
        <DialogBody>
          <SwitchField label="Hold open" checked={held} onCheckedChange={setHeld} />
          <Field label="Owns Esc">
            <Input data-owns-escape="true" aria-label="Owns Esc" />
          </Field>
          <Field label="Comment">
            <Textarea data-diff-comment-input="true" aria-label="Comment" rows={2} />
          </Field>
          <div className="flex flex-wrap gap-2">
            <Popover>
              <PopoverTrigger asChild>
                <Button size="sm" variant="secondary">
                  Open popover
                </Button>
              </PopoverTrigger>
              <PopoverContent>
                <p className="type-body p-3">A popover in a dialog</p>
              </PopoverContent>
            </Popover>
            <Button size="sm" variant="secondary" onClick={() => setNested(true)}>
              Open nested
            </Button>
            <Button size="sm" variant="secondary" onClick={() => setAsking(true)}>
              Ask
            </Button>
            <Button
              size="sm"
              variant="secondary"
              onClick={() =>
                toast.error('Fixture failed', {
                  action: { label: 'Copy', onClick: () => note('copied') },
                })
              }
            >
              Toast
            </Button>
            <MovableSlot host={moved.host} />
          </div>
        </DialogBody>
        <DialogFooter>
          <FixtureDone />
        </DialogFooter>
      </Dialog>
      {nested && (
        <Dialog
          size="sm"
          onClose={() => {
            note('nested closed');
            setNested(false);
          }}
        >
          <DialogHeader title="Nested dialog" />
          <DialogBody>
            <p className="type-body">Over the first.</p>
          </DialogBody>
        </Dialog>
      )}
      {asking && (
        <ConfirmModal
          title="Discard changes?"
          message="Unsaved edits are lost."
          confirmLabel="Discard"
          destructive
          onConfirm={() => note('confirmed')}
          onCancel={() => note('cancelled')}
          onClose={() => setAsking(false)}
        />
      )}
    </>
  );
}

/** Done, through the dialog's animated close. */
function FixtureDone() {
  const close = useModalClose();
  return <Button onClick={close}>Done</Button>;
}

interface GalleryIssue {
  number: number;
  title: string;
}

const ISSUES: GalleryIssue[] = [
  { number: 412, title: 'Primitives on Radix' },
  { number: 398, title: 'Shell starts slowly' },
  { number: 377, title: 'Dark theme contrast' },
  { number: 351, title: 'Terminal loses its selection' },
  { number: 340, title: 'Theme the scrollbars' },
];

/** The issues whose number or title holds `query`, after a short wait, as a forge answers. */
const searchIssues = (query: string) =>
  new Promise<GalleryIssue[]>((resolve) =>
    setTimeout(() => {
      const q = query.trim().toLowerCase();
      resolve(ISSUES.filter((i) => `#${i.number} ${i.title}`.toLowerCase().includes(q)));
    }, 300),
  );

const failSearch = () =>
  new Promise<GalleryIssue[]>((_, reject) =>
    setTimeout(() => reject(new Error('Azure DevOps answered 401: sign in again.')), 300),
  );

function IssuePicker({
  search,
  placeholder,
  label = 'Issues',
  initial = [],
}: {
  search: (query: string) => Promise<GalleryIssue[]>;
  placeholder: string;
  label?: string;
  initial?: GalleryIssue[];
}) {
  const [selected, setSelected] = React.useState(initial);
  return (
    <Combobox<GalleryIssue>
      search={search}
      value={selected}
      onValueChange={setSelected}
      getKey={(i) => i.number}
      getLabel={(i) => `#${i.number}`}
      renderItem={(i) => (
        <span className="flex items-center gap-1.5">
          <span className="type-caption tabular-nums">#{i.number}</span>
          <span className="type-body truncate">{i.title}</span>
        </span>
      )}
      placeholder={placeholder}
      label={label}
    />
  );
}

/** The issue picker: a search over a fixed list, one that fails, and one in a
 *  dialog's form (as in New task) that counts its submits. The smoke run's
 *  checks (scripts/smoke/combobox.mjs) find each by its placeholder. */
function Comboboxes() {
  const [open, setOpen] = React.useState(false);
  const [submits, setSubmits] = React.useState(0);
  return (
    <Section title="Combobox">
      <IssuePicker
        search={searchIssues}
        placeholder="Search issues…"
        initial={ISSUES.slice(0, 1)}
      />
      <IssuePicker search={failSearch} placeholder="Search work items…" label="Work items" />
      <Line>
        <Button size="sm" variant="secondary" onClick={() => setOpen(true)}>
          Open picker dialog
        </Button>
      </Line>
      {open && (
        <Dialog size="md" onClose={() => setOpen(false)}>
          <Form
            onSubmit={(e) => {
              e.preventDefault();
              setSubmits((n) => n + 1);
            }}
            className="flex min-h-0 flex-1 flex-col"
          >
            <DialogHeader title="Picker in a dialog" />
            <DialogBody>
              <Field group label="Issues" trailing="optional">
                <IssuePicker search={searchIssues} placeholder="Search dialog issues…" />
              </Field>
            </DialogBody>
            <DialogFooter>
              <span className="type-caption tabular-nums" data-submits={submits}>
                Submitted {submits}×
              </span>
              <Button type="submit">Create</Button>
            </DialogFooter>
          </Form>
        </Dialog>
      )}
    </Section>
  );
}

const CARD_PR: RelevantPr = {
  number: 42,
  title: 'Make every hand-made control a real one',
  url: 'https://github.com/syv-ai/dash/pull/42',
  state: 'open',
  author: 'alice',
  headRefName: 'fix/controls',
  baseRefName: 'main',
  provider: 'github',
  fromFork: false,
  draft: false,
  updatedAt: null,
  additions: 120,
  deletions: 40,
  threads: null,
  ci: null,
  viewer: null,
  issues: null,
  verdict: 'pending',
  headUrl: null,
  commits: 3,
};

const CARD_NODES = [{ key: 'pr', depth: 0, focusable: true }];

/** A PR card, which acts through its stretched title, and a row that acts
 *  through its label button beside its own (a review note's), each counting
 *  its presses (data-pressed). The card is a list of one, as in the PRs
 *  view: Space shows its description (data-described), Enter reviews it.
 *  The smoke run's checks (scripts/smoke/controls.mjs) drive them. */
function StretchedControls() {
  const [reviews, setReviews] = React.useState(0);
  const [opens, setOpens] = React.useState(0);
  const [described, setDescribed] = React.useState(false);
  const review = () => setReviews((n) => n + 1);
  const list = useRovingList({
    nodes: CARD_NODES,
    selectedIndex: -1,
    onShow: () => setDescribed((d) => !d),
    onOpen: review,
  });
  return (
    <Section title="Stretched controls">
      <div className="grid w-96 gap-3">
        <div
          ref={list.listRef}
          onKeyDown={list.onKeyDown}
          data-gallery="pr-card"
          data-pressed={reviews}
          data-described={described}
        >
          <PrCard
            pr={CARD_PR}
            details={null}
            error={null}
            remote={null}
            row={list.rowProps('pr')}
            description={described ? 'What the PR does.' : undefined}
            onReview={review}
          />
        </div>
        <div data-gallery="note-row" data-pressed={opens}>
          <ListRow
            size="sm"
            leading={<Bot size={14} strokeWidth={1.8} />}
            description="src/app.ts · line 3"
            trailing={
              <IconButton size="sm" title="Delete">
                <Archive size={14} strokeWidth={1.8} />
              </IconButton>
            }
            labelButton={{ onClick: () => setOpens((n) => n + 1) }}
          >
            Check the error path here
          </ListRow>
        </div>
      </div>
    </Section>
  );
}

/** The reply composer's @mentions inside a modal, as in a PR review, counting
 *  its cancels (data-cancels): Esc on an open list closes only the list. The
 *  smoke run's checks (scripts/smoke/suggestions.mjs) drive it. */
function Mentions() {
  const [open, setOpen] = React.useState(false);
  const [cancels, setCancels] = React.useState(0);
  return (
    <Section title="SuggestionMenu">
      <Line>
        <Button size="sm" variant="secondary" onClick={() => setOpen(true)}>
          Open reply dialog
        </Button>
        <span className="type-caption tabular-nums" data-cancels={cancels}>
          Cancelled {cancels}×
        </span>
      </Line>
      {open && (
        <Modal onClose={() => setOpen(false)} size="w-120" aria-label="Reply with mentions">
          <div className="grid gap-2 p-4">
            <CommentInputBar
              lineRange={null}
              initialText=""
              placeholder="Reply…"
              submitLabel="Reply"
              onSubmit={noop}
              onCancel={() => setCancels((n) => n + 1)}
              mentions={['alice', 'alfred', 'bob']}
            />
          </div>
        </Modal>
      )}
    </Section>
  );
}
