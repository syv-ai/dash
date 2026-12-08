// Browser-only, no component: Monaco, its opener and models and the workspace
// over them, and the page a pane's bindings measure in.
export { browserPage } from './binding/browserPage';
export { anyDirty, isDirty, onWorkingModel, subscribeDirty, workingPathIn } from './models';
export { closeEditorTabs } from './closeTabs';
export { useEditorWorkspace } from './useEditorWorkspace';
export type { EditorWorkspace } from './useEditorWorkspace';
export { connectWorkspaceHost, editorWorkspace, editorWorkspaceModule } from './workspace';
export { editorOpener } from './linkOpener';
export { monaco } from './monaco-workers';
