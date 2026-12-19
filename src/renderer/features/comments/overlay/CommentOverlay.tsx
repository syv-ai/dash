import { useCallback, type CSSProperties } from 'react';
import { cn } from '@renderer/lib';
import type { BoundEditor } from '@renderer/features/editor';
import { useSignal } from '@renderer/features/editor';
import { isFileComment, type DiffComment } from '@shared/diffComments';
import type { CommentsBinding } from '../binding/commentsBinding';
import type { Shade } from '../types';
import { BubbleStack, bubbleMeta } from '../BubbleStack';
import { CommentIcon } from '../CommentIcon';
import { DraftBubble } from '../DraftBubble';
import type { ComposerKind } from '../CommentInputBar';
import { NoteMenu } from '../NoteMenu';
import { cardWidth } from '../cardWidth';
import type { NoteAction } from '../noteHere';
import {
  draftKey as draftKeyOf,
  isFileGroup,
  VIEWZONE_TOP_PAD_PX,
  zoneAfter,
  zoneGroups,
} from './viewzones';

/**
 * How far a line's text starts past its left edge, from its leading whitespace (monospace
 * font). Not asked of Monaco: `getOffsetForColumn` renders the editor first, firing its
 * size events into other components while `CommentOverlay` renders. All whitespace: 0.
 * @internal Test seam: CommentOverlay.test.ts checks the measure alone.
 */
export function leadingIndentPx(line: string, tabSize: number, spaceWidth: number): number {
  let columns = 0;
  for (const ch of line) {
    if (ch === ' ') columns += 1;
    else if (ch === '\t') columns += tabSize - (columns % tabSize);
    else return columns * spaceWidth;
  }
  return 0;
}

interface Props {
  /** The pane's comments on its Monaco widget: what is drawn is read from it. */
  binding: CommentsBinding;
  /** The pane's widget, for its geometry; null while none is bound. */
  editor: BoundEditor | null;
  area: HTMLDivElement | null;
  onDeleteComment(id: string): void;
  /** Click the reopen control on a sent bubble → mark that comment unsent. */
  onReopenComment(id: string): void;
  onSubmitDraft(text: string): void;
  /** Origin tag for every bubble (e.g. 'Commit abc1234') when the open view
   *  isn't the plain working tree; undefined otherwise. */
  scopeLabel?: string;
  /** In a PR view: a note offers this to make it a comment. */
  onPromoteComment?(id: string): void;
  /** A line comment offers this to make it a note. */
  onDemoteComment?(id: string): void;
  /** In a PR view, its head: a draft written on an older one shows as moved. */
  prHead?: string | null;
  /** Anchor a moved draft to the PR's head, as it sits now. */
  onAnchorComment?(id: string): void;
  /** The draft's submit button ('Add note', 'Add comment'). */
  draftSubmitLabel?: string;
  draftKind?: ComposerKind;
  /** Save a note (fresh or edited) and send it to the agent at once. */
  onSendNowDraft?(text: string): void;
  /** What ⌘.'s menu on a note offers, and doing it. */
  noteActions(c: DiffComment): NoteAction[];
  onNoteAction(action: NoteAction, c: DiffComment): void;
}

const ICON_HEIGHT_PX = 16;
/** A bubble's box in its zone, from the overlay's `--bubble-*`. */
const BUBBLE_BOX = 'absolute top-(--bubble-top) left-(--bubble-left) w-(--bubble-width)';

/** The pane's bubbles, gutter icons and composer, while a widget is bound. */
export function CommentOverlay({ editor, ...props }: Props) {
  return editor ? <Bubbles editor={editor} {...props} /> : null;
}

/** One bubble stack and one icon per anchor group (`anchorGroups`); the view-zone lifecycle
 *  is `viewzones`', this is rendering and geometry only. */
