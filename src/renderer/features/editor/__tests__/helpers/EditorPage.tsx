import type { ReactElement } from 'react';
import { act, render } from '@testing-library/react';
import { vi } from 'vitest';
import { filesModule } from '@renderer/features/files';
import { runInit } from '@renderer/platform';
import { makeElectronApiMock } from '@renderer/platform/__tests__/helpers/electronApiMock';
import { ClipboardWriteProvider } from '@renderer/ui/blocks';
import { useProjects } from '@renderer/state/projects';
import type { Task } from '@shared/types';
import { EditorGroups } from '../../EditorGroups';
import { useEditorWorkspace } from '../../useEditorWorkspace';
import { useEditors } from '../../editorsStore';
import { useEditorTabs } from '../../editorTabsStore';
import { editorWorkspaceModule } from '../../workspace';

/*
 * A task's editor as its sidebar mounts it, on the real stores. Main is fake
 * (each version of a file reads as its own text), and so is Monaco's widget:
 * a test mocks `../monaco-workers` with `pageMonaco`, and `../lsp` and
 * `../linkOpener` away.
 */

const TASK = { id: 't1', projectId: 'p1', path: '/wt/t1', archivedAt: null } as unknown as Task;

/** In every version of the tree. */
const SCRIPTED = ['scripted.html', 'scripted2.html', 'scripted.md'];
const FILES = ['a.html', 'a.md', 'b.html', 'b.md', 'b.ts', 'c.md', 'c.ts', ...SCRIPTED];

/** The task's workspace, its editor open. */
export const usePageWorkspace = () =>
  useEditorWorkspace({
    tabsKey: TASK.id,
    cwd: TASK.path,
    projectId: TASK.projectId,
    editorOpen: true,
    historyShown: false,
  });

const Page = () => (
  <EditorGroups ws={usePageWorkspace()} terminalTheme={{}} isDark onNavigateToComment={() => {}} />
);

/** What waits on main's answers has rendered. */
export const settle = () => act(() => new Promise<void>((done) => setTimeout(done, 20)));

/** Mounts the task's editor (or `ui` around it), open with no tabs; `stop` ends it. */
export async function openEditorPage(ui: ReactElement = <Page />) {
  /** The pages main was asked to run. */
  const served: { html: string; version: string }[] = [];
  const text = (originalContent: string, workingContent = originalContent) =>
    Promise.resolve({
      success: true,
      data: {
        originalContent,
        workingContent,
        modifiedContent: workingContent,
        mtimeMs: 1,
        sizeBytes: 1,
        isBinary: false,
        isLargeFile: false,
        language: '',
      },
    });
  window.electronAPI = makeElectronApiMock({
    'editor:readWorking': ({ filePath }: { filePath: string }) =>
      text(SCRIPTED.includes(filePath) ? `<script>go('${filePath}')</script>` : '# On disk'),
    'editor:blame': () => Promise.resolve({ success: true, data: [] }),
    'lsp:status': () => Promise.resolve({ success: true, data: null }),
    'editor:readCommit': ({ filePath, hash }: { filePath: string; hash: string }) =>
      text(SCRIPTED.includes(filePath) ? `<script>go('${hash}')</script>` : '# In the commit'),
    'editor:servePage': (asked: { html: string; version: string }) => {
      served.push(asked);
      return Promise.resolve({
        success: true,
        data: { address: `dash-page://${served.length}/` },
      });
    },
    'editor:dropPage': () => {},
    'editor:listRepoFiles': () =>
      Promise.resolve({ success: true, data: { files: FILES, dirs: [] } }),
    'editor:listFilesInCommit': () => Promise.resolve({ success: true, data: [] }),
  }) as unknown as typeof window.electronAPI;
  // happy-dom rejects a cancelled animation, which a browser's caller may leave be.
  vi.spyOn(window, 'matchMedia').mockReturnValue({
    matches: true,
    addEventListener() {},
    removeEventListener() {},
  } as unknown as MediaQueryList);
  // The stores outlive a test's page.
  useEditorTabs.setState({ layouts: {}, reveal: null, closed: {}, shown: {} });
  useEditors.setState({ byCwd: {} });
  useProjects.setState({
    tasksByProject: { p1: [TASK] },
    activeProjectId: 'p1',
    activeTaskId: TASK.id,
  });
  const stop = runInit((scope) => {
    filesModule.init(scope);
    editorWorkspaceModule.init(scope);
  });
  useEditors.getState().open({ cwd: TASK.path, filePath: '' });
  render(<ClipboardWriteProvider value={() => {}}>{ui}</ClipboardWriteProvider>);
  await settle();
  return { task: TASK, stop, served };
}
