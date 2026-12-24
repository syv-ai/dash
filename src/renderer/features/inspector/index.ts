export {
  SIDEBAR_GUTTER_PX,
  defaultExpandedPct,
  loadInspectorWidths,
  saveInspectorWidth,
} from './inspectorWidths';
export { viewRowMinPx } from './viewRowFit';
export type { SidebarMotion } from './sidebarMotion';
export { setShellDrawerAnimating } from './shellDrawer';
export { SIDEBAR_PLACES } from './commands';
/** @internal Test seam: the default chords test reads every default. */
export { inspectorCommands } from './commands';
/** @internal Test seam: Go to… lists the views the sidebar on screen offers. */
export { viewHandlers, type ViewShell } from './commands';
