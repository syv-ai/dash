import { useRef, useState } from 'react';
import { GitCommitHorizontal, Upload, X } from 'lucide-react';
import {
  Popover,
  PopoverTrigger,
  PopoverContent,
  PopoverArrow,
  Button,
  Textarea,
  Kbd,
  Tooltip,
} from '@renderer/ui/primitives';
import { IconButton, CheckboxField, LinkedText } from '@renderer/ui/components';
import { LineStats } from '@renderer/ui/blocks';
import { useGitStatus } from './gitStore';
import { push as pushBranch } from './actions';
import type { CommitRun } from './commitRun';

/**
 * The labelled Commit button and its message popover: commit the staged
 * files (⌘↵), or push what is already committed. The run itself is shown by
 * the changes panel, through `run`. Both act in `cwd`, whose status it counts.
 */
export function CommitPopover({ cwd, run }: { cwd: string; run: CommitRun }) {
  const gitStatus = useGitStatus(cwd).data;
  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState('');
  const [allowEmpty, setAllowEmpty] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [pushing, setPushing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const staged = gitStatus?.files.filter((f) => f.staged) ?? [];
  const adds = staged.reduce((n, f) => n + (f.additions ?? 0), 0);
  const dels = staged.reduce((n, f) => n + (f.deletions ?? 0), 0);
  const ahead = gitStatus?.ahead ?? 0;
  const running = run.state.status === 'running';

  async function commit() {
    const trimmed = message.trim();
    if (!trimmed || staged.length === 0) return;
    setCommitting(true);
    setError(null);
    try {
      await run.start(
        trimmed,
        allowEmpty,
        staged.map((f) => f.path),
      );
      setMessage('');
      setAllowEmpty(false);
      setOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setCommitting(false);
    }
  }

  async function push() {
    setPushing(true);
    setError(null);
    try {
      await pushBranch(cwd);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setPushing(false);
    }
  }

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setError(null);
      }}
    >
      <Tooltip content="Commit staged files">
        <PopoverTrigger asChild>
          <Button
            variant="secondary"
            size="sm"
            aria-label="Commit"
            disabled={staged.length === 0 || running}
          >
            <GitCommitHorizontal size={14} strokeWidth={1.8} />
            Commit
          </Button>
        </PopoverTrigger>
      </Tooltip>
      <PopoverContent
        side="left"
        align="end"
        sideOffset={12}
        onInteractOutside={(e) => e.preventDefault()}
        // Opened, it focuses the message, not its first control.
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          textareaRef.current?.focus({ preventScroll: true });
        }}
        className="h-110 w-100"
      >
        <div className="flex h-full flex-col gap-2.5 p-3.5">
          <div className="flex shrink-0 items-baseline justify-between">
            <h4 className="type-heading">
              Commit{' '}
              <span className="tabular-nums text-ink-2">
                {staged.length} {staged.length === 1 ? 'file' : 'files'}
              </span>
            </h4>
            <span className="text-xs">
              <LineStats add={adds} del={dels} />
            </span>
          </div>
          {error && (
            <div className="flex shrink-0 items-start gap-1.5 rounded-md bg-state-fail/12 px-2 py-1.5 text-xs text-state-fail">
              <span className="min-w-0 flex-1 wrap-break-word">
                <LinkedText text={error} />
              </span>
              <IconButton
                title="Dismiss"
                size="sm"
                variant="destructive"
                onClick={() => setError(null)}
              >
                <X size={14} strokeWidth={1.8} />
              </IconButton>
            </div>
          )}
          <Textarea
            ref={textareaRef}
            value={message}
            onChange={(e) => {
              setMessage(e.target.value);
              setError(null);
            }}
            onKeyDown={(e) => {
              if (e.key !== 'Escape') e.stopPropagation();
              if (e.key === 'Enter' && e.metaKey) {
                e.preventDefault();
                void commit();
              }
            }}
            placeholder="Describe the change…"
            className="min-h-0 flex-1 resize-none"
          />
          <CheckboxField
            checked={allowEmpty}
            onCheckedChange={setAllowEmpty}
            label={
              <Tooltip content="Pass --allow-empty to git. Useful for marker / sync commits.">
                <span>Allow empty commit</span>
              </Tooltip>
            }
            className="shrink-0"
          />
          <div className="flex shrink-0 items-center gap-2">
            <span className="flex items-center gap-1 text-xs text-ink-3">
              <Kbd>⌘</Kbd>
              <Kbd>↵</Kbd>
              <span className="ml-0.5">to commit</span>
            </span>
            <div className="ml-auto flex gap-1.5">
              {ahead > 0 && (
                <Button variant="secondary" onClick={() => void push()} disabled={pushing}>
                  <Upload size={14} strokeWidth={1.8} />
                  {pushing ? 'Pushing…' : `Push ${ahead}`}
                </Button>
              )}
              <Button onClick={() => void commit()} disabled={!message.trim() || committing}>
                {committing ? 'Committing…' : 'Commit'}
              </Button>
            </div>
          </div>
        </div>
        <PopoverArrow />
      </PopoverContent>
    </Popover>
  );
}
