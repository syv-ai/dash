import React, { useRef, useState } from 'react';
import { Terminal, ChevronDown, ChevronsRight, Plus, Check } from 'lucide-react';
import { sessionRegistry } from './engine/SessionRegistry';
import {
  useDrawerFocusRequests,
  useDrawerTabHost,
  useFocusOnExpand,
  useTuiDrawer,
} from './engine/useXtermHost';
import {
  addShellTab,
  closeDrawerTab,
  drawerTabs,
  drawerTabsFeed,
  newShellTabId,
  NO_DRAWER_TABS,
  selectDrawerTab,
} from './drawerTabs';
import { cn, plural } from '@renderer/lib';
import { useResource, useWatch } from '@renderer/platform';
import { WIZARDS } from '@shared/wizards';
import type { Tab } from '@shared/drawerTabs';
import { TerminalResizeVeil } from './TerminalResizeVeil';
import { launchWizard, readWizardsDone } from './actions';
import {
  Tooltip,
  Button,
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  Tabs,
} from '@renderer/ui/primitives';
import { IconButton, DrawerBar, useSlideIn } from '@renderer/ui/components';
import { useOnResize, useWheelTabSwitch } from '@renderer/ui/hooks';
import { PillTab, PillTabIndicator } from '@renderer/ui/blocks';

/** Px reserved for the `» N` overflow chip (its gap included) until it has
 *  been measured. */
const OVERFLOW_CHIP_ESTIMATE_PX = 40;
/** Fallback width for a tab whose real width hasn't been measured yet. */
const TAB_WIDTH_ESTIMATE_PX = 56;
/** The strip's gap after each tab (`gap-0.5`); offsetWidth leaves it out. */
const TAB_GAP_PX = 2;

/** The room the track's tabs share with the `» N` overflow chip: the track's
 *  width, plus the chip's slot while it shows (the track gives that up to it,
 *  so the room stays the same as the chip comes and goes); and that slot. */
interface Fit {
  room: number;
  chip: number;
}

/** Split the tab strip into a visible prefix that fits the room and the
 *  `» N` overflow; the active tab is always visible. */
function computeTabLayout(
  tabs: Tab[],
  activeTabId: string | null,
  { room, chip }: Fit,
  widths: Map<string, number>,
): { visibleTabs: Tab[]; overflowTabs: Tab[] } {
  const widthOf = (t: Tab) => (widths.get(t.id) ?? TAB_WIDTH_ESTIMATE_PX) + TAB_GAP_PX;
  if (room <= 0) return { visibleTabs: tabs, overflowTabs: [] };
  const total = tabs.reduce((sum, t) => sum + widthOf(t), 0);
  if (total <= room) return { visibleTabs: tabs, overflowTabs: [] };

  const budget = room - chip;
  const active = tabs.find((t) => t.id === activeTabId);
  const fitted = new Set<string>();
  let used = 0;
  if (active) {
    fitted.add(active.id);
    used += widthOf(active);
  }
  for (const t of tabs) {
    if (fitted.has(t.id)) continue;
    const w = widthOf(t);
    if (used + w > budget) break; // a contiguous prefix
    used += w;
    fitted.add(t.id);
  }
  return {
    visibleTabs: tabs.filter((t) => fitted.has(t.id)),
    overflowTabs: tabs.filter((t) => !fitted.has(t.id)),
  };
}

/** A tab's tint: TUI tabs are Dash speaking (primary), a service keeps the
 *  port-terminal wash, a shell is plain. */
function toneOf(kind: Tab['kind'] | undefined): 'primary' | 'service' | 'plain' {
  return kind === 'tui' ? 'primary' : kind === 'service' ? 'service' : 'plain';
}

