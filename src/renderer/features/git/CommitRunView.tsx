import React, { useState } from 'react';
import { Check, X, ArrowLeft, RotateCw, Minus, Loader2 } from 'lucide-react';
import { cn } from '@renderer/lib';
import {
  Button,
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  DisclosureChevron,
} from '@renderer/ui/primitives';
import { ListRow } from '@renderer/ui/components';
import type { HookStatus } from '@shared/commitStream';
import type { CommitRunState, HookRecord } from './commitRunReducer';

interface CommitRunViewProps {
  state: Exclude<CommitRunState, { status: 'idle' } | { status: 'success' }>;
  /** Files that became unstaged because a hook rewrote them; 0 unless we're in failed state. */
  autoFixCount: number;
  onCancel: () => void;
  onBackToFiles: () => void;
  onStageFixesAndRetry: () => void;
}

const STATUS_ICON: Record<HookStatus, React.ReactNode> = {
  Passed: <Check size={12} strokeWidth={2.5} className="text-state-done" />,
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
  const failedHooks =
    state.status !== 'cancelled' ? state.hooks.filter((h) => h.status === 'Failed') : [];
  const passed = state.hooks.filter((h) => h.status === 'Passed').length;
  const failed = state.hooks.filter((h) => h.status === 'Failed').length;
  const skipped = state.hooks.filter((h) => h.status === 'Skipped').length;
  const hasAutoFix = autoFixCount > 0;
  const hasManual = failedHooks.some((h) => !h.modifiedFiles && (h.diagnostic ?? '').length > 0);

  return (
    <div className="flex h-full flex-col bg-well">
      <Header state={state} onCancel={onCancel} />
      {passed || failed || skipped ? (
        <div className="px-3 pt-2 flex gap-3 tabular-nums text-xs">
          {passed ? <span className="text-state-done">{passed} passed</span> : null}
          {failed ? <span className="text-state-fail">{failed} failed</span> : null}
          {skipped ? <span className="text-ink-2">{skipped} skipped</span> : null}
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
          hint={
            hasAutoFix && hasManual
              ? `${autoFixCount} files auto-fixed · some failures need manual fixes too`
              : hasAutoFix
                ? `${autoFixCount} files were auto-fixed and unstaged.`
                : 'Fix the reported errors, then commit again.'
          }
          primary={
            hasAutoFix
              ? {
                  label: `Stage ${autoFixCount} fixes & retry`,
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
      {state.status === 'cancelled' && (
        <Footer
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

function Header({ state, onCancel }: { state: CommitRunViewProps['state']; onCancel: () => void }) {
  const isRunning = state.status === 'running';
  const isFailed = state.status === 'failed';
  const isCancelled = state.status === 'cancelled';
  const bgClass = isFailed
    ? 'bg-state-fail/14 text-state-fail'
    : isCancelled
      ? 'bg-ink-2/15 text-ink-2'
      : 'bg-select text-ink';
  const subtitle = isRunning
    ? `hook ${state.hooks.length} so far`
    : isCancelled
      ? 'no commit created'
      : 'pre-commit';
  return (
    <div className="shrink-0 flex items-center gap-2.5 px-3.5 pt-3 pb-2.5 border-b border-line">
      <span
        className={cn(
          'w-7 h-7 rounded-md inline-flex items-center justify-center shrink-0',
          bgClass,
        )}
      >
        {isRunning ? (
          <Loader2 size={14} strokeWidth={1.8} className="animate-spin" />
        ) : (
          <X size={14} strokeWidth={2.5} />
        )}
      </span>
      <div className="flex flex-col gap-0.5 flex-1 min-w-0">
        <span className="type-heading">
          {isRunning ? 'Running pre-commit' : isFailed ? titleForFailed(state) : 'Cancelled'}
        </span>
        <span className="type-caption">{subtitle}</span>
      </div>
      {isRunning && (
        <Button variant="destructive" size="sm" onClick={onCancel}>
          <X size={14} strokeWidth={1.8} />
          Cancel
        </Button>
      )}
    </div>
  );
}

function titleForFailed(state: Extract<CommitRunState, { status: 'failed' }>): string {
  const failedHooks = state.hooks.filter((h) => h.status === 'Failed');
  if (failedHooks.length === 0) return 'Commit failed';
  return `${failedHooks.length} hook${failedHooks.length === 1 ? '' : 's'} need fixes`;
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
      <span className={cn('text-sm', hook.status === 'Failed' && 'text-state-fail')}>
        {hook.name}
      </span>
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
