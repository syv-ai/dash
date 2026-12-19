import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  installWindow,
  makeElectronApiMock,
  resetWindow,
} from '@renderer/platform/__tests__/helpers/electronApiMock';
import { WIZARD_FEATURE_IDS } from '@shared/wizards';
import type { Project, Task } from '@shared/types';
import { useProjects } from '@renderer/state/projects';
import { kickWizards } from '../wizardKick';

vi.mock('@renderer/platform/toast', () => ({ toast: { error: vi.fn() } }));
vi.mock('@renderer/platform/sounds', () => ({ playPeonSound: vi.fn() }));

const proj = (id: string, name = id): Project => ({ id, name, path: `/p/${id}` }) as Project;
const task = (id: string): Task =>
  ({ id, projectId: 'p1', name: `name-${id}`, path: `/w/${id}` }) as Task;

let api: ReturnType<typeof makeElectronApiMock> & Record<string, ReturnType<typeof vi.fn>>;
let stop: () => void;
const requests = () =>
  api['wizard:requestStart']!.mock.calls.map(([r]) => `${r.featureId}:${r.taskId}`);

beforeEach(() => {
  api = makeElectronApiMock() as typeof api;
  api['wizard:requestStart'] = vi.fn(() => Promise.resolve({ success: true }));
  installWindow(api);
  useProjects.setState({
    projects: [proj('p1')],
    tasksByProject: { p1: [task('t1'), task('t2')] },
    activeProjectId: 'p1',
    activeTaskId: null,
  });
  stop = kickWizards();
});
afterEach(() => {
  stop();
  resetWindow();
});

describe('kickWizards', () => {
  it("activating a task requests each feature's wizard once", () => {
    useProjects.setState({ activeTaskId: 't1' });
    expect(requests()).toEqual(WIZARD_FEATURE_IDS.map((f) => `${f}:t1`));
    expect(api['wizard:requestStart']).toHaveBeenCalledWith(
      expect.objectContaining({ projectId: 'p1', cwd: '/w/t1' }),
    );
  });

  it('a project edit does not request again', () => {
    useProjects.setState({ activeTaskId: 't1' });
    useProjects.setState({ projects: [proj('p1', 'renamed')] });
    useProjects.setState({ projects: [proj('p1', 'again')] });
    expect(requests()).toHaveLength(WIZARD_FEATURE_IDS.length);
  });

  it('two activations in a row do not double-request', () => {
    useProjects.setState({ activeTaskId: 't1' });
    useProjects.setState({ activeTaskId: 't1' });
    useProjects.setState({ tasksByProject: { p1: [task('t1'), task('t2')] } });
    expect(requests()).toHaveLength(WIZARD_FEATURE_IDS.length);
  });

  it('a task restored before its project lists waits for it', () => {
    useProjects.setState({ projects: [], activeTaskId: 't2' });
    expect(api['wizard:requestStart']).not.toHaveBeenCalled();
    useProjects.setState({ projects: [proj('p1')] });
    expect(requests()).toEqual(WIZARD_FEATURE_IDS.map((f) => `${f}:t2`));
  });
});
