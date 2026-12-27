import type { KeyboardEvent } from 'react';
import type { Panel } from '@shared/conversation/panel';
import { Segmented } from '@renderer/ui/components';
import { focusDock, focusTab, PANEL_TABS } from './dockFocus';

const SIDEWAYS: Readonly<Record<string, number>> = { ArrowLeft: -1, ArrowRight: 1 };

/** A panel's tabs, with how many each holds where that is known. ← and → show the next one, ↓ goes to what it holds. */
export function PanelTabs({
  panel: { title, tabs },
  shown,
  show,
  onEscape,
}: {
  panel: Panel;
  /** The one that shows, or is on its way. */
  shown: number;
  show: (at: number) => void;
  onEscape: () => void;
}) {
  // Taken before the group's own: its arrows would only move the focus.
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const by = SIDEWAYS[e.key];
    const next = shown + (by ?? 0);
    if (by && tabs[next]) {
      show(next);
      focusTab(e.currentTarget, next);
    } else if (e.key === 'ArrowDown') {
      const section = e.currentTarget.closest('section');
      const field = section?.querySelector<HTMLElement>('[data-panel-search]');
      if (field) field.focus();
      else focusDock(section);
    } else if (e.key === 'Escape') onEscape();
    else if (!by) return;
    e.preventDefault();
    e.stopPropagation();
  };
  return (
    <div {...PANEL_TABS} className="shrink-0" onKeyDownCapture={onKeyDown}>
      <Segmented
        size="sm"
        fullWidth={false}
        aria-label={`${title}: what to show`}
        value={shown}
        options={tabs.map(({ name, count }, i) => ({ value: i, label: name, count }))}
        onChange={show}
      />
    </div>
  );
}
