export { ClaudeCliGate } from './ClaudeCliGate';
export { RemoteControlModal } from './RemoteControlModal';
export { ShellDrawerWrapper, expandShellDrawer } from './ShellDrawerWrapper';
export { TerminalPane } from './TerminalPane';
// Browser-only: these load xterm, so they stay off the Node-safe index.
export { sessionRegistry } from './engine/SessionRegistry';
export { useKeptTerminals } from './engine/useKeptTerminals';
export { typeIntoTask } from './typeIntoTask';
