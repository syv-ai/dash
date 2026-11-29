import type { BoundEditor } from '@renderer/features/editor';
import { useSignal } from '@renderer/features/editor';
import type { CommentsBinding } from '../binding/commentsBinding';
import type { LiveComment, Shade } from '../types';
import { BubbleStack, bubbleMeta } from '../BubbleStack';
import { CommentIcon } from '../CommentIcon';
import { DraftBubble } from '../DraftBubble';
import type { ComposerKind } from '../CommentInputBar';
import { anchorGroups, draftKey as draftKeyOf, VIEWZONE_TOP_PAD_PX } from './viewzones';
import { leadingIndentPx } from './indentOffset';
import { BUBBLE_FADE } from '../bubbleFade';

interface Props {
  /** The pane's comments on its Monaco widget: what is drawn is read from it. */
  binding: CommentsBinding;
  /** The pane's widget, for its geometry; null while none is bound. */
  editor: BoundEditor | null;
  area: HTMLDivElement | null;
  /** Click the × on a bubble → permanently delete that comment. */
  onDeleteComment(id: string): void;
  /** Click the reopen control on a sent bubble → mark that comment unsent. */
  onReopenComment(id: string): void;
  onSubmitDraft(text: string): void;
  /** Origin tag for every bubble (e.g. 'Commit abc1234') when the open view
   *  isn't the plain working tree; undefined otherwise. */
  scopeLabel?: string;
  /** Bubble width as a fraction of the editor's content width. */
  bubbleWidthFraction?: number;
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
  /** A fresh draft's note/comment switch. */
  draftKind?: ComposerKind;
  /** Save a fresh note and send it to the agent at once. */
  onSendNowDraft?(text: string): void;
}

const DEFAULT_BUBBLE_FRACTION = 0.4;
const MIN_BUBBLE_PX = 320;
const ICON_HEIGHT_PX = 16;

/** The pane's bubbles, gutter icons and composer, while a widget is bound. */
export function CommentOverlay({ editor, ...props }: Props) {
  return editor ? <Bubbles editor={editor} {...props} /> : null;
}

/** Renders one bubble-stack + one icon per anchor group (`anchorGroups`:
 *  only same-anchor comments share a trigger). The Monaco view-zone
 *  lifecycle (reserve space, measure, animate, position) is `viewzones`';
 *  this component is rendering + geometry only. */
