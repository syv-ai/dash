// ui's public surface (D15): named re-exports only. A module outside ui
// imports a primitive from here (`@renderer/ui`), never from its file.
// Inside ui, files import each other by path.

export { Avatar } from '@renderer/ui/primitives';
export { Badge, BadgeButton, badgeVariants } from '@renderer/ui/primitives';
export { Banner, type BannerTone } from './Banner';
export { Button, buttonVariants } from '@renderer/ui/primitives';
export { Card } from '@renderer/ui/primitives';
export { CharColumn } from './CharColumn';
export { Checkbox } from '@renderer/ui/primitives';
export { CheckboxField } from './CheckboxField';
export { Code } from '@renderer/ui/primitives';
export {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@renderer/ui/primitives';
export { ConfirmHost } from './ConfirmHost';
export { ConfirmModal } from './ConfirmModal';
export {
  ContextMenu,
  type ContextMenuAction,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuItems,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from '@renderer/ui/primitives';
export { ClipboardWriteProvider, DetailItem, DetailList, DetailSection } from './DetailList';
export type { ClipboardWrite } from './DetailList';
export {
  Dialog,
  DialogBody,
  DialogFooter,
  DialogHeader,
  type NavDialogItem,
  NavDialogLayout,
} from './Dialog';
export { DisclosureButton } from './DisclosureButton';
export { Dot, type DotTone } from './Dot';
export { DrawerBar } from './DrawerBar';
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
export { EnvVarList } from './EnvVarList';
export { ErrorBoundary } from './ErrorBoundary';
export { Expandable } from './Expandable';
export { FavoriteStar } from './FavoriteStar';
export { Field, FormSection, NoteLine, SettingRow } from './Field';
export {
  folderSheet,
  folderStripBand,
  folderStripSlot,
  FolderTab,
  FolderTabIndicator,
  sheetSurface,
} from './FolderTab';
export { HeldFrame } from './HeldFrame';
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
export { HoverSwapSlot } from './HoverSwapSlot';
export { IconButton } from './IconButton';
export { InfoTip } from './InfoTip';
export { Input } from '@renderer/ui/primitives';
export { Kbd } from '@renderer/ui/primitives';
export { LEVEL_FIGURE, type LevelSize, LevelText } from './LevelText';
export { LineStats, lineStatsWidth } from './LineStats';
export { LIST_ROW_PX, ListRow } from './ListRow';
export { Markdown } from './Markdown';
export { Meter } from '@renderer/ui/primitives';
export { Modal, useModalClose } from '@renderer/ui/primitives';
export { MovableSlot, useMovable } from './Movable';
export { Notice } from '@renderer/ui/primitives';
export { Overlay } from './Overlay';
export { PathInput } from './PathInput';
export { PillTab, PillTabIndicator } from './PillTab';
export { Popover, PopoverArrow, PopoverContent, PopoverTrigger } from '@renderer/ui/primitives';
export { ProgressRing } from './ProgressRing';
export { Rail, RAIL_PX, RailItem } from './Rail';
export { RAIL_WIDTH_PX, railBar } from './railBar';
export { ReactionChip } from './ReactionChip';
export {
  EXPAND_EASE_MS,
  panelEaseMs,
  type PanelImperativeHandle,
  type PanelSize,
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
} from '@renderer/ui/primitives';
export { type RailSpanTone, type RailTick, ScrollRail } from './ScrollRail';
export { SearchableMultiSelect } from './SearchableMultiSelect';
export { Segmented } from './Segmented';
export { Select, type SelectOption, SelectTrigger } from '@renderer/ui/primitives';
export { Skeleton } from '@renderer/ui/primitives';
export { Slider } from '@renderer/ui/primitives';
export { type AgentState, StatusDot } from './StatusDot';
export { focusRing, menuItem, menuLabel, quietAtRest, toastBody } from '@renderer/ui/primitives';
export { nextSuggestion, SuggestionMenu } from './SuggestionMenu';
export { SwatchStrip } from './Swatch';
export { Switch } from '@renderer/ui/primitives';
export { SwitchField } from './SwitchField';
export { useSlideIn } from './tabMotion';
export { Textarea } from '@renderer/ui/primitives';
export { TextLink } from '@renderer/ui/primitives';
export { TimelineChart, type TimelinePoint } from './TimelineChart';
export { type RichTooltip, Tooltip } from '@renderer/ui/primitives';
export {
  BranchChevron,
  ownNode,
  Tree,
  type TreeReveal,
  TreeHeading,
  TreeRow,
  type TreeRowContext,
} from './Tree';
export { ViewPanel, ViewPanelBody, ViewTabs, type ViewTabsOption } from './ViewTabs';
export { CheckStateIcon } from './CheckStateIcon';
export {
  checkLook,
  ciPulse,
  ciText,
  prStateIcon,
  prStatusText,
  prStatusTint,
} from './prStatusColors';
export { heldAcrossRail } from '@renderer/lib/railCrossing';
export type { Held, PanelExtent } from '@renderer/lib/railCrossing';
