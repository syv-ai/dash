import React, { useState } from 'react';
import {
  GitBranch,
  GitPullRequestArrow,
  Loader2,
  ArrowUp,
  ArrowDown,
  ArrowRight,
} from 'lucide-react';
import { caught } from '@shared/caught';
import type { BranchInfo } from '@shared/git';
import type { PullRequest, PullRequestState } from '@shared/pr';
import {
  Popover,
  PopoverTrigger,
  PopoverContent,
  Command,
  CommandInput,
  CommandList,
  CommandEmpty,
  CommandItem,
  Badge,
  Notice,
  SelectTrigger,
  TextLink,
  ErrorText,
  Tooltip,
} from '@renderer/ui/primitives';
import { Segmented, TruncatedText } from '@renderer/ui/components';
import { prStatusText } from '@renderer/features/review';
import { cn, errorText } from '@renderer/lib';
import { PrNumberBadge } from '@renderer/features/review/views';
import { useResource } from '@renderer/platform';
import type { PrPick } from './prPick';
import { openPrs, preparePrBranch } from './resources';

type PickerTab = 'branch' | 'pr';

const NO_PRS: PullRequest[] = [];

interface BranchPrPickerProps {
  branches: BranchInfo[];
  selectedBranch: BranchInfo | null;
  branchLoading: boolean;
  branchError: string | null;
  onSelectBranch: (b: BranchInfo) => void;
  onRetry: () => void;
  showPrs: boolean;
  /** Flag the branches a worktree has "in use"; false in new-branch mode, where
   *  branching off one is fine. */
  markInUse: boolean;
  /** Show the ahead/behind badges. Hidden when the task is cut from the fetched
   *  remote ref, since the local branch's state isn't used then. */
  showUpstream: boolean;
  projectPath: string;
  /** The project, whose forge main asks for its PRs; without one there are none. */
  projectId?: string;
  /** Fired after the PR head has been fetched into `branch`. `checkedOut` is
   *  true when a worktree already has that branch. */
  onSelectPr: (branch: string, prTitle: string, checkedOut: boolean) => void;
  /** The PR the dialog opened on and its preparation: the list is open on it
   *  meanwhile, and a failure stays in sight. */
  initialPick?: PrPick | null;
}

/**
 * Combined branch + PR picker: a Branches / Pull requests tab over one
 * Combobox, each tab its own searchable list, so a long branch list never
 * buries the PRs. Picking a PR fetches its head branch, then reports it.
 */
