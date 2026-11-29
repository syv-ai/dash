// ui's public surface (D15): named re-exports only. A module outside ui
// imports a primitive from here (`@renderer/ui`), never from its file.
// Inside ui, files import each other by path.

export { Avatar } from '@renderer/ui/primitives';
export { Badge, BadgeButton, badgeVariants } from '@renderer/ui/primitives';
export { Banner, type BannerTone } from '@renderer/ui/blocks';
export { Button, buttonVariants } from '@renderer/ui/primitives';
export { Card } from '@renderer/ui/primitives';
export { CharColumn } from '@renderer/ui/components';
export { Checkbox } from '@renderer/ui/primitives';
export { CheckboxField } from '@renderer/ui/components';
export { Code } from '@renderer/ui/primitives';
export {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@renderer/ui/primitives';
export { ConfirmModal } from '@renderer/ui/blocks';
export {
  ContextMenu,
  type ContextMenuAction,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuItems,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from '@renderer/ui/primitives';
export { ClipboardWriteProvider, DetailItem, DetailList, DetailSection } from '@renderer/ui/blocks';
export type { ClipboardWrite } from '@renderer/ui/blocks';
export {
  Dialog,
  DialogBody,
  DialogFooter,
  DialogHeader,
  type NavDialogItem,
  NavDialogLayout,
} from '@renderer/ui/blocks';
export { DisclosureButton } from '@renderer/ui/components';
export { Dot, type DotTone } from '@renderer/ui/components';
export { DrawerBar } from '@renderer/ui/components';
export {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from '@renderer/ui/primitives';
export { EmptyState } from '@renderer/ui/primitives';
export { EnvVarList } from '@renderer/ui/blocks';
export { Expandable } from '@renderer/ui/components';
export { Field, FormSection, NoteLine, SettingRow } from '@renderer/ui/blocks';
export {
  folderSheet,
  folderStripBand,
  folderStripSlot,
  FolderTab,
  FolderTabIndicator,
  sheetSurface,
} from '@renderer/ui/blocks';
export { HeldFrame } from '@renderer/ui/components';
export { observeSize } from '@renderer/ui/hooks';
export { useDomEvent } from '@renderer/ui/hooks';
export { type DragHandlers, useDragReorder } from '@renderer/ui/hooks';
export { useDraft } from '@renderer/ui/hooks';
export { firstFitting, useFittedDensity } from '@renderer/ui/hooks';
export { useFlash } from '@renderer/ui/hooks';
export { useLatest } from '@renderer/ui/hooks';
export { type Size, useMeasure, useOnResize } from '@renderer/ui/hooks';
export { useSettleIn } from '@renderer/ui/hooks';
export { useTruncated } from '@renderer/ui/hooks';
export { type ScrollProbe, stepTab, useWheelTabSwitch } from '@renderer/ui/hooks';
export { HoverCard, type HoverCardTrigger } from '@renderer/ui/primitives';
export { HoverSwapSlot } from '@renderer/ui/components';
export { IconButton } from '@renderer/ui/components';
export { InfoTip } from '@renderer/ui/components';
export { Input } from '@renderer/ui/primitives';
export { Kbd } from '@renderer/ui/primitives';
export { LEVEL_FIGURE, type LevelSize, LevelText } from '@renderer/ui/components';
export { LineStats, lineStatsWidth } from '@renderer/ui/blocks';
export { LIST_ROW_PX, ListRow } from '@renderer/ui/components';
export { Markdown } from '@renderer/ui/components';
export { Meter } from '@renderer/ui/primitives';
export { Modal, useModalClose } from '@renderer/ui/primitives';
export { MovableSlot, useMovable } from '@renderer/ui/components';
export { Notice } from '@renderer/ui/primitives';
export { Overlay } from '@renderer/ui/components';
export { PathInput } from '@renderer/ui/blocks';
export { PillTab, PillTabIndicator } from '@renderer/ui/blocks';
export { Popover, PopoverArrow, PopoverContent, PopoverTrigger } from '@renderer/ui/primitives';
export { ProgressRing } from '@renderer/ui/components';
export { Rail, RAIL_PX, RailItem } from '@renderer/ui/components';
export { RAIL_WIDTH_PX, railBar } from '@renderer/ui/components';
export {
  EXPAND_EASE_MS,
  panelEaseMs,
  type PanelImperativeHandle,
  type PanelSize,
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
} from '@renderer/ui/primitives';
export { type RailSpanTone, type RailTick, ScrollRail } from '@renderer/ui/components';
export { SearchableMultiSelect } from '@renderer/ui/components';
export { Segmented } from '@renderer/ui/components';
export { Select, type SelectOption, SelectTrigger } from '@renderer/ui/primitives';
export { Skeleton } from '@renderer/ui/primitives';
export { Slider } from '@renderer/ui/primitives';
export { type AgentState, StatusDot } from '@renderer/ui/components';
export { focusRing, menuItem, menuLabel, quietAtRest, toastBody } from '@renderer/ui/primitives';
export { nextSuggestion, SuggestionMenu } from '@renderer/ui/components';
export { Switch } from '@renderer/ui/primitives';
export { SwitchField } from '@renderer/ui/blocks';
export { useSlideIn } from '@renderer/ui/components';
export { Textarea } from '@renderer/ui/primitives';
export { TextLink } from '@renderer/ui/primitives';
export { TimelineChart, type TimelinePoint } from '@renderer/ui/components';
export { type RichTooltip, Tooltip } from '@renderer/ui/primitives';
export {
  BranchChevron,
  ownNode,
  Tree,
  type TreeReveal,
  TreeHeading,
  TreeRow,
  type TreeRowContext,
} from '@renderer/ui/blocks';
export { ViewPanel, ViewPanelBody, ViewTabs, type ViewTabsOption } from '@renderer/ui/blocks';
export { heldAcrossRail } from '@renderer/lib/railCrossing';
export type { Held, PanelExtent } from '@renderer/lib/railCrossing';
