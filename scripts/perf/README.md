# Perf measurement

`pnpm perf <command>` measures a Dash instance of its own, beside yours, over CDP (`scripts/cdp/client.mjs`), on what smoke's instance runs on too (`scripts/instance/`: ports, processes, stubs, the database seed, the flag parser). Each command runs fixed page scripts (`page/*.js`) with JSON arguments and never takes code to evaluate, so any agent can run it. macOS and Linux (the fixture's stubs are bash). Like smoke, run it from a worktree while your dev Dash runs `electron .` from the main checkout: `perf up` compiles main into the checkout's `dist/main`, which a running dev Dash still loads modules from lazily, and its Vite shares the checkout's `node_modules/.vite`.

## Method

- **A production renderer.** Measure with `perf up --prod` (the default): `vite build --minify false`, served by `vite preview` at the dev URL, so main is the same and profiles stay readable. Dev React and `StrictMode` cost 2–2.5× on the same work; `--dev` shows that cost.
- **phys_footprint, not RSS.** `perf footprint` reads macOS's `footprint` (Activity Monitor's Memory). RSS counts shared pages in every process and overstates; it's the fallback elsewhere, and the output says so.
- **A quiet machine, the same load for before and after.** Every command prints `uptime`'s load averages beside its numbers. Compare only runs under similar load, repeat them, and treat absolute times as ±15%; ratios hold better.
- **Before and after on one fixture.** `perf down`, change the code, `perf up --dir <same>`: the fixture stays, main is recompiled and the renderer rebuilt.

## The fixture

`perf up` builds it once in `<dir>/fixture` (`fixture.mjs`, on the stubs and seed in `scripts/instance/fixture.mjs`): 8 projects (`--projects <n>`; a reused fixture keeps its count), each a `git clone --shared` of this repo's main, so trees, branches and diffs are real, with three files edited; one task per project, bound to a stub job. While `<dir>/fixture/busy` exists, every attached stub streams a spinner and a line every 300 ms, like a working agent. Task numbers are the projects' (`proj-3`'s task is 3).

## Commands

All but `up` take `--dir <d>`, the folder `perf up` used; `<d>/perf.json` holds the ports and pids. `pnpm perf` alone prints the usage.

- `pnpm perf up [--prod | --dev] [--dir <d>] [--projects 8] [--inspect]`: builds the fixture (in a temporary folder without `--dir`), compiles main, starts Vite and Electron on free ports, detached, and unfolds the sidebar's projects. `--inspect` opens main's inspector for `perf profile --main`.
- `pnpm perf switch --dir <d> --pairs 3,4 [3,2 …] [--runs 2] [--open 2:README.md …]`: for each pair `a,b`, selects `a`, then clicks `b`, `a`, … `--runs` times each way, 1.8 s apart. Per switch: ms to the first frame, and the renderer's, GPU's and browser main's busy ms (longest task) in the 1.2 s after the click; then the median per direction. `--open task:file` opens a file in that task first, so it shows expanded. Keeps the trace in `<d>/traces/` for DevTools' Performance panel.
- `pnpm perf profile --dir <d> --pairs … [--main] [--top 25] [--callers <regex>]`: a CPU profile of the renderer (or main) over the same switches: the top frames by self time, by script and inclusive, and with `--callers` the stacks (six script frames) leading to the matching frames. Keeps the `.cpuprofile`.
- `pnpm perf type --dir <d> [--keys 40]`: key press to presented frame (EventLatency), p50, p90 and max, 120 ms apart, in a bare `<input>` and then in the active task's terminal. `touch <d>/fixture/busy` first to measure it with every agent streaming.
- `pnpm perf footprint --dir <d>`: memory per process kind (main, renderer, GPU, utilities, programs main runs) and the attached stub clients, with the window rendering as if in front, covered or not: it holds a CDP session, which makes a hidden window render, lets the GPU settle for 3 s and prints, of 5 passes 1 s apart, the one with the median total, so neither the spike as the window starts to render nor what an earlier command's session left behind counts. The GPU still reads about 25 MB apart between runs as it trims and regrows an idle window's buffers; compare repeated runs.
- `pnpm perf down --dir <d>`: quits the instance (Browser.close, so Dash's before-quit runs) and its Vite, and kills what is left of their process groups. The fixture stays.