export function BranchPrPicker({
  branches,
  selectedBranch,
  branchLoading,
  branchError,
  onSelectBranch,
  onRetry,
  showPrs,
  markInUse,
  showUpstream,
  projectPath,
  projectId,
  onSelectPr,
  initialPick,
}: BranchPrPickerProps) {
  const [open, setOpen] = useState(!!initialPick);
  const [tab, setTab] = useState<PickerTab>(initialPick ? 'pr' : 'branch');
  const [prepareError, setPrepareError] = useState<string | null>(null);
  const [preparingId, setPreparingId] = useState<number | null>(null);
  // The PR the selection came from, for the trigger's "PR #n" badge.
  const [pickedPr, setPickedPr] = useState<{
    number: number;
    head: string;
    state: PullRequestState;
  } | null>(null);

  // PRs load the first time the popover opens (not gated on the PR tab), so
  // the tab count is there up front and switching to it is instant.
  const [prsWanted, setPrsWanted] = useState(false);
  if (open && showPrs && !prsWanted) setPrsWanted(true);
  const prsKey = prsWanted && projectId ? { projectId, cwd: projectPath } : null;
  const prList = useResource(openPrs, prsKey);
  const prs = projectId ? (prList.data ?? null) : prsWanted ? NO_PRS : null;
  const prLoading = prList.status === 'loading';

  // The initial pick, once it settles: a landing closes the list as a pick does.
  const [initialSettled, setInitialSettled] = useState(false);
  if (initialPick && initialPick.status !== 'preparing' && !initialSettled) {
    setInitialSettled(true);
    const { pr } = initialPick;
    if (initialPick.status === 'ready') {
      setPickedPr({ number: pr.number, head: initialPick.prepared.branch, state: pr.state });
      setOpen(false);
    } else setPrepareError(initialPick.error);
  }
  const preparing = preparingId ?? (initialPick && !initialSettled ? initialPick.pr.number : null);
  const prError = prepareError ?? (prList.status === 'error' ? errorText(prList.error) : null);

  function chooseBranch(b: BranchInfo) {
    setPickedPr(null);
    onSelectBranch(b);
    setOpen(false);
  }

  async function choosePr(pr: PullRequest) {
    if (!projectId) return;
    setPreparingId(pr.number);
    setPrepareError(null);
    try {
      const prepared = await preparePrBranch({ projectId, cwd: projectPath, pr });
      setPickedPr({ number: pr.number, head: prepared.branch, state: pr.state });
      onSelectPr(prepared.branch, pr.title, prepared.checkedOut);
      setOpen(false);
    } catch (err) {
      caught('branchPrPicker.prepare', err);
      setPrepareError(errorText(err));
    } finally {
      setPreparingId(null);
    }
  }

  // A worktree can't be created without a branch: a failed fetch offers a retry.
  if (branchError) {
    return (
      <Notice tone="fail">
        <span className="flex items-center gap-2">
          <span className="min-w-0 flex-1 truncate">{branchError}</span>
          <TextLink onClick={onRetry}>Retry</TextLink>
        </span>
      </Notice>
    );
  }

  const badgePr = pickedPr && selectedBranch?.name === pickedPr.head ? pickedPr : null;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <SelectTrigger disabled={branchLoading}>
          {branchLoading ? (
            <Loader2 size={14} strokeWidth={1.8} className="animate-spin text-icon" />
          ) : (
            <GitBranch size={14} strokeWidth={1.8} className="text-icon" />
          )}
          {selectedBranch ? (
            <span className="min-w-0 flex-1 text-left">
              <TruncatedText text={selectedBranch.name} />
            </span>
          ) : (
            <span className="min-w-0 flex-1 truncate text-left text-ink-3">
              {branchLoading ? 'Fetching branches…' : 'Select a branch or PR…'}
            </span>
          )}
          {markInUse && !badgePr && selectedBranch?.checkedOut && <InUseBadge />}
          {badgePr && <PrNumberBadge number={badgePr.number} state={badgePr.state} />}
          {selectedBranch?.shortHash && (
            <span className="type-caption shrink-0 tabular-nums">{selectedBranch.shortHash}</span>
          )}
        </SelectTrigger>
      </PopoverTrigger>
      <PopoverContent className="w-(--radix-popover-trigger-width)" sideOffset={4}>
        {showPrs && (
          <div className="p-1.5 pb-0">
            <Segmented<PickerTab>
              size="sm"
              value={tab}
              onChange={setTab}
              options={[
                {
                  value: 'branch',
                  label: 'Branches',
                  icon: <GitBranch size={14} strokeWidth={1.8} />,
                  count: branches.length,
                },
                {
                  value: 'pr',
                  label: 'Pull requests',
                  icon: <GitPullRequestArrow size={14} strokeWidth={1.8} />,
                  count: prs?.length,
                },
              ]}
            />
          </div>
        )}
        {/* Remount per tab so the search input + active item reset cleanly. */}
        <Command key={tab}>
          <CommandInput
            autoFocus
            placeholder={tab === 'pr' ? 'Search pull requests…' : 'Search branches…'}
          />
          <CommandList>
            {tab === 'branch' && (
              <>
                <CommandEmpty>No branches.</CommandEmpty>
                {branches.map((b) => (
                  <CommandItem key={b.ref} value={b.name} onSelect={() => chooseBranch(b)}>
                    <GitBranch size={14} strokeWidth={1.8} className="shrink-0 text-icon" />
                    <span className="min-w-0 flex-1 truncate">{b.name}</span>
                    {markInUse && b.checkedOut && <InUseBadge />}
                    {showUpstream && b.upstream && b.upstream.ahead > 0 && (
                      <span className="type-caption flex shrink-0 items-center tabular-nums">
                        <ArrowUp size={14} strokeWidth={1.8} className="text-icon" />
                        {b.upstream.ahead}
                      </span>
                    )}
                    {showUpstream && b.upstream && b.upstream.behind > 0 && (
                      <span className="type-caption flex shrink-0 items-center tabular-nums">
                        <ArrowDown size={14} strokeWidth={1.8} className="text-icon" />
                        {b.upstream.behind}
                      </span>
                    )}
                    <span className="type-caption shrink-0 tabular-nums">{b.shortHash}</span>
                  </CommandItem>
                ))}
              </>
            )}

            {tab === 'pr' && (
              <>
                {prLoading && (
                  <div className="type-caption flex items-center justify-center gap-2 py-4">
                    <Loader2 size={14} strokeWidth={1.8} className="animate-spin text-icon" />
                    Loading pull requests…
                  </div>
                )}
                {prError && !prLoading && (
                  <div className="type-caption flex items-start gap-2 px-2.5 py-3">
                    <ErrorText className="flex-1">{prError}</ErrorText>
                    <TextLink
                      onClick={() => {
                        setPrepareError(null);
                        if (prsKey) void openPrs.refresh(prsKey);
                      }}
                    >
                      Retry
                    </TextLink>
                  </div>
                )}
                {!prLoading && !prError && (
                  <>
                    <CommandEmpty>No open pull requests.</CommandEmpty>
                    {prs?.map((pr) => (
                      <CommandItem
                        key={pr.number}
                        value={`${pr.number} ${pr.title} ${pr.headRefName}`}
                        disabled={preparing !== null}
                        onSelect={() => void choosePr(pr)}
                      >
                        <GitPullRequestArrow
                          size={14}
                          strokeWidth={1.8}
                          className={cn('shrink-0', prStatusText(pr.state))}
                        />
                        <span className="min-w-0 flex-1 truncate">{pr.title}</span>
                        <span className="type-caption flex max-w-40 min-w-0 shrink-0 items-center gap-1">
                          <span className="truncate">{pr.headRefName}</span>
                          {pr.baseRefName && (
                            <>
                              <ArrowRight
                                size={14}
                                strokeWidth={1.8}
                                className="shrink-0 text-icon"
                              />
                              <span className="truncate">{pr.baseRefName}</span>
                            </>
                          )}
                        </span>
                        {preparing === pr.number ? (
                          <Loader2
                            size={14}
                            strokeWidth={1.8}
                            className="shrink-0 animate-spin text-icon"
                          />
                        ) : (
                          <span className="type-caption shrink-0 tabular-nums">#{pr.number}</span>
                        )}
                      </CommandItem>
                    ))}
                  </>
                )}
              </>
            )}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

/** A branch a worktree already has: a neutral tag (colour is for agent
 *  state; picking it is allowed, the task then shares that checkout). */
function InUseBadge() {
  return (
    <Tooltip content="Another worktree has this branch">
      <Badge size="sm">In use</Badge>
    </Tooltip>
  );
}
