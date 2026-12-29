# Keyboard

Every shortcut in Dash is a **command**: an id (`git.stageAll`), a label, a
category, a default chord per platform and where it applies. One registry
holds them (`src/renderer/state/keyboard/`), and one listener on the window
decides who gets each key (`resolveKey` in `state/keyboard/resolve.ts`).
Settings → Keybindings lists the registry; the user's changes are stored by
command id, and only the ones they changed.

## Adding a command

- The feature that owns the action declares it in its `commands.ts` and
  registers the list in its own store module's `init`
  (`add(commands.register(list))`, with `'keyboard'` in its `after`). The
  shell's own commands (panels, Escape, the terminal) are `app/commands.ts`'.
- `keywords` are words the palette finds it by that its label and category
  don't say (Settings: Usage, by "limits").
- `run` does the action; `enabled` says when there is nothing to act on (no
  git, no such task). An inert command leaves the key alone, so it still
  reaches the focused element.
- A command without `run` is answered by the focused **pane**: a region that
  holds focus registers with `usePane` and offers handlers by command id. That
  is how one chord means "close the editor tab" in the editor and nothing in
  the agent terminal.
- `panes` lists the pane kinds it applies in; absent, it applies anywhere.
- Components read a command's chord with `useChord(id)`, or its keycaps for a
  tooltip with `useChordKeys(id)`; code reads them at the key with
  `chordsOf(id)`. Every control that does what a command does shows its chord
  in its tooltip. Never write a chord by hand in a view
  (`state/keyboard/__tests__/chordSources.test.ts` checks titles and
  shortcuts under `features/`).
- `app/__tests__/defaultChords.test.ts` checks every default on every
  platform.

## Frames

