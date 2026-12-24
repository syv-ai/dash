// @vitest-environment happy-dom
import { Suspense } from 'react';
import { act, fireEvent, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  openEditorPage,
  settle,
  usePageWorkspace,
} from '@renderer/features/editor/__tests__/helpers/EditorPage';
import { EditorGroups, loadEditorGroups } from '@renderer/features/editor/views';
import { selectActiveTask, useProjects } from '@renderer/state/projects';
import { useSidebarNavigation } from '../useSidebarNavigation';

vi.mock('@renderer/features/editor/monaco-workers', async () => ({
  monaco: (await import('@renderer/features/editor/__tests__/helpers/pageMonaco')).pageMonaco(),
}));
vi.mock('@renderer/features/editor/lsp', () => ({ installLsp: () => {} }));
vi.mock('@renderer/features/editor/linkOpener', () => ({ installLinkOpener: () => {} }));

/** The expanded sidebar's navigation beside its editor, with a button for each row's open. */
function Expanded() {
  const ws = usePageWorkspace();
  const nav = useSidebarNavigation({
    task: useProjects(selectActiveTask)!,
    ws,
    expanded: true,
    scope: 'changed',
    files: [],
    onOpenEditor: () => {},
    onNarrow: () => {},
    onViewDiff: () => {},
    onCloseEditor: () => {},
  });
  return (
    <Suspense>
      <button onClick={() => nav.openChange('a.md', false)}>Change</button>
      <button onClick={() => nav.openChange('a.md', true)}>Staged change</button>
      <button onClick={() => nav.openFile('b.md')}>File</button>
      <EditorGroups ws={ws} terminalTheme={{}} isDark onNavigateToComment={() => {}} />
    </Suspense>
  );
}

let page: Awaited<ReturnType<typeof openEditorPage>>;
beforeEach(async () => {
  await loadEditorGroups();
  page = await openEditorPage(<Expanded />);
});
afterEach(() => {
  page.stop();
  localStorage.clear();
});

const press = async (name: string | RegExp) => {
  act(() => void fireEvent.click(screen.getByRole('button', { name })));
  await settle();
};
const toggle = () => press(/^Show (source|rendered preview)$/);
const rendered = () => screen.queryByRole('group', { name: 'Rendered preview' }) !== null;

it.each(['Change', 'Staged change'])(
  'opens a %s in its source, whose toggle leaves the files opened to read rendered',
  async (change) => {
    await press('File');
    await toggle();
    expect(rendered()).toBe(true);

    await press(change);
    expect(rendered()).toBe(false);
    await toggle();
    expect(rendered()).toBe(true);
    await toggle();
    await press('File');
    expect(rendered()).toBe(true);
  },
);
