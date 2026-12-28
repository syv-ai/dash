import type { Dock } from '@shared/conversation/dock';
import { listed, type Panel } from '@shared/conversation/panel';
import { hasSameTabs } from './samePanel';

type OpenPanel = Extract<Dock, { kind: 'panel' }>;

/** How many each tab of the list on screen holds. Claude Code doesn't say: each has to be looked at. */
export class TabCounts {
  private list: OpenPanel | null = null;
  private counts = new Map<string, number>();
  /** The tabs looked at since the list opened, or came back from a menu: once each, whatever they said. */
  private looked = new Set<string>();

  /** `dock` with the counts known of its tabs, the one that shows counted anew. */
  addTo(dock: Dock): Dock {
    if (dock.kind !== 'panel') {
      this.list = null;
      return dock;
    }
    const { panel, rev } = dock;
    if (!panel.tabs.length) return dock;
    // Back from a menu it is a new panel, and what was counted stands until it is looked at again.
    if (!this.list || !hasSameTabs(this.list.panel, panel)) this.counts.clear();
    if (this.list?.rev !== rev) this.looked.clear();
    this.list = dock;
    this.note(panel);
    // A tab that holds none says nothing of what the others are lists of.
    if (![...this.counts.values()].some(Boolean)) return dock;
    const tabs = panel.tabs.map((tab) => ({ ...tab, count: this.counts.get(tab.name) }));
    return { ...dock, panel: { ...panel, tabs } };
  }

  /** Counts the tab of `panel` that shows. */
  note(panel: Panel): void {
    const shown = panel.tabs.find(({ selected }) => selected);
    const count = listed(panel);
    if (!shown || count === null) return;
    this.counts.set(shown.name, count);
    this.looked.add(shown.name);
  }

  /** The next tab of `panel` to look at, which counts as looked at from then on; none where it isn't a list. */
  next(panel: Panel): string | undefined {
    if (!listed(panel)) return undefined;
    const name = panel.tabs.find((tab) => !this.looked.has(tab.name))?.name;
    if (name) this.looked.add(name);
    return name;
  }
}
