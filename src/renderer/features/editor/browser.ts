// Browser-only, no component: Monaco's models and the workspace over them,
// and the page a pane's bindings measure in.
export { browserPage } from './binding/browserPage';
export {
  anyDirtyUnder,
  dirtyVersion,
  isDirty,
  onWorkingModel,
  subscribeDirty,
  workingPathIn,
} from './models';
export { useEditorWorkspace } from './useEditorWorkspace';
export type { EditorWorkspace } from './useEditorWorkspace';
export { connectWorkspaceHost, editorWorkspace, editorWorkspaceModule } from './workspace';
export type { WorkspaceHost } from './workspace';
