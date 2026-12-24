import { describe, expect, it } from 'vitest';
import { resolveLevels } from '../settingLevels';
import { hiddenTabs, tabChoice, withTabChoice } from '../sidebarTabs';

describe('resolveLevels', () => {
  it('takes the narrowest level that sets a value, and says which', () => {
    expect(resolveLevels({ task: 1, project: 2, app: 3 })).toEqual({ value: 1, from: 'task' });
    expect(resolveLevels({ project: 2, app: 3 })).toEqual({ value: 2, from: 'project' });
    expect(resolveLevels({ task: null, project: undefined, app: 3 })).toEqual({
      value: 3,
      from: 'app',
    });
  });

  it('takes a falsy value as set', () => {
    expect(resolveLevels({ task: false, app: true })).toEqual({ value: false, from: 'task' });
    expect(resolveLevels({ project: '', app: 'a' })).toEqual({ value: '', from: 'project' });
  });
});

describe('the tabs hidden', () => {
  it('is settled tab by tab, so one level can hide one and leave the rest', () => {
    const levels = {
      app: { prs: 'hide', issues: 'hide' },
      project: { issues: 'show', history: 'hide' },
      task: { agent: 'hide' },
    } as const;
    expect(hiddenTabs(levels)).toEqual(['history', 'agent', 'prs']);
    expect(tabChoice(levels, 'issues')).toEqual({ value: 'show', from: 'project' });
    expect(tabChoice(levels, 'prs')).toEqual({ value: 'hide', from: 'app' });
  });

  it('is none until a level hides one', () => {
    expect(hiddenTabs({ app: {} })).toEqual([]);
  });

  it('a choice left to the wider levels leaves the others as they were', () => {
    const own = withTabChoice({ prs: 'hide' }, 'history', 'show');
    expect(own).toEqual({ prs: 'hide', history: 'show' });
    expect(withTabChoice(own, 'prs', undefined)).toEqual({ history: 'show' });
  });
});
