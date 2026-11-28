// Browser-only, no component: xterm's registry and what drives a session through it.
export { sessionRegistry } from './engine/SessionRegistry';
export { useKeptTerminals } from './engine/useKeptTerminals';
export { typeIntoTask } from './typeIntoTask';
// TODO(P8): the module holds xterm's registry, so it cannot go on the Node-safe index.
export { terminalModule } from './module';
