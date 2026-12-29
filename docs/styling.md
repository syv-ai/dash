# Styling

The rules behind Dash's look. `src/renderer/index.css` holds the tokens and type roles; `lib/motion.ts` mirrors the motion tokens for script.

## What lint enforces

`eslint.config.mjs` (renderer, outside `ui/primitives`): `@shadcn/lint` errors on arbitrary values (so no `text-[…px]`), raw colours, inline styles, unknown classes, restyling a ui component and class strings it cannot read. `ui/primitives` owns raw styling and is exempt; `ui/components` may restyle the primitives it is built from (no-restyle and require-static-classes are off there). Bases whose look comes from what builds on them (`Tab` beyond its focus ring and pill look, `TabIndicator`, `CollapsibleTrigger` beyond its focus ring, `Label`, `AlertDialogTitle`/`Description`, `CharColumn`) take any class: their `className` is their look. `CollapsibleTrigger` with `asChild` takes no `className`, so that allowance can't reach the element it lends its behaviour to. Containers (`Tabs`, `VirtualList`, `MeasuringRows`, `MessageScroller` and its items) take layout and spacing: their padding is their content's inset. In the renderer's TS/TSX (CSS isn't linted), `ui/primitives` included, a `duration-N`/`duration-[…]` or stock `ease-*` class and an inline `'Nms ease'` transition are errors: motion takes a token (Motion, below). A raw `<button>`/`<input>`/`<textarea>`/`<a>` is an error everywhere but its own primitive (`button.tsx`, `input.tsx`, `textarea.tsx`, `text-link.tsx`), and a raw `<select>` everywhere: the rest, other primitives included, compose `Button`, `Input`, `Textarea`, `TextLink` and `Select`. No control is hand-made: a widget `role` (`button`, `link`, `checkbox`, `tab`, `menuitem`, `option`, `treeitem`…) is an error but in the one file that owns a widget Radix lacks (`Tree` its tree, the `SuggestionMenu` primitive its listbox, `Columns` its handles), whether written on the element, on an object spread onto it or in a constant; so is a press or context-menu handler on a non-control (`div`, `span`, `li`…; an element with such a widget's own role (a `treeitem`, an `option`) takes its press and keys from that widget, and no file is excepted), a `Button` or Radix trigger lent by `asChild` to anything but a control (`CONTROL_COMPONENTS` in `scripts/guard/selectors.mjs`, or `ListRow` as a button), or keys on one made focusable by hand. A `div` row (`ListRow`) and a `Card` take no press in their types; a tree row (`TreeRow`) is the tree's own element in `ListRow`'s look (`listRowParts`), where its press, keys and focus sit. A card or row that holds controls of its own acts through a `stretched` Button inside a `stretch-host` (`Card`'s `interactive`, or `CardHead` where the card shows text to select under its head), or `ListRow`'s `labelButton`. The rest of this file is judgement.

## Tokens

Role tokens in `src/renderer/index.css` are the source of truth: `ground`, `well`, `raised`, `line`, `ink`/`ink-2`/`ink-3`/`ink-4`, `hover`, `select`, `mark`, `btn`. There are no shadcn aliases (`background`, `muted-foreground`, …) and no faded-text utilities: pick the ink tier. HSL tokens only.

