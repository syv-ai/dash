import { treeKey, typeAhead, type TreeKeyAction, type TreeNode } from '@renderer/lib';

/** What a list's `onKeyDown` reads of a key. */
export interface RowKeyEvent {
  key: string;
  altKey: boolean;
  metaKey: boolean;
  ctrlKey: boolean;
  timeStamp: number;
  target: EventTarget | null;
  preventDefault(): void;
}

/** What a list does for each of `treeKey`'s actions, by row index. */
export interface RowKeyHandlers {
  focus: (index: number) => void;
  /** Open or close a branch. */
  toggle?: (index: number) => void;
  /** Space: show it without leaving the list; absent, Space opens. */
  show?: (index: number) => void;
  /** Enter: open it and go into what opened. */
  open?: (index: number) => void;
}

/** The handler for `action`, and the row it acts on. */
function handlerOf(
  action: NonNullable<TreeKeyAction>,
  on: RowKeyHandlers,
): [((index: number) => void) | undefined, number] {
  if ('focus' in action) return [on.focus, action.focus];
  if ('toggle' in action) return [on.toggle, action.toggle];
  if ('show' in action) return [on.show ?? on.open, action.show];
  return [on.open, action.open];
}

/** A key that types a character: type-ahead's. Space is the list's own key. */
const types = (key: string) => key.length === 1 && key !== ' ';

/**
 * The list grammar on a list's rows (`lib/treeNav`'s `treeKey`), with the
 * type-ahead search it keeps between keys. A key on a control inside a row
 * (it has no `data-key`) stays the control's, and so does a key the list
 * has no handler for: a row that is a button still clicks.
 */
export class RowKeys {
  private typing = { text: '', at: -Infinity };

  /** Acts on `e` if it is the list's; true when it took the key. */
  handle(e: RowKeyEvent, nodes: readonly TreeNode[], on: RowKeyHandlers): boolean {
    // ⌘, Ctrl and Alt chords are commands, the dispatcher's.
    if (e.altKey || e.metaKey || e.ctrlKey) return false;
    const key = (e.target as HTMLElement | null)?.dataset?.key;
    const index = key === undefined ? -1 : nodes.findIndex((n) => n.key === key);
    if (index < 0) return false;
    if (types(e.key)) this.typing = typeAhead(this.typing, e.key, e.timeStamp);
    const action = treeKey(nodes, index, e.key, types(e.key) ? this.typing.text : undefined);
    if (!action) return false;
    const [run, at] = handlerOf(action, on);
    if (!run) return false;
    e.preventDefault();
    run(at);
    return true;
  }
}
