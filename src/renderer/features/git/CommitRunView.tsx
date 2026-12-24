import React, { useState } from 'react';
import { Check, X, ArrowLeft, RotateCw, Minus, Loader2 } from 'lucide-react';
import { cn, plural } from '@renderer/lib';
import {
  Button,
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  DisclosureChevron,
} from '@renderer/ui/primitives';
import { ListRow } from '@renderer/ui/components';
import type { HookStatus } from '@shared/git';
import {
  committedRunTrouble,
  failedRunHint,
  failedRunTitle,
  retryableFixes,
  type CommitRunState,
  type HookRecord,
} from './commitRunReducer';

interface CommitRunViewProps {
  state: Exclude<CommitRunState, { status: 'idle' } | { status: 'success' }>;
  /** Files that became unstaged because a hook rewrote them; 0 unless we're in failed state. */
  autoFixCount: number;
  onCancel: () => void;
  onBackToFiles: () => void;
  onStageFixesAndRetry: () => void;
}

const STATUS_ICON: Record<HookStatus, React.ReactNode> = {
  Passed: <Check size={12} strokeWidth={2.5} className="text-state-idle" />,
  Failed: <X size={12} strokeWidth={2.5} className="text-state-fail" />,
  Skipped: <Minus size={12} strokeWidth={2.5} className="text-icon" />,
};

export function CommitRunView({
  state,
  autoFixCount,
  onCancel,
  onBackToFiles,
  onStageFixesAndRetry,
}: CommitRunViewProps) {
  const passed = state.hooks.filter((h) => h.status === 'Passed').length;
  const failed = state.hooks.filter((h) => h.status === 'Failed').length;
  const skipped = state.hooks.filter((h) => h.status === 'Skipped').length;
  const fixes = state.status === 'failed' ? retryableFixes(state, autoFixCount) : 0;

  return (
    <div className="flex h-full flex-col bg-well">
      <Header state={state} onCancel={onCancel} />
      {passed || failed || skipped ? (
        <div className="px-3 pt-2 flex gap-3 tabular-nums text-xs text-ink-2">
          <HookCount status="Passed" count={passed} />
          <HookCount status="Failed" count={failed} />
          <HookCount status="Skipped" count={skipped} />
        </div>
      ) : null}
      <div className="scrollbar-thin-hover flex-1 overflow-y-auto px-1.5 py-2 flex flex-col gap-0.5">
        {state.hooks.map((h, i) => (
          <HookItem key={`${h.name}-${i}`} hook={h} />
        ))}
        {state.raw && (
          <pre className="mt-2 mx-2 p-2 rounded-md bg-hover font-mono text-xs text-ink-2 whitespace-pre-wrap wrap-break-word">
            {state.raw}
          </pre>
        )}
      </div>
      {state.status === 'failed' && (
        <Footer
          hint={failedRunHint(state, autoFixCount)}
          primary={
            fixes > 0
              ? {
                  label: `Stage ${plural(fixes, 'fix', 'fixes')} & retry`,
                  icon: <RotateCw size={11} strokeWidth={2.5} />,
                  onClick: onStageFixesAndRetry,
                }
              : undefined
          }
          secondary={{
            label: 'Back to files',
            icon: <ArrowLeft size={11} strokeWidth={2.5} />,
            onClick: onBackToFiles,
          }}
        />
      )}
      {(state.status === 'cancelled' || state.status === 'committed') && (
        <Footer
          hint={
            state.status === 'committed'
              ? 'Your changes are committed, so there is nothing to commit again.'
              : undefined
          }
          secondary={{
            label: 'Back to files',
            icon: <ArrowLeft size={11} strokeWidth={2.5} />,
            onClick: onBackToFiles,
          }}
        />
      )}
    </div>
  );
}

function cancelledSubtitle(committed: boolean | null): string {
  if (committed === null) return 'couldn’t tell if a commit was created';
  return committed ? 'the commit was created' : 'no commit created';
}

type ShownRun = CommitRunViewProps['state'];

function headerTitle(state: ShownRun): string {
  switch (state.status) {
    case 'running':
      return state.cancelling ? 'Cancelling…' : 'Running pre-commit';
    case 'cancelled':
      return 'Cancelled';
    case 'committed':
      return 'Commit created';
    case 'failed':
      return failedRunTitle(state);
  }
}

