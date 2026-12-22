# Renderer

`lib/` is pure helpers (no React), `platform/` the way out to main, timers and storage, `ui/` the design system, `state/<store>/` the stores more than one feature reads, `features/<f>/` one folder per feature, and `app/` the shell and boot. An `index.ts` outside `ui/` (a feature's, a store's, `platform/`'s) is Node-safe: it reaches no `.tsx`. The ui barrels are exempt.

**Stores own side effects.** Subscriptions, timers, first loads and IPC events go in a `StoreModule`, not in a component. `platform/module.ts` holds the `init` contract; read it before writing one. `app/boot.ts` runs every module's `init` once, in `BOOT_ORDER`, before React renders.

What to reach for (from `@renderer/platform` unless noted):

- A call to main: `request('<channel>', …)`, the data or a thrown `IpcFailure`; `ipc().invoke('<channel>', …)` where the caller reads the `IpcResponse` itself (typed `InvokeResponse<'<channel>'>`), `ipc().send('<channel>', …)` for one main doesn't answer. A new channel is declared on main's side first (`src/main/CLAUDE.md`).
- An event from main: `bus.on(channel, handler)`.
- Data read from main, keyed: `createResource`, read in a component with `useResource`.
- Something main runs while a view is open (a file watch, a live mode): `createWatch`, held with `useWatch`.
- A repeating tick or the time: `clock`, or `useNow` in a component.
- A saved value: `storage` with a `StorageKey`.
- An element's size: `useMeasure` or `useOnResize` from `@renderer/ui/hooks`.

How to:

- **Add a feature**: make `features/<name>/` and put it in `FEATURE_TIERS` (`scripts/guard/layers.cjs`), in a tier after every feature it imports. Put its zustand store and its `StoreModule` in `store.ts`, or the store in `<name>Store.ts` and the module in `module.ts` (`features/memory/store.ts` and `features/git/module.ts` show both). Export the module from `index.ts`, or from `browser.ts` if it reaches browser-only code or a view. Add it to `BOOT_ORDER` in `app/boot.ts`, below every module in its `after`. `app/__tests__/boot.test.ts` pins the list of names, so update that too; the smoke run reads the order from the page (`__dashBootOrder`).
- **Add an IPC event** (main → renderer): add the channel on main's side first (`src/main/CLAUDE.md`). Then subscribe in a module's `init` with `add(bus.on('<channel>', handler))`, and have the handler update the store or invalidate a resource. A component reads the store. A stream that lives as long as one view (a scaffold's terminal output) is subscribed where that view is set up.
- **Fetch**: use a resource, not an effect. Declare `createResource({ name, key, fetch })` beside the feature's store (`features/git/resources.ts`), with `fetch` as `(key) => request('<channel>', …)`. A component reads it with `useResource(resource, key)`. Pass `keepPrevious: true` only where the old key's data is harmless to show while the new key loads (file content), not where it would be acted on. A store or module refreshes a resource with `invalidate`, or writes event data into it with `set`.
- **Test a hook or a component**: tests run in plain Node; a file that needs a DOM opts in with `// @vitest-environment happy-dom` as its first line and uses `@testing-library/react`, which unmounts after each test by itself. happy-dom lays nothing out: every size is 0 unless the test gives one, and its `ResizeObserver` never reports, so a test can't wait on a callback one drives.