A key pressed in a frame (a live page in a conversation, a file's preview) goes to
the frame's document alone, so the window's listener never hears of it. Main sees
each press first (`before-input-event`, `src/main/utils/frameKeys.ts`) and hands the
window the chords that are Dash's there; `state/keyboard/frameKeys.ts` says which, as
the keyboard goes into the frame, and presses them again beside the frame, where the one
listener decides as for any key. Dash has the keyboard while the chord is held, as Chromium
tells nobody of its keys let go otherwise, and the page gets it back after.
Its last click is used up first (`spendClicks`), or it could take the keyboard back from what the
chord opened; so the field that had it takes it again only at the next key (`RUNNING_HEAD`,
`previewDocument.ts`).

- A page the person has gone from, by a press beside it, Tab or Dash moving the focus, can't take
  the keyboard back while it is in sight either: its click is used up as it is left, and one
  that asked just before gives the keyboard back (`guardKeyboard`, `state/keyboard/frameFocus.ts`).
  Another press in it gives it the keyboard, as does Dash.
- The page can't trigger one: only a person's real press comes this way, never an event a
  script makes, and the page isn't told of a chord that was taken.
- A frame counts as a text field, as nothing outside can tell what is focused in it: bare
  Ctrl chords and AltGr's characters stay the page's, and so does Escape, which it may use.
  F6 and the other chords lead out of it.
- Main can't ask at the press whether a command is inert, so a chord whose command has nothing
  to do is taken from the page all the same.
- Holding the reveal key alone shows no shortcuts while the keyboard is in a frame.

## Lists

Every list takes the same keys: the file trees, Changes, History, the PRs,
the issues, Threads, the commit graph and the app sidebar's projects and tasks. The
grammar has one owner, `lib/treeNav.ts` (`treeKey`), applied by
`useRovingList` (`ui/hooks`), which `Tree` (`ui/blocks`) is built on. A new
list uses `Tree` or `useRovingList` and says what its rows show and open;
it never handles a key of its own. Settings → Keybindings lists the grammar
from `LIST_KEYS` beside `treeKey`, whose test checks each listed key acts.

| Key             | Does                                                                                                                                                    |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ↑ ↓             | move the cursor                                                                                                                                         |
| Home / End      | first / last row                                                                                                                                        |
| → / ←           | open / close a branch, or step into / out of it (where something opens)                                                                                 |
| Space           | show the row without leaving the list: a file's preview, a commit's diff; on a branch, open or close it; on the file the preview already shows, hide it |
| Enter           | open the row and move focus into what opened (a file pinned in the editor, a PR in review mode); on a branch, open or close it                          |
| Escape          | close what is open (a hover, suggest, find); with nothing open, back to the row that opened it (`app.back`)                                             |
| Typing          | jump to the next row whose name starts with what was typed (a pause of 700 ms starts again)                                                             |
| ⌘↵ / Ctrl+Enter | the row's action (`list.act`): stage or unstage a file in Files; in review mode, mark it viewed                                                         |
| ⌘F / Ctrl+F     | the task sidebar view's search box (`list.search`), its text selected                                                                                   |

- A row's own controls (a Stage button, a link inside it) keep their keys: a
  key counts as the list's only on the row itself.
- A list with nothing to show opens on Space.
- ⌘F is a pane command of the sidebar's list, answered by the view on screen
  (Files, History, Agent's scratchpad and memory, Issues, PRs) while it shows its
  search box (`useListSearch`, `state/keyboard`). In the box, Escape clears
  the text, and with none goes to the list's row, as ↓ and Enter do; Home and
  End stay the caret's, and a key ending an IME composition is the IME's. The
  results are the view's own rows, so the list's keys hold there. The box is
  never the pane's cursor (`CURSOR_SKIP`): coming back to the list lands on
  its row. No global chord: the terminal keeps ⌘F for its own find.
- ⌘↵ is a pane command: the sidebar's list pane answers it through the list
  whose row holds the cursor (`useCursorHandlers`), so it is inert where no
  row has an action, and in a text field it stays the field's (Commit).
- The PRs list has no overview outside review mode, which checks the PR
  out; Space on a PR shows its description inside its card instead, and on
  History's PR row in its hover card.
- The Issues list (GitHub issues or Azure DevOps work items) opens nothing beside it:
  Space, Enter and a press each show or hide an item's text and comments
  inside its card; its actions are in its card's menu.
- A thread on a line is somewhere to go and a card that folds: Space shows
  its place, Enter keeps its file open there and goes in, → and ← fold its
  card. A thread with no line only folds.
- A session shown as a conversation keeps the agent terminal's place and chord.
  In its message box Enter sends, Shift+Enter starts a line, Escape stops the
  turn while one runs, and Shift+Tab goes to the next permission mode, as in
  Claude Code. ↑ on its first row, wrapped rows counted, goes back through what was sent in
  the task's folder (this session's first, `recall`) and ↓ on its last comes forward, down to
  the unsent message; while messages are queued ↑ takes those back instead. ↓ in an empty box
  goes to what runs under it and its artifacts (`SessionStrip`, one list): Enter opens a row, an artifact's its menu, and
  ↑ on the first or Escape goes back to the box. An open `/` or `@` list has ↑↓, Tab, Enter and Escape first
  (`useSuggestionField`), as in Claude Code: Tab fills in the highlighted row, or the
  first; Enter runs the command highlighted for the `/` that opens the message, arguments
  or not. Any other list (`@`, a `/` further on, a `/` that finds nothing by name)
  highlights no row until ↓ or ↑ does, and until then Enter sends what is typed. What Claude Code asks takes the box's place and the keyboard
  with it (`KeyArea`): ↑↓, Home and End move among the options from the one chosen now
  and Enter picks that one; in a list of nine or fewer an option's key picks it too. A
  letter the panel names (`r` to refresh) is pressed for the option the keyboard is on, and a
  Ctrl key it names (Ctrl+A in `/resume`) from anywhere in the panel, its search too, where it
  goes before the field's own.
  Tab and Shift+Tab go round a panel's tabs from anywhere in it, so they move no focus there.
  ← and → show the next tab, or are the panel's where it has a slider; ← also leaves a menu
  that goes back. ↑ on the first option goes to the search, and from there to the tabs
  (`PanelTabs`); ↓ comes back down the same way. Where the list can be searched `/` goes to
  its field, Enter or ↓ from there to what it found, and Escape clears it, then returns to the
  options; a list with no key for its search (`/resume`) is searched by typing a letter too. A menu that can copy a link has a row of Dash's own that opens it, on `o`. Escape on the
  options closes the panel or goes back, as its button says (in the note it
  goes back to the options first), and a panel that is worked by its keys or unknown passes on
  every key and letter as it is pressed (`KeyedPanel`). No key answers until none was pressed for 600 ms
  (`useSettledKeys`), so what was being typed can't.
- `/help` shows the box's own shortcuts in its place (`Help`), until Escape or its Close.
- The side chat `/btw` opens takes the box's place too (`SideChat`): Enter asks, Shift+Enter
  starts a line, and Escape stops an answer that is being written, or else closes the chat.
- The conversation above it is a stop of its own in the Tab order: the arrows, Page Up, Page
  Down, Home, End and Space scroll it. It follows what is added until it is scrolled up,
  and again from its end, which its button goes to, giving the keyboard to the message box.
- A main task in the app sidebar is the same: Space and Enter are the task's,
  → and ← fold the tasks under it.
- Focus never rests on <body>: when what held it leaves the page (a PR's row
  as review mode takes the list), it goes to the task's last pane once that
  can take it, else the agent terminal.

## Showing the shortcuts on screen

Hold ⌥ alone (Ctrl on Windows and Linux) and every control on screen that has
a shortcut shows it, as keycaps just below it; let go and they go.

- Ctrl off macOS: Alt alone opens the window's menu bar there, and AltGr is
  reported as Ctrl+Alt.
- They show after 350 ms of the key held alone, so the first key of a chord
  (⌥F9, Ctrl+Tab, Ctrl+Shift+P) never flashes them. Any other key, a press
  or the window losing focus hides them until the key is let go
  (`holdStep`, `state/keyboard/reveal.ts`).
- A control shows its shortcut there because its tooltip does: a `Tooltip`
  whose card has a `shortcut` registers its trigger
  (`ui/primitives/shortcut-hints.tsx`). So the rule above, "every control
  that does what a command does shows its chord in its tooltip", is all a
  control needs; nothing else is declared.
- Only what a press would reach now shows one (`hintPlace`): not greyed
  out, inert, hidden (a row's hover actions), scrolled away or covered; with
  a dialog, menu or popover open, only the controls inside it.
- Neighbours on one line move apart so no two overlap (`spreadHints`), and
  the hints sit in a layer above the page, so no overflow cuts them and
  nothing moves.

## Few chords, popovers of actions

Dash keeps a few simple ⌘ chords that open a box of actions (the palette, Go
to…) rather than one chord per action, and uses no ⌘⌥ chord by default but
one: ⌘⌥B (Ctrl+Alt+B) shows or hides the task sidebar, as ⌘B does the app
sidebar. Monaco's own commands don't constrain Dash's chords. Every command
without a chord is still in the palette (`>`), and Settings can bind one.

## Go to…

| Key                                            | Does                              |
| ---------------------------------------------- | --------------------------------- |
| ⌘E (Ctrl+Shift+E; Ctrl+E outside the terminal) | a box of the active task's places |

- It always lists Terminal, Editor, Notes, Overview, Files, Changes, Threads,
  History, Agent, Issues, PRs, Details and Shell, each with the plain letter that picks it
  (↑↓ and Enter too). A place with nothing to act on now is greyed (Notes
  with none in the view on screen; Overview and Threads out of review mode;
  Changes without Files' switch: no git, or
  review mode; Agent and Issues in review mode; Issues off GitHub and Azure
  DevOps; PRs while the branch has none; History, Agent, Issues or PRs whose tab the
  person hides; Editor with no file open): ↑↓ pass it, and its letter shakes the row (under reduced motion
  it only stays greyed) and leaves the box open.
- With Settings → Appearance → Agent as Context on, Agent is listed as
  Context, picked with X; its command stays `view.agent`.
- N turns the box to the notes of the view on screen, the ones ⌥F9 steps
  through and in its order (`scopeNotes`, `features/comments/notesOnScreen.ts`):
  each its text's first line over its file and line, a comment's icon apart
  from a note's, a sent one dimmed. ↑↓ move (no filter: the box stays one
  shape); Enter opens the note's file on its lines, keys in the code, with
  its ⌘. menu open. Escape there goes back to the places, on Notes. The
  palette's Go to note… opens the box on its notes (`notes.goTo`).
- Each place is a command that shows and focuses it (`pane.agent`,
  `editor.focus`, the `view.*` commands, `pane.shell`): a place is available
  while its command is active from the pane the box opened from (`goToRows`,
  `features/palette/goToPlaces.ts`), and a pick runs one as the palette does,
  once focus is back. A view shows a collapsed sidebar narrow, never expanded.
- Escape (from the places) or the chord again closes it, and focus goes back where it was. With
  nowhere to go (no task on screen) the chord leaves the key alone.

## Notes

| Key                      | Does                                                       |
| ------------------------ | ---------------------------------------------------------- |
| ⌘. (Ctrl+.), in the code | a note on the cursor's lines, or the menu of the one there |
| ⌥F9 / ⌥⇧F9               | next / previous note (in a PR view, thread or draft)       |
| no default chord         | Note on this file (`note.file`): a note on the whole file  |

- No note on the lines: the composer opens there with focus in it. Shift+Tab
  switches note ⇄ comment where comments can be written; ⌘↵ saves, ⌘⇧↵ saves
  and types the note into the agent's prompt (focus goes there, for its
  Enter; on a comment it saves); Escape cancels. A save or a cancel gives the
  keys back to the code, where the cursor was. ⌘. anywhere while a composer
  is open (a fresh one or an edit) goes back to it and opens nothing new, so
  nothing typed is lost.
