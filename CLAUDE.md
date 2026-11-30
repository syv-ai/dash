# CLAUDE.md

Electron app that runs Claude Code across projects, each task in its own git worktree. Renderer hot-reloads; main-process changes need a restart.

- **Native modules** (`better-sqlite3`, `node-pty`) must be built for Electron's Node ABI. `pnpm install` does it (postinstall runs `pnpm run rebuild`); run `pnpm run rebuild` yourself only if something else rebuilt them. Never bare `pnpm rebuild` or `npm rebuild`: those are the package managers' own commands, which build for plain Node and break dev and `pnpm test` (which runs vitest under Electron's Node).
- **Pre-commit hook** only checks (`scripts/hooks/preCommit.mjs`: prettier and eslint on the staged content, type-check and boundaries on the working tree); it never writes or stashes. Run `pnpm fix` (prettier and eslint --fix on your changed files) before committing.
- **Agent hook**: after each Edit or Write, `.claude/settings.json` runs `scripts/guard/claude-hook.sh`. It checks the edited file's imports with dependency-cruiser and its code with the guarded eslint rules (`guard/*`, `platform/only`, `bridge/method-value`). That takes about a second. It says nothing when the file is clean. A violation comes back to you with its rule name. The hook checks the tree the file is in, so a worktree is checked against itself.
- **Data folders**: a dev run (unpackaged) uses `~/Library/Application Support/Dash-dev/`, the installed app `~/Library/Application Support/Dash/` (`app.db` there). A fresh dev folder starts with an empty DB; for real data, copy it over with `sqlite3 <Dash>/app.db ".backup '<Dash-dev>/app.db'"` (WAL mode: a plain `cp` while Dash runs can miss writes). The ADO connections (organization and PAT per project) live in `config.json` beside `app.db`, not in it: `cp <Dash>/config.json <Dash-dev>/`, or re-enter them in Project settings (the PAT is safeStorage-encrypted and may not decrypt under the dev build, which reads as no connection). A second dev instance beside the first: set `DASH_USER_DATA_DIR` (its own data dir) and `DASH_DEV_URL` (its Vite port).
- **Smoke run** (macOS/Linux): `pnpm smoke --fresh` builds a throwaway fixture (two git projects, a task in each, a Claude Code stub), runs its own Vite and Electron beside your Dash, checks the UI over CDP and cleans up; `pnpm smoke:fixture <dir>` runs the same on a fixture in `<dir>` until Ctrl-C, for `pnpm smoke --port <its CDP port>` (usage in `scripts/smoke/cdp.mjs`).
- **Path aliases**: `@main/*`, `@renderer/*` and `@shared/*` mean `src/main`, `src/renderer` and `src/shared` in every config (both tsconfigs, vite, vitest); there is no `@/`. Main's `entry.ts` rewrites `@shared/*` → `dist/main/shared/*` and `@main/*` → `dist/main/main/*` at runtime (`aliasResolve.ts`). The renderer never imports `@main/*`; the alias exists so the boundary check can name the import.
- **Styling**: read `docs/styling.md` before any UI or styling change; it holds the rules and the logged exceptions, and lint flags raw colours, arbitrary values, inline styles, raw form elements and ad-hoc motion. The essentials: role tokens in `src/renderer/index.css` are the source of truth (`ground`, `well`, `raised`, `line`, `ink`–`ink-3`, …; `ink-4` is reserved, see the doc); there are no shadcn colour names. Colour means agent state only (`state-*`); `warn` and `focus` are roles, not state; everything else is neutral but for the nine exceptions logged in `docs/styling.md`. Text that names something takes a type role (`type-title`, `type-heading`, `type-subheading`, `type-label`, `type-body`, `type-caption`), never hand-assembled size/weight/ink or a colour beside one. One font family (system sans, paths, shas and counts included); `font-mono` only where the text is code. Motion is calm: `duration-quick` only for direct manipulation, `duration-calm` for most movement, `duration-slow` for panels; curves `ease-settle`/`ease-calm`; every motion skips under reduced motion. Join classes with `cn()`.
- **UI layers** (`src/renderer/ui/`, enforced by `pnpm lint`): `primitives/` are Dash's wrappers on Radix (the `radix-ui` package) and the shadcn registry (kebab-case, one per registry name; the only place for a raw `<button>`/`<input>`/`<select>`/`<textarea>`/`<a>` or a Radix import; a widget Radix has is built on Radix, with Dash's tokens, motion and API); `components/` are built from primitives only, one file per component, never from another component; `blocks/` compose components and primitives, as do feature views; `hooks/` are the React/DOM hooks. Import each through its index (`@renderer/ui/primitives`, `/components`, `/blocks`, `/hooks`). A thing with one feature's noun in its name lives in that feature. New primitive: `pnpm dlx shadcn@latest add <name>`, then rewrite it into Dash's wrapper. `@shadcn/lint` flags arbitrary values, raw colours, inline styles and restyling outside `ui/primitives/`.
- **Comments** say why the code can't (a decision ID, a race, a platform or library quirk, an ordering constraint) or are an exported symbol's one-line JSDoc; never restate the code, a prop's name, history or this file.
- **Task sidebar states** (use these names in code): _collapsed_ — a rail (`TaskRail`: the limits, ahead/behind, the change count; the rest stays mounted out of sight), only via "Hide task sidebar" or ⌘⌥B; a click on the rail shows it narrow (the change count on Files, ahead/behind on History, a limit only has its tooltip); _narrow_ — one column, no editor pane (Files — changed only or all files — or History); _expanded_ — editor pane(s) beside the tree/list column, which folds ("Hide files" or a drag) to the same `TaskRail`, never to nothing (`useTreePanel`, `RAIL_PX` in `ui/components/Rail`, which the app sidebar's rail shares). Opening a file expands; double-clicking the active view toggles narrow ⇄ expanded (a single click on it does nothing); each mode (normal, review) keeps its own expanded list-column width (`features/inspector/inspectorWidths.ts`).
- **Release notes**: a change users see adds a line to `release-notes/unreleased.md` in the same change, in its format.
- **Reviews** (of your own work too) apply `docs/review-standards.md`.
- **Zustand**: a selector returning a derived array/object needs `useShallow`, or it re-renders forever.

## Modules

`src/shared/` holds pure code both processes run, and `shared/ipc/` holds the IPC contract (types only). `src/main/` is covered in `src/main/CLAUDE.md`. `src/renderer/` has `lib/` (pure, no React), `platform/` (the one door to main, timers and storage), `ui/` (hooks → primitives → components → blocks), `state/<store>/` (stores more than one feature reads), `features/<f>/` and `app/` (the shell and boot). How to add to it is in `src/renderer/CLAUDE.md`. Another module is imported only through its surface: `index.ts` (Node-safe, so it re-exports no `.tsx`), `views.ts` (its components) or `browser.ts` (browser-only code that isn't a component).

What each layer may import besides itself. When this table and `scripts/guard/layers.cjs` differ, `layers.cjs` is right.

| layer                            | may import                                                                                                                    |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `shared`                         | npm only: no `electron`, no Node built-ins                                                                                    |
| `shared/ipc`                     | `shared`                                                                                                                      |
| `main/utils`                     | `shared`, `shared/ipc`                                                                                                        |
| `main/claudeContract`, `main/db` | `main/utils`, `shared`                                                                                                        |
| `main/services/<pkg>`            | a lower package's index (order in `src/main/CLAUDE.md`), the db index, `claudeContract`, `main/utils`, `shared`, `shared/ipc` |
| `main/lsp`                       | the telemetry index, `main/utils`, `shared`                                                                                   |
| `main/wizard`                    | service and db indexes, `main/utils`, `shared`                                                                                |
| `main/control`                   | service indexes type-only (values only through `control/capabilities/appDeps.ts`), `main/utils`, `shared`                     |
| `main/ipc`                       | service, db, lsp and wizard indexes, `main/utils`, `shared`, `shared/ipc`                                                     |
| `src/main/*.ts`                  | every main module's index, `main/utils`, `shared`, `shared/ipc`                                                               |
| `main/preload.ts`, `src/types`   | `shared`, `shared/ipc`, type-only                                                                                             |
| `renderer/lib`                   | `shared`                                                                                                                      |
| `renderer/platform`              | `lib`, `shared`, `shared/ipc`                                                                                                 |
| `ui/hooks`                       | `lib`                                                                                                                         |
| `ui/primitives`                  | `ui/hooks`, `lib`                                                                                                             |
| `ui/components`                  | the primitives and hooks indexes, `lib`; never another component                                                              |
| `ui/blocks`                      | the components, primitives and hooks indexes, `lib`, `shared` type-only                                                       |
| `state/<store>`                  | a lower store's index (`settings` → `projects` → `ui` → `runtime`), the platform index, `lib`, `shared`                       |
| `features/<f>`                   | the surface of a feature to its left, the state, ui, platform and lib indexes, `shared`                                       |
| `renderer/app`, `renderer/*`     | every renderer index, `shared`                                                                                                |

The renderer never imports `src/main`, production code never imports a test, and there are no import cycles, not even type-only ones. Feature order, lowest first: `ide` → `terminal`, `files`, `memory`, `usage`, `claudeUpdate`, `control`, `ports` → `agent`, `systemHealth` → `editor` → `comments` → `git` → `review` → `tasks` → `projects` → `inspector`, `sidebar`, `notifications`, `settings`.

**Stores own side effects.** Subscriptions, timers, first loads and IPC events go in a store's `StoreModule`, not in a component. A React effect is allowed only in `ui/primitives`, `ui/components`, `ui/hooks`, `platform/react.ts`, `features/terminal/engine/useXtermHost.ts` and `features/editor/binding/useEditorBinding.ts` (`SANCTIONED_EFFECT_FILES` in `scripts/guard/selectors.mjs`).

The `StoreModule` contract (`platform/module.ts`; `app/boot.ts` runs every `init` once, in `BOOT_ORDER`, before React renders):

1. `init({ add })` is synchronous. It subscribes and starts first loads without awaiting them.
2. Importing the module does nothing: no subscription, IPC call, timer or storage read at module level.
3. Each thing it starts registers its teardown with `add` right away.
4. It reads another store only if that store's module is in its `after`.
5. It doesn't assume React has rendered, and its first loads are idempotent across a reboot.
6. A store on zustand `persist` sets `skipHydration: true` and rehydrates in `init`. A throwing `init` is reported, and the rest still boot.

Primitives, all from `@renderer/platform` unless noted:

- `ipc()` and `unwrap`: the only way to `window.electronAPI`.
- `bus`: main's events. Subscribe with `bus.on`; `bus.emit` is for tests.
- `createResource` with `useResource`: keyed fetches where the latest wins.
- `createWatch` with `useWatch`: start and stop something in main, paired per key.
- `clock` with `useNow`: the only repeating timer.
- `storage` with a `StorageKey`: the only `localStorage`.
- `useMeasure` and `useOnResize` from `@renderer/ui/hooks`: one shared `ResizeObserver`.
