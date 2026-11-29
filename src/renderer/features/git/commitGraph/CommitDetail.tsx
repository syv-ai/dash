import { X, GitCommit, User, Clock, FileText } from 'lucide-react';
import type { CommitDetail as CommitDetailType } from '@shared/types';
import { CommitAuthor, CommitHash } from '../CommitHoverCard';
import { useCommitLinks } from '../useCommitLinks';
import { fullDate } from '@shared/time';
import { LineStats } from '@renderer/ui/blocks';
import { IconButton } from '@renderer/ui/components';
import { cn } from '@renderer/lib';

interface CommitDetailProps {
  detail: CommitDetailType | null;
  loading: boolean;
  open: boolean;
  /** The checkout the commit is read from (its remote gives the links). */
  cwd: string;
  onClose: () => void;
  /** It folded away (`open` went false). Under reduced motion nothing folds,
   *  so the caller closes at once instead of waiting for this. */
  onClosed: () => void;
}

export function CommitDetailPanel({
  detail,
  loading,
  open,
  cwd,
  onClose,
  onClosed,
}: CommitDetailProps) {
  const links = useCommitLinks(cwd, detail?.commit.hash ?? '', !!detail);

  return (
    <div
      // It opens from nothing as it mounts (`starting:`), and folds back to
      // it: a panel, on the slow token, so reduced motion lands at once
      // (and the caller closes without waiting for a fold that never runs).
      className={cn(
        'shrink-0 border-l border-border/60 flex flex-col overflow-hidden starting:w-0 starting:opacity-0',
        'transition-all duration-slow ease-settle',
        open ? 'w-85 opacity-100' : 'w-0 opacity-0',
      )}
      onTransitionEnd={(e) => {
        if (e.propertyName === 'width' && !open) onClosed();
      }}
    >
      {/* Inner wrapper with fixed width so content clips instead of reflowing */}
      <div className="flex flex-col flex-1 min-w-85 min-h-0">
        {/* Header */}
        <div className="flex items-center justify-between px-4 h-10 border-b border-border/60 shrink-0">
          <span className="type-subheading">Details</span>
          <IconButton size="sm" title="Close details" onClick={onClose}>
            <X size={14} strokeWidth={1.8} />
          </IconButton>
        </div>

        {/* Content */}
        <div className="scrollbar-thin-hover flex-1 overflow-y-auto p-4">
          {loading && (
            <div className="flex items-center justify-center h-32">
              <div className="w-4 h-4 border-2 border-primary/30 border-t-primary rounded-full animate-spin" />
            </div>
          )}

          {detail && !loading && (
            <div className="flex flex-col gap-4">
              {/* Subject */}
              <p className="type-heading wrap-break-word">{detail.commit.subject}</p>

              {/* Body */}
              {detail.body && <p className="type-body whitespace-pre-wrap">{detail.body}</p>}

              {/* Meta */}
              <div className="flex flex-col gap-2 pt-2 border-t border-border/40">
                <div className="type-caption flex items-center gap-2">
                  <GitCommit size={14} strokeWidth={1.8} className="shrink-0 text-icon" />
                  <CommitHash hash={detail.commit.hash.slice(0, 12)} url={links.commitUrl} />
                </div>
                <div className="type-caption flex items-center gap-2">
                  <User size={14} strokeWidth={1.8} className="shrink-0 text-icon" />
                  <CommitAuthor name={detail.commit.authorName} url={links.authorUrl} />
                </div>
                <div className="type-caption flex items-center gap-2">
                  <Clock size={14} strokeWidth={1.8} className="shrink-0 text-icon" />
                  <span>{fullDate(detail.commit.authorDate * 1000)}</span>
                </div>
              </div>

              {/* Stats */}
              {(detail.stats.filesChanged > 0 ||
                detail.stats.additions > 0 ||
                detail.stats.deletions > 0) && (
                <div className="flex flex-col gap-1.5 pt-2 border-t border-border/40">
                  <div className="type-caption flex items-center gap-2">
                    <FileText size={14} strokeWidth={1.8} className="shrink-0 text-icon" />
                    <span>
                      {detail.stats.filesChanged} file{detail.stats.filesChanged !== 1 ? 's' : ''}{' '}
                      changed
                    </span>
                  </div>
                  <div className="pl-5 text-xs">
                    <LineStats add={detail.stats.additions} del={detail.stats.deletions} />
                  </div>
                </div>
              )}

              {/* Refs */}
              {detail.commit.refs.length > 0 && (
                <div className="flex flex-wrap gap-1 pt-2 border-t border-border/40">
                  {detail.commit.refs.map((ref) => (
                    <span
                      key={ref.name}
                      className="inline-flex items-center px-1.5 py-px rounded-md text-xs font-semibold bg-accent text-fg-fade-90"
                    >
                      {ref.name}
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
