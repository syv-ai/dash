// The renderer's one door to what lies outside it: main (IPC), timers and
// storage. Features, stores and ui import from here, not from the
// files beside it.
export type { Unsubscribe } from './bus';
export { bus, installElectronApiStub, ipc, problemOf, request, snapshot, unwrap } from './ipc';
export type { ChannelPort, InvokeResponse, Problem } from './ipc';
export { clock } from './clock';
export { fanOutStorage, storage } from './storage';
export type { StorageKey } from './storage';
/** @internal Test seam: other modules' tests run on an in-memory storage. */
export { createMemoryStorage } from './storage';
/** @internal Test seam: the storage those tests hand the settings store. */
export type { StorageLike } from './storage';
export { createGeneration, isAbortError, singleFlight } from './flight';
export type { Generation, Token } from './flight';
export { keyedQueue, offerMine, writeStamps } from './writes';
export { createResource } from './resource';
export type { Loaded, Resource, ResourceState, ShownState } from './resource';
export { createWatch } from './watch';
export type { Release } from './watch';
export {
  SEARCH_SETTLE_MS,
  searchFailure,
  useMinuteClock,
  useNow,
  usePassed,
  useResource,
  useSearch,
  useSettled,
  useDailyReport,
  useSettledReport,
  useToastHost,
  useWatch,
} from './react';
export type { SearchState } from './react';
/** @internal Test seam: a search's placeholder rule is tested apart from React. */
export { searchState } from './react';
export { platformModule, runInit } from './module';
export { devMemoryEvent, devMemoryProbe } from './devMemory';
export type { InitScope, StoreModule, Teardown } from './module';
export { reportError } from './telemetry';
export { confirm, confirmQueue, confirmWith } from './confirm';
export type { ConfirmOptions } from './confirm';
export { setToastPolicy, toast } from './toast';
/** @internal Test seam: other modules' tests capture the toasts they raise. */
export { attachToastHost } from './toast';
export type { ToastCommand, ToastPolicy } from './toast';
export { NOTIFICATION_SOUNDS, SOUND_LABELS, playNotificationSound, playPeonSound } from './sounds';
export type { NotificationSound } from './sounds';
export { track } from './telemetry';
export {
  copyText,
  fileManagerName,
  pickFolder,
  revealInFolder,
  revealLabel,
  writeClipboard,
} from './fileActions';
export { anyOf, onSelect, shallowEqual } from './select';
export { spendClicks } from './clicks';
export { openLink, setLinkHandler, type LinkOptions } from './links';