function headerSubtitle(state: ShownRun): string {
  switch (state.status) {
    case 'running':
      return `${plural(state.hooks.length, 'hook')} so far`;
    case 'cancelled':
      return cancelledSubtitle(state.committed);
    case 'committed':
      return committedRunTrouble(state);
    case 'failed':
      return 'pre-commit';
  }
}

const HEADER_ICON: Record<ShownRun['status'], React.ReactNode> = {
  running: <Loader2 size={14} strokeWidth={1.8} className="animate-spin" />,
  cancelled: <X size={14} strokeWidth={2.5} className="text-ink-2" />,
  committed: <Check size={14} strokeWidth={2.5} />,
  failed: <X size={14} strokeWidth={2.5} className="text-state-fail" />,
};

function Header({ state, onCancel }: { state: ShownRun; onCancel: () => void }) {
  return (
    <div className="shrink-0 flex items-center gap-2.5 px-3.5 pt-3 pb-2.5 border-b border-line">
      <span className="w-7 h-7 rounded-md inline-flex items-center justify-center shrink-0 bg-select text-ink">
        {HEADER_ICON[state.status]}
      </span>
      <div className="flex flex-col gap-0.5 flex-1 min-w-0">
        <span className="type-heading">{headerTitle(state)}</span>
        <span className="type-caption">{headerSubtitle(state)}</span>
      </div>
      {state.status === 'running' && (
        <Button variant="secondary" size="sm" disabled={state.cancelling} onClick={onCancel}>
          <X size={14} strokeWidth={1.8} />
          Cancel
        </Button>
      )}
    </div>
  );
}

function HookCount({ status, count }: { status: HookStatus; count: number }) {
  if (count === 0) return null;
  return (
    <span className="flex items-center gap-1">
      {STATUS_ICON[status]}
      {count} {status.toLowerCase()}
    </span>
  );
}

function HookItem({ hook }: { hook: HookRecord }) {
  const [open, setOpen] = useState(false);
  const expandable = hook.diagnostic.length > 0 || hook.modifiedFiles === true;
  const row = (
    <ListRow
      size="sm"
      className={cn(!expandable && 'cursor-default')}
      leading={
        <span className="w-3.5 h-3.5 flex items-center justify-center">
          {STATUS_ICON[hook.status]}
        </span>
      }
      trailing={
        <>
          {hook.duration != null && (
            <span className="text-xs tabular-nums text-ink-2">{hook.duration.toFixed(1)}s</span>
          )}
          {expandable && <DisclosureChevron />}
        </>
      }
    >
      <span className="text-sm">{hook.name}</span>
    </ListRow>
  );
  return (
    <div
      className={cn(
        'rounded-md overflow-hidden transition-colors duration-calm ease-settle',
        open && 'bg-hover',
      )}
    >
      {expandable ? (
        <Collapsible open={open} onOpenChange={setOpen} className="group/disclosure">
          <CollapsibleTrigger asChild>{row}</CollapsibleTrigger>
          <CollapsibleContent>
            <div className="scrollbar-thin-hover max-h-60 overflow-y-auto border-t border-line bg-ground px-3.5 py-2.5 font-mono text-xs leading-relaxed whitespace-pre-wrap text-ink-2">
              {hook.modifiedFiles && (
                <div className="mb-1 text-warn">files were modified by this hook</div>
              )}
              {hook.diagnostic}
            </div>
          </CollapsibleContent>
        </Collapsible>
      ) : (
        row
      )}
    </div>
  );
}

function Footer({
  hint,
  primary,
  secondary,
}: {
  hint?: string;
  primary?: { label: string; icon: React.ReactNode; onClick: () => void };
  secondary?: { label: string; icon: React.ReactNode; onClick: () => void };
}) {
  return (
    <div className="flex shrink-0 flex-col gap-2 border-t border-line p-2.5">
      {hint && <span className="type-caption px-1">{hint}</span>}
      <div className="flex gap-1.5">
        {primary && (
          <Button onClick={primary.onClick} className="flex-1">
            {primary.icon}
            {primary.label}
          </Button>
        )}
        {secondary && (
          <Button
            variant="secondary"
            onClick={secondary.onClick}
            className={primary ? undefined : 'flex-1'}
          >
            {secondary.icon}
            {secondary.label}
          </Button>
        )}
      </div>
    </div>
  );
}
