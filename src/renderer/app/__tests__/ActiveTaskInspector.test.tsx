// @vitest-environment happy-dom
import { Suspense, type ComponentProps } from 'react';
import { act, fireEvent, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useEditorTabs } from '@renderer/features/editor';
import {
  openEditorPage,
  settle,
  usePageWorkspace,
} from '@renderer/features/editor/__tests__/helpers/EditorPage';
import { EditorGroups, loadEditorGroups } from '@renderer/features/editor/views';
import type { RightInspector } from '@renderer/features/inspector/views';
import { ActiveTaskInspector } from '../ActiveTaskInspector';

vi.mock('@renderer/features/editor/monaco-workers', async () => ({
  monaco: (await import('@renderer/features/editor/__tests__/helpers/pageMonaco')).pageMonaco(),
}));
vi.mock('@renderer/features/editor/lsp', () => ({ installLsp: () => {} }));
vi.mock('@renderer/features/editor/linkOpener', () => ({ installLinkOpener: () => {} }));

/** The sidebar as far as a change's row (its virtual list lays out none here) and the editor. */
function Sidebar({ onViewDiff }: ComponentProps<typeof RightInspector>) {
  return (
    <Suspense>
      <button onClick={() => onViewDiff('a.md', false)}>Change</button>
      <EditorGroups
        ws={usePageWorkspace()}
        terminalTheme={{}}
        isDark
        onNavigateToComment={() => {}}
      />
    </Suspense>
  );
}
vi.mock('@renderer/features/inspector/views', () => ({
  RightInspector: (props: ComponentProps<typeof RightInspector>) => <Sidebar {...props} />,
}));

let page: Awaited<ReturnType<typeof openEditorPage>>;
beforeEach(async () => {
  await loadEditorGroups();
  page = await openEditorPage(<ActiveTaskInspector railed={false} />);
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

it('opens a change in its source with the rendered preview on', async () => {
  act(() => useEditorTabs.getState().open('t1', 'b.md'));
  await settle();
  await toggle();
  expect(rendered()).toBe(true);
  await press('Change');
  expect(rendered()).toBe(false);
});