interface TerminalTabsProps {
  taskId: string;
  cwd: string;
  collapsed: boolean;
  label?: string;
  onCollapse: () => void;
  onExpand: () => void;
  /** Grow the drawer to at least this many px (expands first if collapsed). */
  onEnsureHeight?: (px: number) => void;
  /**
   * Fires true while a side-car TUI tab is the active tab (with the pinned
   * canvas width in px so the host can size the panel to hug it), false
   * otherwise.
   */
  onTuiActiveChange?: (active: boolean, canvasPx?: number) => void;
}

export function TerminalTabs({
  taskId,
  cwd,
  collapsed,
  label = 'Terminal',
  onCollapse,
  onExpand,
  onEnsureHeight,
  onTuiActiveChange,
}: TerminalTabsProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const stripRef = useRef<HTMLDivElement>(null);
  const paneRef = useRef<HTMLDivElement>(null);
  useWatch(drawerTabsFeed, taskId);
  const { tabs, activeTabId, liveIds } = useResource(drawerTabs, taskId).data ?? NO_DRAWER_TABS;
  // TUI tabs pulse until first activated.
  const [seenTuiIds, setSeenTuiIds] = useState<Set<string>>(new Set());
  const pendingFocusRef = useRef<string | null>(null);
  // A hidden row lays out every tab off-screen so even tabs in the dropdown
  // have a real measured width (an estimate would over- or under-fill the bar).
  const tabWidthsRef = useRef<Map<string, number>>(new Map());
  const [fit, setFit] = useState<Fit>({ room: 0, chip: OVERFLOW_CHIP_ESTIMATE_PX });
  const overflowRef = useRef<HTMLButtonElement>(null);
  const [, setWidthsVersion] = useState(0);

  const activeTab = tabs.find((t) => t.id === activeTabId);
  const activeKind = activeTab?.kind;
  if (activeTab?.kind === 'tui' && !seenTuiIds.has(activeTab.id)) {
    setSeenTuiIds(new Set(seenTuiIds).add(activeTab.id));
  }
  useTuiDrawer(activeKind === 'tui' ? activeTabId : null, onEnsureHeight, onTuiActiveChange);

  // 'service' tabs are TUI-like for attach: main spawned the PTY (never
  // self-spawn a shell) and output won't redraw on reattach, so it replays.
  useDrawerTabHost(
    containerRef,
    activeTab
      ? { id: activeTab.id, cwd, isTui: activeTab.kind === 'tui' || activeTab.kind === 'service' }
      : null,
    pendingFocusRef,
  );

  // Logs button with a Dash-owned tab: main asks us to surface that tab.
  useDrawerFocusRequests(taskId, onExpand);

  useFocusOnExpand(collapsed, activeTabId);

  // Which wizards have produced their artifact (ports setup wrote
  // .dash/ports.json); refreshed when the dropdown opens.
  const [wizardDone, setWizardDone] = useState<Record<string, boolean>>({});

  async function refreshWizardDone() {
    setWizardDone(await readWizardsDone(cwd));
  }

  async function handleAddTab() {
    const id = newShellTabId(taskId);
    pendingFocusRef.current = id;
    await addShellTab(
      taskId,
      id,
      tabs.map((t) => t.label),
    );
  }

  function handleCloseTab(tabId: string) {
    if (tabs.length <= 1) return;
    const tab = tabs.find((t) => t.id === tabId);
    sessionRegistry.dispose(tabId);
    if (tab) closeDrawerTab(taskId, tab);
  }

  function handleSelectTab(tabId: string) {
    selectDrawerTab(taskId, tabId);
  }

  // The track only exists expanded, so its ref attaches as the drawer expands.
  // The chip coming, going or changing width resizes the track, so this hears it.
  const trackRef = useOnResize<HTMLDivElement>((_, track) => {
    const chip = overflowRef.current;
    const slot = chip ? chip.offsetWidth + TAB_GAP_PX : 0;
    setFit((was) => {
      const next = { room: track.clientWidth + slot, chip: chip ? slot : was.chip };
      return next.room === was.room && next.chip === was.chip ? was : next;
    });
  });

  // Bump the version only when a width actually changed, so this can't loop.
  const measureRef = useOnResize<HTMLDivElement>(
    (_, row) => {
      let changed = false;
      row.querySelectorAll<HTMLElement>('[data-tab-id]').forEach((el) => {
        const id = el.dataset.tabId;
        if (!id) return;
        const w = el.offsetWidth;
        if (w > 0 && tabWidthsRef.current.get(id) !== w) {
          tabWidthsRef.current.set(id, w);
          changed = true;
        }
      });
      if (changed) setWidthsVersion((v) => v + 1);
    },
    { remeasureOn: tabs },
  );

  /** A strip tab, or (`measuring`) its copy in the measuring row. */
  function renderTab(tab: Tab, measuring = false) {
    // TUI tabs are Dash speaking, so they take a tint; a service tab keeps the
    // port-terminal wash, so it reads apart from a plain shell.
    const isHotTui = tab.kind === 'tui' && !seenTuiIds.has(tab.id);
    const closeable = tabs.length > 1;
    const showDot = isHotTui || (tab.kind !== 'tui' && liveIds.includes(tab.id));
    // A wizard not yet opened takes the unseen dot, a running service the
    // live port's green; a plain shell's process says nothing about an
    // outcome, so its dot is neutral. A service is a steady state (solid);
    // shells and unseen wizards breathe a few times, then hold, as an unseen
    // agent's dot does.
    const dotColor = isHotTui
      ? 'bg-state-unseen'
      : tab.kind === 'service'
        ? 'bg-state-done'
        : 'bg-icon';
    return (
      <PillTab
        key={tab.id}
        value={tab.id}
        measuring={measuring}
        data-tab-id={tab.id}
        arrives
        tone={toneOf(tab.kind)}
        onClose={closeable ? () => handleCloseTab(tab.id) : undefined}
        closeLabel={`Close terminal ${tab.label}`}
        indicator={
          showDot && (
            <span
              className={cn(
                'size-1.5 rounded-full',
                dotColor,
                tab.kind !== 'service' && 'motion-safe:animate-breathe-few',
              )}
            />
          )
        }
      >
        {tab.label}
      </PillTab>
    );
  }

  const hasUnseenTui = tabs.some((t) => t.kind === 'tui' && !seenTuiIds.has(t.id));
  const hasLiveService = tabs.some((t) => t.kind === 'service' && liveIds.includes(t.id));
  const activeTabIsTui = activeKind === 'tui';

  // Shell/service tabs live in the scrolling track; TUI tabs are right-aligned.
  const stripTabs = tabs.filter((t) => t.kind !== 'tui');
  const { visibleTabs, overflowTabs } = computeTabLayout(
    stripTabs,
    activeTabId,
    fit,
    tabWidthsRef.current,
  );

  // The tabs in the strip's order (shells and services, then TUIs): a switch
  // slides the active tab's tint along them and the terminal in from the side
  // of travel (only its place moves: the session stays attached, and a
  // translate changes neither its size nor its device-pixel box), and a
  // sideways scroll over the strip or the terminal steps along them.
  const order = [...stripTabs, ...tabs.filter((t) => t.kind === 'tui')].map((t) => t.id);
  const activeTone = toneOf(tabs.find((t) => t.id === activeTabId)?.kind);
  useSlideIn(paneRef, activeTabId, order);
  // Over the strip or the terminal under it (xterm doesn't scroll sideways).
  useWheelTabSwitch(stripRef, order, activeTabId, handleSelectTab);
  useWheelTabSwitch(paneRef, order, activeTabId, handleSelectTab);

  return (
    <div className="h-full flex flex-col">
      {collapsed ? (
        <DrawerBar
          icon={<Terminal size={14} strokeWidth={1.8} />}
          label={label}
          signal={hasUnseenTui ? 'unseen' : hasLiveService ? 'live' : null}
          onExpand={onExpand}
        />
      ) : (
        // The strip: the indicator's host and the wheel's target. The tablist
        // holds only tabs (`aria-required-children`); the overflow, + and
        // Collapse are its siblings.
        <div ref={stripRef} className="relative flex h-9 shrink-0 items-center gap-0.5 pl-1.5">
          <PillTabIndicator active={activeTabId} tone={activeTone} />
          <Tabs
            value={activeTabId}
            onValueChange={handleSelectTab}
            aria-label="Terminals"
            className="flex h-full min-w-0 flex-1 items-center gap-0.5"
          >
            <div
              ref={measureRef}
              aria-hidden
              className="absolute left-0 top-0 flex items-center gap-0.5 h-full opacity-0 pointer-events-none"
            >
              {stripTabs.map((t) => renderTab(t, true))}
            </div>
            <div
              ref={trackRef}
              className="flex items-center gap-0.5 h-full flex-1 min-w-0 overflow-hidden"
            >
              {visibleTabs.map((t) => renderTab(t))}
            </div>
            {tabs.filter((t) => t.kind === 'tui').map((t) => renderTab(t))}{' '}
          </Tabs>
          {/* The overflow keeps every tab and the trailing +/collapse controls
              reachable when the panel is narrow. */}
          {overflowTabs.length > 0 && (
            <DropdownMenu>
              <Tooltip content={plural(overflowTabs.length, 'more terminal')}>
                <DropdownMenuTrigger asChild ref={overflowRef}>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-6"
                    aria-label={`${overflowTabs.length} more terminals`}
                  >
                    <ChevronsRight size={12} strokeWidth={2} />
                    <span className="tabular-nums">{overflowTabs.length}</span>
                  </Button>
                </DropdownMenuTrigger>
              </Tooltip>
              <DropdownMenuContent align="end" sideOffset={6}>
                {overflowTabs.map((t) => (
                  <DropdownMenuItem key={t.id} onSelect={() => handleSelectTab(t.id)}>
                    <span className="flex-1">{t.label}</span>
                    {liveIds.includes(t.id) && (
                      <span
                        className={cn(
                          'size-1.5 rounded-full',
                          t.kind === 'service' ? 'bg-state-done' : 'bg-icon',
                        )}
                      />
                    )}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          <DropdownMenu
            onOpenChange={(open) => {
              if (open) void refreshWizardDone();
            }}
          >
            <DropdownMenuTrigger asChild>
              <IconButton title="New terminal or wizard" size="sm">
                <Plus size={14} strokeWidth={1.8} />
              </IconButton>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" sideOffset={6}>
              <DropdownMenuItem onSelect={() => void handleAddTab()}>
                <Terminal size={13} strokeWidth={1.8} />
                <span>Terminal</span>
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuGroup>
                <DropdownMenuLabel>Wizards</DropdownMenuLabel>
                {WIZARDS.map((w) => (
                  <DropdownMenuItem key={w.id} onSelect={() => launchWizard(taskId, w.id, cwd)}>
                    <span className="flex-1">{w.label}</span>
                    {wizardDone[w.id] && <Check size={13} strokeWidth={2} className="text-icon" />}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuGroup>
            </DropdownMenuContent>
          </DropdownMenu>
          <IconButton title="Collapse" size="sm" onClick={onCollapse} className="mr-1">
            <ChevronDown size={14} strokeWidth={1.8} />
          </IconButton>
        </div>
      )}
      {/* Always in the DOM, to avoid a re-attach on expand. A TUI's pinned
          80-col frame is centred, so it reads as a dialog. */}
      <div ref={paneRef} className="relative min-h-0 flex-1">
        <div
          ref={containerRef}
          className={cn(
            'terminal-container terminal-drawer',
            activeTabIsTui && 'tui-canvas-host',
            collapsed ? 'h-0 overflow-hidden' : 'h-full px-2 pb-1.5',
          )}
        />
        <TerminalResizeVeil id={activeTabId} />
      </div>
    </div>
  );
}