function Bubbles({
  binding,
  editor,
  area,
  onDeleteComment,
  onReopenComment,
  onSubmitDraft,
  scopeLabel,
  onPromoteComment,
  onDemoteComment,
  prHead,
  onAnchorComment,
  draftSubmitLabel,
  draftKind,
  onSendNowDraft,
  noteActions,
  onNoteAction,
}: Omit<Props, 'editor'> & { editor: BoundEditor }) {
  const { modified: modifiedEditor, monaco } = editor;
  const vz = binding.zones;
  // The comment being edited stays in the list: its bubble renders with
  // opacity 0 while the DraftBubble crossfades in beside it, both in the same
  // viewzone wrapper, so the read-only → editable transition morphs in place.
  const liveComments = useSignal(binding.live);
  const fileNotes = useSignal(binding.fileNotes);
  const shadeById = useSignal(binding.shades);
  const hoveredId = useSignal(binding.hovered);
  const composer = useSignal(binding.composer);
  const menuId = useSignal(binding.menu);
  const collapsed = useSignal(vz.collapsed);
  // Drawn from the editor's geometry: read again as it scrolls and lays out.
  useSignal(vz.layout);
  const onHoveredIdChange = binding.hovered.set;
  const onEditComment = binding.beginEdit;
  const onCancelDraft = binding.cancel;
  const toggleGroup = vz.toggle;
  const openMenu = (c: DiffComment) => binding.menu.set(c.id);
  // ⌘. elsewhere with a draft open puts the keys back in its field.
  const holdDraft = useCallback(
    (el: HTMLDivElement | null) =>
      el
        ? binding.focusDraftWith(() =>
            el.querySelector<HTMLElement>('[data-diff-comment-input]')?.focus(),
          )
        : undefined,
    [binding],
  );

  const groups = zoneGroups(fileNotes, liveComments);
  // The box waits for the gutter drag to end, so it doesn't take the focus.
  const pendingRange = composer.dragging ? null : composer.range;
  const pendingText = composer.text;
  const editingId = composer.editing?.id ?? null;
  const draftKey = draftKeyOf(pendingRange);

  if (!area) return null;
  if (groups.length === 0 && !pendingRange) return null;
  const layout = modifiedEditor.getLayoutInfo();
  const scrollTop = modifiedEditor.getScrollTop();
  const lineHeight = modifiedEditor.getOption(monaco.editor.EditorOption.lineHeight) as number;

  // The overlay is drawn in the diff area, but layout offsets are relative to
  // the modified editor. Inline they coincide; side by side the modified
  // editor starts after the original column, so shift everything by its x.
  // Re-read on every render, which the zones' `layout` triggers.
  const editorX =
    (modifiedEditor.getDomNode()?.getBoundingClientRect().left ?? 0) -
    area.getBoundingClientRect().left;
  const iconLeft = editorX + layout.decorationsLeft + 4;
  const contentLeft = layout.contentLeft;
  // lineNumbersLeft is 0 without a glyphMargin, which is our case.
  const bubbleLeft = editorX + layout.lineNumbersLeft;
  const bubbleWidth = cardWidth(layout.contentWidth, layout.width - layout.lineNumbersLeft - 16);
  // The tail tip lands at the anchor line's first non-whitespace character, from the text
  // (leadingIndentPx): Monaco's getOffsetForColumn renders the editor mid-render, and its
  // size events then set ReviewRail's state during this render.
  const model = modifiedEditor.getModel();
  const spaceWidth = modifiedEditor.getOption(monaco.editor.EditorOption.fontInfo).spaceWidth;
  const tailLeftForAnchor = (anchorLine: number): number | null => {
    // The comments on the whole file point at no line.
    if (isFileGroup({ anchorLine })) return null;
    let tipX = contentLeft;
    if (model && anchorLine >= 1 && anchorLine <= model.getLineCount()) {
      tipX += leadingIndentPx(
        model.getLineContent(anchorLine),
        model.getOptions().tabSize,
        spaceWidth,
      );
    }
    // Triangle is 14px wide; the tip is at its center, so subtract 7 from
    // the desired tip x to get the triangle's `left` within the bubble.
    return editorX + tipX - bubbleLeft - 7;
  };

  // Where the bubbles sit, read by the classes below (the icons' own top is per row).
  const box = {
    '--icon-left': `${iconLeft}px`,
    '--bubble-top': `${VIEWZONE_TOP_PAD_PX}px`,
    '--bubble-left': `${bubbleLeft}px`,
    '--bubble-width': `${bubbleWidth}px`,
  } as CSSProperties;

  const menuOn: DiffComment | null =
    liveComments.find((c) => c.id === menuId) ?? fileNotes.find((c) => c.id === menuId) ?? null;
  // Under its last line, where the code starts; for one on the whole file,
  // over the first line, under its bubble.
  const menuTop = !menuOn
    ? 0
    : isFileComment(menuOn)
      ? modifiedEditor.getTopForLineNumber(1) - scrollTop
      : modifiedEditor.getTopForLineNumber(menuOn.endLine) - scrollTop + lineHeight;

  return (
    <div ref={holdDraft} className="contents" style={box}>
      <NoteMenu
        comment={menuOn}
        top={menuTop}
        left={editorX + contentLeft}
        actions={noteActions}
        onAction={onNoteAction}
        onClose={() => binding.menu.set(null)}
        onRefocus={binding.focusEditor}
      />
      {/* Gutter icons — absolute overlay in editorAreaEl. These track
          scroll via the viewzone-driven re-render; they can't be portaled
          into the viewzone because they belong on the anchor row itself,
          not above it. */}
      {groups
        .filter((g) => !isFileGroup(g))
        .map(({ key, anchorLine, comments }) => {
          const anchorTop = modifiedEditor.getTopForLineNumber(anchorLine) - scrollTop;
          const isCollapsed = collapsed.has(key);
          const stacked = comments.length >= 2;
          const iconShade: Shade | null = stacked ? null : (shadeById.get(comments[0]!.id) ?? 1);
          return (
            <div
              key={`icon-${key}`}
              className="pointer-events-auto absolute top-(--icon-top) left-(--icon-left)"
              style={
                {
                  '--icon-top': `${anchorTop + (lineHeight - ICON_HEIGHT_PX) / 2}px`,
                } as CSSProperties
              }
            >
              <CommentIcon
                shade={iconShade}
                state={isCollapsed ? 'collapsed' : 'expanded'}
                kind={comments.every((c) => c.kind === 'note') ? 'note' : 'comment'}
                count={stacked ? comments.length : undefined}
                onClick={() => toggleGroup(key)}
                onMouseEnter={() => !stacked && onHoveredIdChange(comments[0]!.id)}
                onMouseLeave={() => !stacked && onHoveredIdChange(null)}
                title={stacked ? `Toggle ${comments.length} comments` : 'Toggle comment'}
              />
            </div>
          );
        })}

      {/* Bubbles — rendered as React absolute overlays in editorAreaEl,
          OUTSIDE Monaco's DOM tree. Position + opacity are imperatively
          driven by the zone's onDomNodeTop / onComputedHeight callbacks via
          `viewzones` — see VSCode's editor/contrib/zoneWidget for the same
          overlay-tracks-viewzone pattern. */}
      {groups.map(({ key, anchorLine, comments }) => {
        const tailLeftPx = tailLeftForAnchor(anchorLine);
        const isCollapsed = collapsed.has(key);
        // The edited comment's DraftBubble shares the stack's wrapper: one fades out as the
        // other fades in at the same top, so read-only morphs into editable in place.
        const editingComment = comments.find((c) => c.id === editingId);
        return (
          <div
            key={`bubble-${key}`}
            ref={vz.wrapperRef(key)}
            // top is imperatively driven by onDomNodeTop/onComputedHeight.
            // It starts off-screen (`zone-unplaced`) so the briefly
            // position-unknown wrapper can't flash in the wrong place.
            className="zone-unplaced pointer-events-none absolute inset-x-0 h-0"
          >
            <div
              ref={vz.innerRef(key)}
              // Its opacity is driven by onComputedHeight; the transition smooths the per-frame updates.
              className={cn(
                BUBBLE_BOX,
                'opacity-0 transition-opacity duration-calm ease-settle',
                isCollapsed ? 'pointer-events-none' : 'pointer-events-auto',
              )}
            >
              <BubbleStack
                comments={comments}
                shadeById={shadeById}
                hoveredId={hoveredId}
                tailLeftPx={tailLeftPx}
                onBubbleHover={onHoveredIdChange}
                onEdit={onEditComment}
                onDelete={onDeleteComment}
                onReopen={onReopenComment}
                editingId={editingId}
                scopeLabel={scopeLabel}
                onPromote={onPromoteComment}
                onDemote={onDemoteComment}
                prHead={prHead}
                onAnchor={onAnchorComment}
                stopAfter={isCollapsed ? null : zoneAfter(anchorLine)}
                onOpenMenu={openMenu}
              />
            </div>
            {editingComment && pendingRange && (
              <div
                ref={vz.draftRef(key)}
                className={cn(BUBBLE_BOX, 'pointer-events-auto animate-fade-in')}
              >
                <DraftBubble
                  range={pendingRange}
                  initialText={pendingText}
                  tailLeftPx={tailLeftPx}
                  submitLabel={draftSubmitLabel}
                  editing={{
                    kind: editingComment.kind,
                    meta: bubbleMeta(comments, comments.indexOf(editingComment)),
                    scopeLabel,
                    byAgent: editingComment.author === 'agent',
                    sent: editingComment.sent,
                  }}
                  onSendNow={editingComment.kind === 'note' ? onSendNowDraft : undefined}
                  onSubmit={onSubmitDraft}
                  onCancel={onCancelDraft}
                />
              </div>
            )}
          </div>
        );
      })}

      {/* Standalone draft bubble — only for the new-comment-via-gutter
          case. Edit drafts render inside the group's wrapper above so they
          can crossfade with the persisted bubble. */}
      {pendingRange &&
        draftKey &&
        !editingId &&
        (() => {
          const tailLeftPx = pendingRange === 'file' ? null : tailLeftForAnchor(pendingRange.start);
          const k = draftKey;
          return (
            <div
              ref={vz.wrapperRef(k)}
              className="zone-unplaced pointer-events-none absolute inset-x-0 h-0"
            >
              <div
                ref={vz.innerRef(k)}
                className={cn(
                  BUBBLE_BOX,
                  'pointer-events-auto opacity-0 transition-opacity duration-calm ease-settle',
                )}
              >
                <DraftBubble
                  range={pendingRange}
                  initialText={pendingText}
                  tailLeftPx={tailLeftPx}
                  submitLabel={draftSubmitLabel}
                  kind={draftKind}
                  onSendNow={onSendNowDraft}
                  onSubmit={onSubmitDraft}
                  onCancel={onCancelDraft}
                />
              </div>
            </div>
          );
        })()}
    </div>
  );
}
