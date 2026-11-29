import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { IconButton, TextLink, useOnResize } from '@renderer/ui';
import type { BlameExtension } from '../binding/extensions/blame';
import { useSignal } from '../binding/signal';

interface Props {
  blame: BlameExtension;
  /** The editor area the card is positioned in. */
  area: HTMLDivElement | null;
  /** The card's ×: switch blame off. */
  onHide(): void;
  /** Show a commit in the host's history; without it the sha is plain text. */
  onOpenCommit?: (shortSha: string) => void;
}

/**
 * Blame's hover, drawn: a band on the right overview-ruler strip marking the
 * hovered commit's lines, and an info card beside it (author, sha, age, the
 * lines, the subject). Both fade in and out in place.
 */
export function BlameCard({ blame, area, onHide, onOpenCommit }: Props) {
  const { mark, visible, slide, host } = useSignal(blame.shown);

  // Keep the card fully visible: clamp its top so it never spills past the
  // editor area's bottom (commits on the last lines of a file). Measured as
  // the card mounts, as it moves to another mark and as its size changes,
  // before the paint, so the clamp is never seen unapplied.
  const clampRef = useOnResize<HTMLDivElement>(
    ({ height }, el) => {
      if (!mark || !area) return;
      const maxTop = area.clientHeight - height - 4;
      el.style.top = `${Math.max(4, Math.min(mark.top, maxTop))}px`;
    },
    { box: 'border', remeasureOn: mark },
  );

  if (!mark) return null;
  const { label } = mark;
  const lineRange =
    mark.lineStart === mark.lineEnd ? `L${mark.lineStart}` : `L${mark.lineStart}–${mark.lineEnd}`;
  const band = (
    <div
      className="monaco-blame-ruler-band"
      data-visible={visible}
      data-slide={slide}
      style={{ top: mark.top, height: mark.height }}
    />
  );
  return (
    <>
      {host ? createPortal(band, host) : band}
      <div
        ref={clampRef}
        className="monaco-blame-ruler-label"
        data-visible={visible}
        data-slide={slide}
        style={{ top: mark.top }}
        onMouseEnter={blame.hold}
        onMouseLeave={blame.release}
      >
        <IconButton
          size="sm"
          title="Hide git blame"
          className="absolute top-1 right-1"
          onClick={onHide}
        >
          <X size={14} strokeWidth={1.8} />
        </IconButton>
        <span className="blame-label-author">{label.author}</span>
        <span className="blame-label-meta">
          {!label.uncommitted && (
            <>
              <span className="blame-label-sha">
                {onOpenCommit ? (
                  <TextLink
                    title="Open this commit in the graph"
                    onClick={() => onOpenCommit(label.shortSha)}
                  >
                    {label.shortSha}
                  </TextLink>
                ) : (
                  label.shortSha
                )}
              </span>
              {label.age && <span className="blame-label-age">{label.age} ago</span>}
            </>
          )}
          <span className="blame-label-lines">{lineRange}</span>
        </span>
        {!label.uncommitted && label.summary && (
          <span className="blame-label-summary">{label.summary}</span>
        )}
      </div>
    </>
  );
}