A value known only at run time (a measured place or size, a stagger delay, a theme's colour) goes in a CSS custom property on `style`, read by a class: ``style={{ '--row-y': `${y}px` } as CSSProperties}`` with `translate-row`, `top-(--at)`, `bg-(--swatch)`. Never a CSS property on `style`. A property list or grid template Tailwind has no name for is a named `@utility` in `index.css` (`transition-press`, `grid-cols-detail`), not an arbitrary value.

`ink-4` is what a list shows but the work leaves out, via `ListRow`'s `faint`: gitignored paths and the left sidebar's "Archived projects", per-project "Archived" and "Sleeping tasks" folds; nothing else.

## Colour

Colour means agent state only: `state-work` amber, `state-needs` purple = waiting on you, `state-done` blue = finished, not yet opened, `state-idle` green = live at rest, `state-fail` red; the dot breathes for work/needs/done. `warn` (amber caution: usage, pace, confirm) and `focus` (keyboard focus) are roles, not state, so never colour state with them or caution with `state-*`. `focus` draws three things, each saying where the keyboard is and nothing about the agent: the focus ring of a control (`focusRing`, in `focus-ring`: `focus` at a strength per theme, as calm as 3:1 on every surface allows); a row's focus wash (`focus-wash`, `rowFocus`), a faint layer of it over the row's own hover or select fill, on the row of a list that holds focus, by key or by click (`TreeRow`, `ListRow`, `DisclosureButton`, every `stretch-host`: a commit row, an interactive `Card`), where a ring around each row read as heavy; and the focused pane's edge line (`pane-edge`, shown when focus came by key), faded. A small control keeps the ring: a wash on a switch or a tab reads as nothing. Menu, palette and Go to… rows show their highlight in `hover` instead, as the pointer and the keys move one highlight there. Under forced colours the wash gives way to the system's outline.

What a search matched in a row's text (the task sidebar's search boxes, the ⌘P palette) is marked with `mark`, a role like `select`: a neutral wash of ink, stronger than `select` so it reads on a selected row, the text keeping its own ink (`ui/components/Highlight`). Never a colour: a match is no agent state.

The state colours also say a process's outcome, read the way an agent's is, and nothing else:

- A port's liveness dot (`features/ports/PortsPanel`) shows a running service as `state-idle` green, a live process at rest; down and unknown stay neutral. The service's terminal tab and the drawer bar's dot show the same service the same way; a plain shell's dot is neutral.
- A live remote-control link (`features/tasks/header/RemoteControlMark`, the task row's `RowMark` in `features/sidebar/TaskCard`): the Globe in `state-idle` green while the session can be reached from claude.ai, a live connection at rest as a running service's dot is. The row's mark matches the header's, so one link reads the same in both places. Wanted but not connected, or connecting, the header's Globe is a plain icon and the row has none.
- An artifact kept in step with its page (`SessionStrip` in `features/conversation`): its icon and the word "Live" in `state-idle`, a live connection at rest as remote control's is. Its title keeps its ink, and any other artifact's icon is neutral.
- A commit hook's result (`features/git/CommitRunView`) shows in its mark alone, beside a hook's name and beside a count: Passed in `state-idle`, Failed in `state-fail`, Skipped neutral. The names and counts keep their ink.
- A PR's checks (`ciText`, `checkLook` in `features/review/prStatus`) are the remote's hooks: failing `state-fail`, running `state-work`, passing `state-idle`; skipped and unread stay neutral.
- A tool call in a conversation (`CallMark` in `features/conversation/ConversationRowView`) shows how it stands in one mark: completed, the tool's icon in `state-idle`, failed, in `state-fail`; else a mark at the line's end, running a spinner in `state-work`, declined and stopped (cut off with no result) neutral. The tool's name and words keep their ink.
- What Claude asks leave for (`PanelView` in `features/conversation`): the icon of what it is, in `state-needs`, stands where another prompt has its dot. The question keeps its ink.
- A failure's mark (Errors, below).

### Errors

An error is said in words, in the ink its place has; its only colour is one `state-fail` CircleAlert before it (`Notice`'s and `NoteLine`'s `fail`, `ErrorText`, an error toast's icon, a failed server's dot). No red text, no red tint or border and no red control beside it; a caution that lets the person go on is `warn` with TriangleAlert.

### Exceptions

Thirteen logged exceptions; everything else is neutral:

1. PR state, in the colours the forge shows it in; in a menu, a PR's state icon keeps it by colouring itself (a menu row's icons default to `icon` at zero specificity, `menuItem`).
2. Links, all in one look (`link`, via `TextLink`, which `Markdown` uses too), but for four named ones that keep their text's ink and underline on hover (`TextLink`'s `inkAt`: the review header's PR title, Files' "n commits ahead, m behind", the task header's branch and a file mentioned in a message to Claude, each the user's call by name); no others. A path in a conversation is a link where its file exists, one written as code too.
3. Inline code (`code-ink`, via `ui/primitives/code`/`Markdown`).
4. A comment author's role badge (`Badge` tones `link`/`merged`).
5. A changed file's name in the file trees (`changed`, via `ListRow`'s `changed`).
6. The task marks beside a task's name: the main-checkout M and a favourite's star (the same `changed` gold, via `features/tasks/MainRepoBadge` and `features/tasks/FavoriteStar`).
7. A level ramp, where more is worse: `state-idle` green → `warn` → `state-fail` red by a level's distance to its limit, mixed in OKLCH (`features/usage/usageColor`). Three uses only:
   - the right sidebar's limits, session figures and rail, and the left rail's session rings (`usageColor`), with the pace's figure at the ramp's three stops by its outlook;
   - a task row's context and Settings' meters, which stay ink below the amber (`quietUsageColor`: green beside a task reads as its state);
   - the health popover's memory timeline against the warning threshold (`memoryColor`, via `ui/components/TimelineChart`'s `colorAt`), with the popover header's breathing dot on the same scale (`ui/components/Dot`'s `color`).

   Only the figure, arc or line takes it, never its label.

