import type { PrRef, PrState } from '@shared/pr';
import { useChordKeys } from '@renderer/state/keyboard';
import { Banner } from '@renderer/ui/blocks';
import { REVIEW_EXIT } from './commands';
import { prStateIcon, prTone } from './prStatus';

/**
 * Review mode's band across the task sidebar: "Reviewing PR #n" in the PR's state
 * colour (neutral until it loads), its ✕ exiting the mode.
 * PR state is the one colour outside agent state the sidebar shows (logged in docs/styling.md).
 */
export function ReviewBanner({
  mode,
  state,
  onExit,
}: {
  mode: PrRef;
  /** The PR's state once loaded; null while it loads. */
  state: PrState | null;
  onExit: () => void;
}) {
  const Icon = prStateIcon(state ?? 'open');
  const exitKeys = useChordKeys(REVIEW_EXIT);
  return (
    <Banner
      icon={<Icon size={14} strokeWidth={1.8} />}
      dismissLabel="Exit review"
      dismissShortcut={exitKeys}
      onDismiss={onExit}
      tone={state ? prTone(state) : null}
    >
      Reviewing PR <span className="tabular-nums">#{mode.number}</span>
    </Banner>
  );
}
