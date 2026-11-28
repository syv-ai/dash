// ui's public surface (D15): named re-exports only. A module outside ui
// imports a primitive from here (`@renderer/ui`), never from its file.
// Filled as callers move to it; P6 moves components/ui/ into this folder.

export { useDomEvent } from '../components/ui/hooks/useDomEvent';
export { useFlash } from '../components/ui/hooks/useFlash';
export { useLatest } from '../components/ui/hooks/useLatest';
export { useMeasure, useOnResize, type Size } from '../components/ui/hooks/useMeasure';
export { observeSize } from '../components/ui/hooks/observeSize';
export { useTruncated } from '../components/ui/hooks/useTruncated';
export { Overlay } from '../components/ui/Overlay';
export { Button } from '../components/ui/Button';
export { IconButton } from '../components/ui/IconButton';
export { Input } from '../components/ui/Input';
export { ListRow } from '../components/ui/ListRow';
export { DisclosureButton } from '../components/ui/DisclosureButton';
export { Badge } from '../components/ui/Badge';
export { Banner } from '../components/ui/Banner';
export { DrawerBar } from '../components/ui/DrawerBar';
export { Tooltip } from '../components/ui/Tooltip';
export { LineStats } from '../components/ui/LineStats';
export { TextLink } from '../components/ui/TextLink';
export {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuSeparator,
} from '../components/ui/DropdownMenu';
export { ViewPanel, ViewTabs, type ViewTabsOption } from '../components/ui/ViewTabs';
export { toast } from '../components/ui/toast';
export { confirm } from '../components/ui/ConfirmHost';
export {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItems,
  ContextMenuTrigger,
} from '../components/ui/ContextMenu';
export { DetailSection, DetailItem, DetailList } from '../components/ui/DetailList';
export { EmptyState } from '../components/ui/EmptyState';
export { Notice } from '../components/ui/Notice';
export { Code } from '../components/ui/Code';
export { FormSection, SettingRow, Field } from '../components/ui/Field';
export { EnvVarList } from '../components/ui/EnvVarList';
export { Segmented } from '../components/ui/Segmented';
export { Select, type SelectOption } from '../components/ui/Select';
export { Textarea } from '../components/ui/Textarea';
export { SwitchField } from '../components/ui/SwitchField';
export { Kbd } from '../components/ui/Kbd';
export { PillTab, PillTabIndicator } from '../components/ui/PillTab';
export { useSlideIn } from '../components/ui/tabMotion';
export { stepTab, useWheelTabSwitch } from '../components/ui/useWheelTabSwitch';
export {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '../components/ui/Command';
export { ConfirmModal } from '../components/ui/ConfirmModal';
export { CountBadge } from '../components/ui/CountBadge';
export { Meter } from '../components/ui/Meter';
export { ProgressRing } from '../components/ui/ProgressRing';
export { Skeleton } from '../components/ui/Skeleton';
export { ScrollRail, type RailSpanTone, type RailTick } from '../components/ui/ScrollRail';
export { PanelHeader } from '../components/ui/PanelHeader';
export { Popover, PopoverContent, PopoverTrigger } from '../components/ui/Popover';
export { Dialog, DialogBody, DialogFooter, DialogHeader } from '../components/ui/Dialog';
export { Slider } from '../components/ui/Slider';
export { StatusDot, type AgentState } from '../components/ui/StatusDot';
export { Switch } from '../components/ui/Switch';
export { Toaster } from '../components/ui/Toaster';