function Bubbles({
  binding,
  editor,
  area,
  onDeleteComment,
  onReopenComment,
  onSubmitDraft,
  scopeLabel,
  bubbleWidthFraction = DEFAULT_BUBBLE_FRACTION,
  onPromoteComment,
  onDemoteComment,
  prHead,
  onAnchorComment,
  draftSubmitLabel,
  draftKind,
  onSendNowDraft,
}: Omit<Props, 'editor'> & { editor: BoundEditor }) {
  const { modified: modifiedEditor, monaco } = editor;
  const vz = binding.zones;
  // The comment being edited stays in the list: its bubble renders with
  // opacity 0 while the DraftBubble crossfades in beside it, both in the same
  // viewzone wrapper, so the read-only → editable transition morphs in place.
  const liveComments = useSignal(binding.live);
  const shadeById = useSignal(binding.shades);
  const hoveredId = useSignal(binding.hovered);
  const composer = useSignal(binding.composer);
  const collapsed = useSignal(vz.collapsed);
  // Drawn from the editor's geometry: read again as it scrolls and lays out.
  useSignal(vz.layout);
  const onHoveredIdChange = binding.hovered.set;
  const onEditComment = binding.beginEdit;
  const onCancelDraft = binding.cancel;
  const toggleGroup = vz.toggle;

  const groups = anchorGroups(liveComments);
  // The box waits for the gutter drag to end, so it doesn't take the focus.
  const pendingRange = composer.dragging ? null : composer.range;
  const pendingText = composer.text;
  const editingId = composer.editing?.id ?? null;
  const draftKey = draftKeyOf(pendingRange, editingId);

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
  // Bubble starts at the very left edge of the gutter (lineNumbersLeft is
  // 0 when there's no glyphMargin, which is our case). Width stays at the
  // configured fraction of the content area.
  const bubbleLeft = editorX + layout.lineNumbersLeft;
  // Side by side halves contentWidth, so the fraction alone gets cramped: keep
  // a readable floor, never wider than the editor column itself.
  const bubbleWidth = Math.min(
    Math.max(Math.round(layout.contentWidth * bubbleWidthFraction), MIN_BUBBLE_PX),
    layout.width - layout.lineNumbersLeft - 16,
  );
  // Tail tip should land at the first non-whitespace character of the
  // anchor line below — i.e. where the line's content actually starts
  // visually, not at indented whitespace. Computed per-anchor since
  // indentation differs per line, from the text (leadingIndentPx): Monaco's
  // getOffsetForColumn renders the editor mid-render, and its size events
  // then set another component's state (ReviewRail's) during this render.
  // Falls back to contentLeft when the line is entirely whitespace.
  const model = modifiedEditor.getModel();
  const spaceWidth = modifiedEditor.getOption(monaco.editor.EditorOption.fontInfo).spaceWidth;
  const tailLeftForAnchor = (anchorLine: number): number => {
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

  return (
    <>
      {/* Gutter icons — absolute overlay in editorAreaEl. These track
          scroll via the viewzone-driven re-render; they can't be portaled
          into the viewzone because they belong on the anchor row itself,
          not above it. */}
      {groups.map(({ key, anchorLine, comments }) => {
        const anchorTop = modifiedEditor.getTopForLineNumber(anchorLine) - scrollTop;
        const isCollapsed = collapsed.has(key);
        const stacked = comments.length >= 2;
        const iconShade: Shade | null = stacked ? null : (shadeById.get(comments[0]!.id) ?? 1);
        return (
          <div
            key={`icon-${key}`}
            className="absolute"
            style={{
              top: anchorTop + (lineHeight - ICON_HEIGHT_PX) / 2,
              left: iconLeft,
              pointerEvents: 'auto',
            }}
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
        // If this group contains the comment being edited, render the
        // DraftBubble alongside the BubbleStack inside the same wrapper.
        // The persisted bubble fades out (CommentBubble's own opacity
        // transition keyed off `editingId`), the DraftBubble fades in (CSS
        // `animate-fade-in`), and they overlap at the same top — read-only
        // morphs into editable in place, no DOM gap.
        const editingComment = comments.find((c) => c.id === editingId);
        return (
          <div
            key={`bubble-${key}`}
            ref={vz.wrapperRef(key)}
            className="absolute"
            style={{
              // top is imperatively driven by onDomNodeTop/onComputedHeight.
              // Start off-screen so the (briefly position-unknown) wrapper
              // can't flash in the wrong place on first mount.
              top: -9999,
              left: 0,
              right: 0,
              height: 0,
              pointerEvents: 'none',
            }}
          >
            <div
              ref={vz.innerRef(key)}
              className="absolute"
              style={{
                top: VIEWZONE_TOP_PAD_PX,
                left: bubbleLeft,
                width: bubbleWidth,
                pointerEvents: isCollapsed ? 'none' : 'auto',
                // opacity is imperatively driven by onComputedHeight; start
                // at 0 and the CSS transition smooths the per-frame updates
                // into a single coherent fade-in.
                opacity: 0,
                transition: BUBBLE_FADE,
              }}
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
              />
            </div>
            {editingComment && pendingRange && (
              <div
                ref={vz.draftRef(key)}
                className="absolute animate-fade-in"
                style={{
                  top: VIEWZONE_TOP_PAD_PX,
                  left: bubbleLeft,
                  width: bubbleWidth,
                  pointerEvents: 'auto',
                }}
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
          const tailLeftPx = tailLeftForAnchor(pendingRange.start);
          const k = draftKey;
          return (
            <div
              ref={vz.wrapperRef(k)}
              className="absolute"
              style={{
                top: -9999,
                left: 0,
                right: 0,
                height: 0,
                pointerEvents: 'none',
              }}
            >
              <div
                ref={vz.innerRef(k)}
                className="absolute"
                style={{
                  top: VIEWZONE_TOP_PAD_PX,
                  left: bubbleLeft,
                  width: bubbleWidth,
                  pointerEvents: 'auto',
                  opacity: 0,
                  transition: BUBBLE_FADE,
                }}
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
    </>
  );
}