8. Destructive actions are red, the platform standard: `Button`'s `destructive` variant and a destructive menu row (`menuItemDestructive` in `ui/primitives/styles.ts`), both `state-fail`. Only an action that deletes or discards takes it; removing a chip or a filter is not destructive. Dismiss, Cancel and Close are not.
9. The commit graph's branch lanes, graph data: one colour per lane, so a line can be followed through merges and crossings and a branch's badge matched to it; position alone loses a lane past the first crossing (`--lane-1`…`--lane-5`, via `features/git/commitGraph/graphColors.ts` and `Badge`'s `tint` tone). One is neutral and four are hued, and the hues keep clear of every other colour that means something: the five agent states (red, amber, state green, done blue, needs purple), the link blue and PR merged purple; where one comes within 35°, its lightness sets it apart, and only branches, lines and dots take them: a task's badge on the graph stays neutral, as anything coloured near a task reads as its state.
10. A diff's added and removed lines, the universal convention: `loc-add` green and `loc-del` red on line counts (`ui/blocks/LineStats`), the editor's diff backgrounds and the scroll rail's marks. Lines only: a count of commits (ahead, behind, unpushed), a saved or copied mark and any other "more" or "done" stay neutral.
11. An issue's or work item's forge colours, in the Issues view only (`features/issues`): a label's dot in the colour GitHub gives it (`Dot`'s `color`, on a neutral badge, via `LabelBadge`, and beside its name in the label filter's list; Azure DevOps tags have none and stay neutral), and the state icon (`issueMarks.ts`), a GitHub issue's in the PR state's tokens (open `state-idle`, completed `pr-merged`), a work item's in its process's colour for that state; one closed without being done (not planned, Removed) is neutral on both. Only the dot and the icon take them, never the name or the badge: text keeps its ink, so contrast never depends on a forge's choice, and each mark says its state in its shape and in words.
12. Code's syntax where Dash draws it itself (`ui/blocks/CodeBlock`: Markdown's code blocks, a conversation's shell commands), as every editor colours it: `syntax-keyword`, `syntax-string`, `syntax-literal`, `syntax-name` and `syntax-type`, comments in `ink-3` and a diff's lines in the `loc` pair (`ui/blocks/highlight.ts` says which is which). Inside code only, never on text around it. The hues stay near the ink in lightness, so code reads as text first. The editor keeps Monaco's own.
13. What a message to Claude calls by name: a `/command` the session has, and an `@` file, folder or agent that exists (`named`, a quiet teal, via `Textarea`'s `named` in the message box and `MessageText` once sent). One role for both, so a name reads apart from the words around it before the message goes; a name that is nothing keeps the text's ink. In your messages only, never in Claude's.

## Type

One font family: system sans for all UI text, branch names, paths, shas, versions and counts included (`tabular-nums` where numbers align); `font-mono` only where the text is code (editor, terminals, code blocks and inline code, scripts, command output).

Six text sizes: `text-xs` 11 · `sm` 12 · `base` 13 · `md` 14 · `lg` 16 · `xl` 20. `md` is for a conversation's words alone (`type-prose`), which are read at length; everything beside them stays at 13 and under.

Text that names something takes a type role (`index.css`): `type-title` (dialog/page titles), `type-heading` (section headings), `type-subheading` (group labels), `type-label` (key columns, field labels), `type-body`, `type-prose` (a conversation's words) and `type-prose-heading` (a heading inside them), `type-caption`. Each fixes size, weight and ink, so don't hand-assemble `text-sm font-medium text-ink-2` or add a colour beside one. A figure (a number read as a value) isn't a name: it takes a named figure style from `ui/components/LevelText` (`LEVEL_FIGURE` for a level, `LEAD_FIGURE` for a popover's lead number).

Rendered Markdown (`ui/blocks/Markdown`) has one vertical rhythm, `markdown-flow` in `index.css`, in `em` so it goes by the text's size; its caller gives the type (`type-body`, or `type-prose` with `size="prose"`) and no spacing. A `mermaid` block is drawn (`ui/blocks/Diagram`) in the ink and surface roles, as a picture; one that would be read at under 70% of its size stays text, with the width it needs.

A `widget` block in Claude's reply runs as a page (`features/conversation/Widget`): it can't reach the app's styles, so it is given the font and a few role tokens as variables (`widgetPage.ts`), and is a message of its own, in a bordered frame that folds to its title, on the conversation's own ground (its background is always transparent).

A conversation has one measure, `conversation-column` in `index.css`: its rows and all that stands under them (the message box, a panel, the working line, the subagents) take it from there. A box's edge (the message box, a panel) stands 12px out on both sides, where a message's highlight ends, so the words in it line up with the text. The messages' times hang in its margin (`conversation-time`), or stand over the message in a pane too narrow for one.

## Shape and icons

Five radii: `rounded-sm` 4 badges · `md` 7 controls · `lg` 8 rows/menus · `xl` 12 sheets · `2xl` 14 dialogs.

Icons: lucide-react, 14px, stroke-width 1.8, colour `icon` token.

## Components

Use the ui primitives and components (the layer indexes `@renderer/ui/primitives`, `/components`, `/blocks`, `/hooks`). Join classes with `cn()` (`lib/cn.ts`).

Every tooltip is `Tooltip`'s one card: plain text is its title alone; a rich one adds an icon, the shortcut's keycaps, running text, and lines of facts, each its label muted and its value in full ink ("Resets Thu 09:00"). Never the browser's `title` on an element (`guard/native-title`; an `iframe`'s, its accessible name, stays), and `Button`, `Badge`, `ListRow`, `TreeRow` and `Tab` take none. A line that may be cut off shows in full only while it is (`TruncatedText`, `useTruncated`). A focus ring is never cut off: a tab draws it inset (`focusRingInset`, `Tab`'s own), as its strip clips or scrolls, and a truncating box that holds a control (a detail's value) is `truncate-control`, not `truncate`. A tooltip inside another's trigger (a row's copy button) keeps the outer one shut while it shows.

