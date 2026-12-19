import React, { useState } from 'react';
import { Bot, Copy, FileCode2, Hash, Link2, MessageSquare } from 'lucide-react';
import type { editor as monacoEditor } from 'monaco-editor';
import type { BoundEditor } from '../binding/EditorController';
import type { ContextClickExtension } from '../binding/extensions/contextClick';
import type { Compose, NoComment } from '../paneLayers';
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from '@renderer/ui/primitives';
import { absolutePath, fileRef, isOutsideWorktree } from '@renderer/features/files';
import { copyText as copy } from '@renderer/platform';
import type { LineRange } from '@shared/lineRange';
import { selectionLines } from '../selectionLines';

interface Props {
  cwd: string;
  filePath: string;
  editor: BoundEditor | null;
  /** Which side and line the latest right-click hit. */
  click: ContextClickExtension;
  /** Write a note or comment on the lines a right-click names (the file's
   *  modified side only); absent where comments are off. */
  compose?: Compose;
  /** The editor area. Must accept a ref (it becomes the right-click trigger). */
  children: React.ReactElement;
}

interface Target {
  side: 'original' | 'modified';
  lines: LineRange | null;
  selectedText: string;
}

/** The lines a right-click refers to: the selection when the click landed in it,
 *  else the clicked line. */
function targetLines(ed: monacoEditor.ICodeEditor, clickedLine: number | null): LineRange | null {
  const sel = ed.getSelection();
  if (sel && !sel.isEmpty()) {
    const lines = selectionLines(sel);
    const inside = clickedLine === null || (clickedLine >= lines.start && clickedLine <= lines.end);
    if (inside) return lines;
  }
  return clickedLine === null ? null : { start: clickedLine, end: clickedLine };
}

/**
 * Right-click menu for the diff editor: add a comment or a note on the
 * selection or the clicked line, or on the file (Add comment stays, disabled,
 * outside a PR view); copy a `path:line` reference, the relative or absolute path, or
 * the selected text. Replaces Monaco's own menu, which is turned off.
 */
export function EditorContextMenu({ cwd, filePath, editor, click, compose, children }: Props) {
  const [target, setTarget] = useState<Target | null>(null);

  function onOpenChange(open: boolean) {
    if (!open || !editor) return;
    const at = click.take() ?? { side: 'modified' as const, line: null };
    const ed = at.side === 'original' ? editor.original : editor.modified;
    const sel = ed.getSelection();
    const model = ed.getModel();
    setTarget({
      side: at.side,
      lines: targetLines(ed, at.line),
      selectedText: sel && model && !sel.isEmpty() ? model.getValueInRange(sel) : '',
    });
  }

  const ref = target ? fileRef(filePath, target.lines) : filePath;
  const base = target?.side === 'original' ? ' (base)' : '';

  return (
    <ContextMenu onOpenChange={onOpenChange}>
      <ContextMenuTrigger asChild>{children}</ContextMenuTrigger>
      <ContextMenuContent className="min-w-56">
        {compose && target?.side === 'modified' && (
          <ComposeItems compose={compose} lines={target.lines} />
        )}
        {target?.lines && (
          <ContextMenuItem onSelect={() => copy(ref, 'reference')}>
            <Hash size={13} strokeWidth={1.8} className="text-icon" />
            <span className="flex-1">Copy path:line{base}</span>
            <span className="text-xs text-ink-3 truncate max-w-48">
              :{ref.slice(filePath.length + 1)}
            </span>
          </ContextMenuItem>
        )}
        {!isOutsideWorktree(filePath) && (
          <ContextMenuItem onSelect={() => copy(filePath, 'relative path')}>
            <FileCode2 size={13} strokeWidth={1.8} className="text-icon" />
            Copy relative path
          </ContextMenuItem>
        )}
        <ContextMenuItem onSelect={() => copy(absolutePath(cwd, filePath), 'absolute path')}>
          <Link2 size={13} strokeWidth={1.8} className="text-icon" />
          Copy absolute path
        </ContextMenuItem>
        {target?.selectedText && (
          <>
            <ContextMenuSeparator />
            <ContextMenuItem onSelect={() => copy(target.selectedText, 'selection')}>
              <Copy size={13} strokeWidth={1.8} className="text-icon" />
              Copy
            </ContextMenuItem>
          </>
        )}
      </ContextMenuContent>
    </ContextMenu>
  );
}

const NO_COMMENT: Record<NoComment, string> = {
  'no-pr': 'Comments need a pull request',
  'not-in-pr': 'Not changed in this PR',
};

function ComposeItems({ compose, lines }: { compose: Compose; lines: LineRange | null }) {
  const off = compose.noComment !== null;
  // Said once, on the first comment item.
  const why = compose.noComment && (
    <span className="type-caption">{NO_COMMENT[compose.noComment]}</span>
  );
  return (
    <>
      {lines && (
        <>
          <ContextMenuItem disabled={off} onSelect={() => compose.onCompose(lines, 'comment')}>
            <MessageSquare size={14} strokeWidth={1.8} className="text-icon" />
            <span className="flex-1">Add comment here</span>
            {why}
          </ContextMenuItem>
          <ContextMenuItem onSelect={() => compose.onCompose(lines, 'note')}>
            <Bot size={14} strokeWidth={1.8} className="text-icon" />
            Add note here
          </ContextMenuItem>
        </>
      )}
      <ContextMenuItem disabled={off} onSelect={() => compose.onCompose('file', 'comment')}>
        <MessageSquare size={14} strokeWidth={1.8} className="text-icon" />
        <span className="flex-1">Add comment on file</span>
        {!lines && why}
      </ContextMenuItem>
      <ContextMenuItem onSelect={() => compose.onCompose('file', 'note')}>
        <Bot size={14} strokeWidth={1.8} className="text-icon" />
        Add note on file
      </ContextMenuItem>
      <ContextMenuSeparator />
    </>
  );
}
