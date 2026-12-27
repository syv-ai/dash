// Browser-only, no component: xterm's registry and what drives a session through it.
export { sessionRegistry } from './engine/SessionRegistry';
export { setTaskTyper, typeIntoTask } from './typeIntoTask';
// The module holds xterm's registry, so it cannot go on the Node-safe index.
export { terminalModule } from './module';