A conversation is made of shadcn's AI components, as Dash's wrappers in `ui/primitives`: what is said is a `Message` with a `Bubble` (`muted` for the person, `ghost` for Claude), a note, a date or what goes on right now is a `Marker`, what Claude does is a `Trace` line that opens (`TraceCollapsible`), a field with its buttons is an `InputGroup`, a question with its answers is a `Questionnaire`, what a panel asks or is about is an `Item` (icon, title, a line on it), and `MessageScroller` holds the rows. Look there (ui.shadcn.com/docs/ai-elements) before drawing a part of one by hand. What still goes on has the `shimmer` over its words.

A view switch (`ViewTabs`) never cuts a name short. As its row narrows, every tab gives way together, the open one too, so opening a view never moves its neighbours: names and counts, names, icons and counts, icons (a row whose options have no icons stops at names). What a step drops stays in the tooltip and for screen readers.

A long list in sections keeps its headings in reach: a `StackList`, its sections `DetailSection`s with a `stackIndex`, holds those scrolled past at the top edge and those still below at the bottom, or, too short for them all and a few rows, only the current section's; a press on one held there goes to its section. What takes focus outside a section sits in a `StackClear`, so it never stops under them.

Inside a `stretch-host` (a card, a commit row), a press anywhere but on a control is the `stretched` Button's, and a key on that button rings the whole surface. A mark with a `Tooltip` there (a branch badge, a PR's state icon, an activity dot) keeps the pointer so its tip can show: a press on it does nothing, a small dead spot taken over a tip that never shows.