- Note on this file (the editor header's button, the right-click menu's Add
  note / comment on file, or the command) opens the composer above line 1,
  named File; it saves, cancels and sends as on lines. Its bubble has no
  tail or gutter icon; ↑ from line 1 stops on it (after a bubble on line 1),
  and Enter or ⌘. there opens its menu. ⌥F9 stops on it ahead of the file's
  lines, the cursor on line 1.
- A note there: a menu under its lines with Edit, Send to agent, Make it a
  comment / note (where it can be one) and Delete. Escape closes it, back to
  the code.
- ⌥F9 is the extra key: Go to…'s N lists the same notes to pick from.
- The code answers ⌘. and, outside a PR view, the steps (`paneKeys` in
  `features/review/diff/paneBinding.ts`, over the comments binding's
  `noteHere` and `noteStep`); a PR file's toolbar answers the steps there.
- The arrows stop on a bubble between code lines (a note, a comment, a PR
  thread): ↓ on the line right above one, or ↑ on the line right below,
  puts focus on it instead of the next line, the editor still the focused
  pane. Only a plain arrow does, from a cursor with nothing selected and
  nothing of Monaco's open over the text (`showsWidget`): ⇧↓ selects
  through, suggest keeps its own ↓ ↑, and a wrapped line moves within itself
  first. A bubble folded to its gutter icon, under a folded region or being
  edited is passed; one above the first line is reached by ↑ from it.
