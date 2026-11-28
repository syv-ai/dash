// The renderer's one door to what lies outside it: main (IPC), and from P5
// timers and storage. Features, stores and ui import from here, not from the
// files beside it.
export { createBus } from './bus';
export type { BusOptions, EventBus, Unsubscribe } from './bus';
export { bus, installElectronApiStub, ipc, IpcFailure, unwrap } from './ipc';
export type { ElectronAPI } from './ipc';
export { clock } from './clock';
export type { Clock, EveryOptions } from './clock';
export { createMemoryStorage, fanOutStorage, storage } from './storage';
export type { FanOutField, StorageKey, StorageLike } from './storage';
export { createGeneration, isAbortError, singleFlight } from './flight';
export type { Generation, SingleFlight, Token } from './flight';
export { createResource } from './resource';
export type { Loaded, Resource, ResourceOptions, ResourceState, ShownState } from './resource';
export { createWatch } from './watch';
export type { Release, Watch, WatchOptions } from './watch';
export { useNow, useResource, useWatch } from './react';
export { platformModule, runInit } from './module';
export type { InitScope, StoreModule, Teardown } from './module';
export { reportError } from '../lib/telemetry';