## Motion

Motion is calm: use the motion tokens, never ad-hoc durations (`index.css`, mirrored for script in `lib/motion.ts`).

- `duration-quick` 150 only for direct manipulation (hover, colour, press, a row's focus wash as the arrows move it).
- `duration-calm` 320 for most movement (tab indicators, view switches, dialogs, menus, toasts, folds, rows).
- `--motion-tooltip` 240 for `ui/primitives/tooltip`'s arrival only.
- `duration-slow` 480 for panels and large reveals.
- Curves: `ease-settle` (gentle ease-out) and `ease-calm` (ease-in-out, for travel and exits).

- `animate-nudge`, on `calm`, the one shake: a row a few px each way and back, for a key that has nothing to act on (Go to…'s greyed place; `CommandItem`'s `nudge`).

- What comes, goes or gives way to something else in one place is a `Fade` in an `EasedHeight` (`ui/primitives/fade`): it fades in, a still of what left fades out where it stood, and the height eases to the content, which is laid out once and never slides. A conversation's dock is made of them.
- A row added to a conversation on screen takes `animate-row-in` (`MessageScrollerItem`'s `isNew`): its height opens as it fades in. What the conversation opens with fades in as one, already at its end (`MessageScroller`), over a message box that stands still and takes keys at once; earlier messages are simply there, drawn as the person comes near them (`drawnRows`). A reply being written fades in by opacity alone, block by block (`markdown-writing`) and piece by piece (`Written`), since a height eased for every line would lay the conversation out at each frame.

No bounce, small distances, and the editor's code never slides sideways. Every motion skips under reduced motion. The token-timed ones do through the tokens, and `animate-spin` and `animate-pulse` through one rule in `index.css`, so neither needs `motion-safe:`.

## What's-new scenes

The What's-new dialog's hero drawings (`features/notifications/whatsNewScenes`, styled by the `scene-*` classes in `index.css`) are illustrations, not UI, and keep three logged exceptions:

- Their ink is `ink` at three strengths, `--scene-faint`, `--scene-mid` and `--scene-strong`: a drawing needs tiers between the outline and the glyphs that no role token (`line`, `select`, `shade`) spaces evenly in both themes.
- The keyboard scene's focus ring is `focus`: it draws a focus ring, which is that role's meaning. No other colour, and `state-*` only where a scene draws an agent's state.
- Their SVG text (`.scene-keytext`, `.scene-version`) takes the type scale's sizes (`--text-base`, `--text-lg`), not a type role: it is in the drawing's own units and scales with it.

A scene's motion plays once after the dialog's reveal and rests on its last frame; its lengths are motion-token multiples, so reduced motion lands there at once. A scene that loops (the orchestrator's) animates only where motion is welcome, and its resting styles are the frame reduced motion shows: its most telling moment, not its reset.