- On a bubble: ↓ ↑ go to the next bubble of its stack, else back to the
  code, the cursor at the column it moved on (Monaco's own step); Enter or
  ⌘. opens a note's menu, and on a PR thread folds or opens its card (its
  header's own key; Tab goes on to Reply and Resolve); Escape goes back to
  the code where the cursor was, and Escape in the menu back to the bubble.
  Letters type nothing. One owner holds the rule, `zoneStopKeys`
  (`features/editor/binding/extensions/`), over the controls a bubble marks
  with `zoneStop`; the stop's ring is the `focus` role on its bubble
  (`zone-stop-host`).
- Send notes (palette only) shows the notes tray with Send all focused: in
  review mode Threads' Notes (the sidebar's `viewHandlers`), elsewhere the
  editor's "n to send", whose Escape gives focus back where it was. Enter on
  a note goes to it.

## Moving between panes

| Key                 | Does                                                          |
| ------------------- | ------------------------------------------------------------- |
| ⌘\` (Ctrl+Shift+\`) | the agent terminal; pressed in it, back to where it came from |
| F6 / ⇧F6            | the next / previous of the task's shown panes                 |

- The pane by direction (Focus pane to the left, …) is in the palette, with
  no default chord. Direction is read from where the panes are on screen
  (`state/keyboard/paneNav.ts`), so it holds in every layout of the task
  sidebar. One with no pane that way leaves the key alone.
- The walk goes agent terminal, editor groups left to right, the sidebar's
  list (or Details), the shell drawer; only panes on screen, and never the
  app sidebar, which tasks reach by Ctrl+Tab and ⌘K.

## Views, tabs and review

| Key                                | Does                                                            |
| ---------------------------------- | --------------------------------------------------------------- |
| ⌘⇧[ / ⌘⇧] (Ctrl+PageUp / PageDown) | previous / next tab of the focused editor group or shell drawer |
| ⌘⇧T (Ctrl+Shift+T)                 | reopen the tab closed last, in its group                        |

- Show Overview, Files, Changes, Threads, History, Agent, Issues, PRs and
  Details, Files' scope switch and Split editor are in the palette, with no
  default chord.
- A view's command shows a collapsed task sidebar narrow, as a click on its
  rail does; none ever expands it. A view with no tab (PRs with no PR, Issues
  off GitHub and Azure DevOps, Agent in review mode, Overview and Threads out
  of it) and Changes without Files' switch (no git, or review mode) leave the
  key alone.
- A command a view on screen answers from any pane (the task sidebar's
  views, review mode's) is offered with `useCommandHandlers`, on an element
  the view keeps mounted; a pane's own answer wins over a view's.
- The tab steps never act in the agent terminal. Review mode's file steps
  and Leave review mode have no default chord; Settings binds them.

## Switching tasks

- Next task, Previous task and Jump to task 1–9 take the active project's tasks
  in the sidebar's order, a main task before the tasks under it. A fold changes
  no number: the tasks under a folded main task keep theirs.
- Ctrl+Tab (Ctrl+Shift+Tab back) walks the tasks with a live session, most
  recent first, from a snapshot taken at the first Tab. A step moves the
  highlight only; the task switches when Ctrl is released, and opens in the
  pane it was left in. A tap toggles the two most recent.
- Held past `duration-quick`, an overlay lists the walk (name, project,
  agent state), the landing task selected. It takes no focus and no pointer.
- The window losing focus cancels the walk; nothing switches. There is no
  cancel key (Ctrl+Esc is the Start menu on Windows): step back to the first
  row.
- `features/sidebar/taskSwitcher.ts` owns the walk and its recency order.
- The orchestrator is in no walk or project, so neither Ctrl+Tab nor Next
  task and Jump to task reach it, and those two are inert while it is open.
  Open orchestrator (`orchestrator.open`) has no default chord: its row at
  the app sidebar's foot, the palette and the app menu open it, and Settings
  can bind one.

## The palette

| Key                       | Does                                                    |
| ------------------------- | ------------------------------------------------------- |
| ⌘K (Ctrl+K)               | find a task by name or project                          |
| ⌘⇧P (Ctrl+Shift+P)        | the same box with `>`: run any command, its chord shown |
| ⌘P (Ctrl+Shift+O, Ctrl+P) | open a file of the active task by name                  |

- One box (`features/palette`): a leading `>` lists the commands, deleting it
  goes back to tasks. `>` lists every `listed` command active in the pane
  focused as the box opened, read once then; the box's own three are left out.
- A chosen command or file runs once the box has given focus back
  (`useModalLeave`), so a pane command acts on the pane it was opened from and
  a file opened into the editor keeps focus there.
- From a terminal on Windows and Linux only the Ctrl+Shift chords reach Dash.

## Writing a chord

`'Meta+Shift+e'`, `'Ctrl+Alt+ArrowLeft'`, `'Meta+code:Backquote'`
(`src/shared/keyChord.ts`). Modifiers match exactly. A letter or a named key
matches `KeyboardEvent.key`; `code:` matches the physical key instead.

- Use `code:` where Shift or the layout changes the character: Shift with a
  digit or punctuation (`Meta+Shift+code:Digit1`, `Ctrl+Shift+code:Backquote`).
- Don't use `code:` for Ctrl+Alt with a digit: on Windows AltGr reports
  Ctrl+Alt, and matching the key (`Ctrl+Alt+2`) keeps a character typed with
  AltGr from running the command.
- A letter chord with ⌥ also matches its physical key, since on macOS ⌥ turns
  the letter into another character (⌥B types ∫).

## The platform rule

- macOS: Dash's chords use ⌘. ⌘ never reaches the terminal, so they work from
  anywhere.
- Windows and Linux: Dash's chords use Ctrl+Shift or Ctrl+Alt (or an F-key,
  PageUp, PageDown, Tab). A bare Ctrl chord (Ctrl and a key, nothing else) is
  the terminal's control code and a text field's editing key, so Dash only
  takes it outside the terminal and outside plain text fields. A command
  reachable from the terminal has a Ctrl+Shift or Ctrl+Alt chord first, and
  may have a bare Ctrl one after it (`task.new`: Ctrl+Shift+N, Ctrl+N).
- Linux: IBus may claim Ctrl+. and Ctrl+Shift+E for its emoji picker, so Note
  on these lines and Go to… never reach Dash there (not verified on a Linux
  desktop). Both are rebindable in Settings → Keybindings.

## Who gets a key

- **Strong chords** (⌘, Ctrl or Alt held, or an F-key) are Dash's first: they
  are resolved in the capture phase, before Monaco, xterm or any widget sees
  them. A chord Dash runs is prevented and stopped, so the terminal never also
  sends it to the shell.
- **Weak keys** (no modifier, or Shift alone: Escape) are the widget's first:
  they are resolved in the bubble phase, and left alone when a widget already
  handled the key (a menu closing, Monaco's find widget), in a plain text field
  or in a terminal (Escape is Claude Code's).
- **Escape closes the innermost open thing first**: a menu, popover or dialog
  (Radix prevents the key), a field's suggestion list or a composer (a text
  field keeps Escape), or what Monaco has open over the text: suggest, find,
  parameter hints, rename, a hover (`showsWidget` in
  `features/editor/binding/openWidgets.ts`, read from Monaco's context keys).
  Only with nothing open does it step back (`app.back`). The focused pane's
  `owns` is asked in the capture phase, before any widget acts on the key:
  Monaco's hover hides on any keydown without stopping it, so by the bubble
  phase it would be gone.
- Dash leaves a strong chord alone when:
  - the focused pane keeps it: the terminal's own copy, paste, select all and
    find (`terminalKeyAction`), and Monaco's own chords that are also Dash
    defaults: delete line (⌘⇧K, Ctrl+Shift+K) over Next task, previous match
    (⌘⇧G on macOS) over Commit graph, block comment (Ctrl+Shift+A on Linux)
    over Stage all (`editorKeptKeys` in `features/editor/groupPane.ts`). Both
    lists are what Settings → Keybindings shows under "In the terminal"
    (`terminalKeptKeys`, tested against `terminalKeyAction`) and "In the
    editor": a key a widget starts keeping goes in its list;
  - it is a bare Ctrl chord in the terminal or a plain text field (Windows and
    Linux);
  - it is Ctrl+Alt with a character in a text field on Windows (AltGr);
  - the Settings recorder is listening.
- An auto-repeated key is taken but runs nothing: one step per press.
- Two commands on one chord in the same pane: the first registered decides, even while it has nothing to act on (the key is then left alone, not passed to the second).
- A "plain text field" is an input, a textarea or contenteditable outside
  Monaco and xterm; in those two the pane decides.
- In the editor Dash's chords beat Monaco's own on the same keys: ⌘K (find a
  task) takes Monaco's ⌘K chord prefix.

## The menu

- The app menu's command items (File: Close Tab, Close Window, New Task; Go:
  the panes, the task sidebar's places as Go to… lists them, the tasks) are the renderer's: `app/menuModel.ts` pushes them to main (`app:setMenu`) at boot
  and whenever a command registers, a key is rebound or the task sidebar on
  screen answers other places than before, and main
  (`src/main/menu.ts`) sends a click back as `app:runCommand`, which runs the
  command where focus is, as its chord would. Main never knows a command id.
- A place that Go to… greys is greyed in the Go menu too: both ask the registry
  whether its command has an answer now (`commands.handler`). With no task on
  screen all of them are. The other items never grey: what they do hangs on the
  focused pane, which nothing pushes.
- Until the first push, File holds Electron's own Close Window on ⌘⇧W
  (Ctrl+Shift+W), so ⌘W never closes the window, even while the page loads.
- Off macOS a command item shows its key but doesn't hold it
  (`registerAccelerator: false`): the window listener decides, so a bare Ctrl
  chord still reaches the terminal. Windows has no menu at all (`window.ts`),
  and main ignores the push there, since setting the app menu would give the
  window one.
- On macOS the menu holds the key. The page sees a ⌘ chord first and the menu
  only one the page left alone (not `preventDefault`ed): the terminal's ⌘A
  already relies on that to keep Edit → Select All from also running. So a
  chord the dispatcher runs never reaches the menu, and one it leaves alone
  reaches a menu item that runs the same command under the same pane rule,
  where it is inert too. Not yet checked by hand on the real menu (CDP's keys
  never pass through it): ⌘W once in the editor and in the agent terminal.
- Force Reload has no key (⌘⇧R is a Dash chord); DevTools is ⌥⌘I on macOS and
  F12 elsewhere (Ctrl+Shift+I is a Dash chord there).
