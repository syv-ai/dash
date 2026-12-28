export { mayCloseEditor } from './closeGuard';
export { useRangeCommits } from './data/useRangeCommits';
export { useEditors } from './editorsStore';
export type { EditorTarget } from './editorsStore';
export { useEditorTabs } from './editorTabsStore';
export { useListFold } from './listFoldStore';
export { EDITOR_DEFAULT_COLUMNS, editorWidthPx } from './editor/editorWidth';
export { useTreePanel } from './treePanel';
export { editorPaneId } from './paneIds';
export { editorKeptKeys } from './keptKeys';
export { editorModule } from './module';
export { onBuffer } from './buffers';
export { openFileAt, openTabAt, showEditor } from './openFileAt';
export { selectionLines } from './selectionLines';
export { repoListingKey } from './data/viewResources';
export { openFileLink } from './openFileLink';
export { pendingShow, putShownOnScreen } from './showFile';
export { activePath, showsPreview } from './tabs/editorLayout';
export type { EditorLayout, GroupIndex } from './tabs/editorLayout';
export type { CommitSummary, EditorView } from './types';
export { WORKING_VIEW } from './types';
export { runningDocument } from './editor/previewDocument';
export type { RailMarkSource } from './editor/railMarks';
export type {
  Compose,
  ComposeTarget,
  NoComment,
  EditorLayers,
  GroupSurface,
  LayerExtension,
  PaneBound,
  PaneLayers,
  PaneSurface,
} from './paneLayers';
export { onPart } from './binding/EditorController';
export type { BoundEditor, EditorExtension } from './binding/EditorController';
export { createSignal, useSignal } from './binding/signal';
export type { Signal } from './binding/signal';
export { createTrackedZones } from './binding/trackedZones';
export { isZoneStop, zoneStop } from './binding/zoneStops';
export { zoneStopKeys } from './binding/extensions/zoneStopKeys';
export type { Page, ZoneTarget } from './binding/trackedZones';
/** @internal Test seam: other features' binding tests run their extensions on a real controller. */
export { EditorController } from './binding/EditorController';
/** @internal Test seam: with it, the layer context those tests type their controller with. */
export type { LayerContext } from './paneLayers';
/** @internal Test seam: the default chords test reads every default. */
export { editorCommands } from './commands';
