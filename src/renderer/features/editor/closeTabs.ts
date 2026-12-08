import { absolutePath } from '@renderer/features/files';
import { confirm } from '@renderer/platform';
import { isDirty, workingUri } from './models';
import type { GroupIndex } from './tabs/editorLayout';
import type { EditorWorkspace } from './useEditorWorkspace';

/** What closing tabs reads and does of an editor's workspace. */
export type TabCloser = Pick<EditorWorkspace, 'layout' | 'cwd' | 'closeTabs'>;

/**
 * Closes `paths` in `group`. A file's last tab takes its unsaved edits with
 * it, so that asks first, once for every such file; `onEmpty` when no tab is
 * left open.
 */
export async function closeEditorTabs(
  ws: TabCloser,
  group: GroupIndex,
  paths: string[],
  onEmpty?: () => void,
): Promise<void> {
  const { layout, cwd } = ws;
  const other = layout.groups.find((_, i) => i !== group);
  const losing = paths.filter(
    (p) => !other?.tabs.includes(p) && isDirty(workingUri(absolutePath(cwd, p))),
  );
  if (losing.length > 0) {
    const discard = await confirm({
      message:
        losing.length === 1
          ? `Discard unsaved changes to ${losing[0]}?`
          : `Discard unsaved changes to ${losing.length} files?`,
      confirmLabel: 'Discard',
      destructive: true,
    });
    if (!discard) return;
  }
  ws.closeTabs(group, paths);
  const left = layout.groups.flatMap((g, i) =>
    i === group ? g.tabs.filter((p) => !paths.includes(p)) : g.tabs,
  );
  if (left.length === 0) onEmpty?.();
}
