import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { chord } from '@shared/keyChord';
import { chordKeys } from '@renderer/lib';
import type { Teardown } from '@renderer/platform';
import { commands } from '@renderer/state/keyboard';
import { useSettings } from '@renderer/state/settings';
import { inspectorCommands } from '../commands';
import { REVIEW_VIEWS, viewOf } from '../sidebarViews';
import { useViewKeys } from '../useViewKeys';

describe("review mode's tab row", () => {
  it('is Overview, Files, Threads and History', () => {
    expect(REVIEW_VIEWS.map((id) => viewOf(id).label)).toEqual([
      'Overview',
      'Files',
      'Threads',
      'History',
    ]);
  });
});

describe("the views' keys", () => {
  const teardowns: Teardown[] = [];
  beforeEach(() => {
    teardowns.push(commands.register(inspectorCommands));
  });
  afterEach(() => {
    for (const teardown of teardowns.splice(0).reverse()) teardown();
    useSettings.setState({ keybindings: {} });
  });

  /** What the tabs read on a render. */
  const rendered = () => {
    let keys: ReturnType<typeof useViewKeys> = {};
    const Probe = () => {
      keys = useViewKeys();
      return null;
    };
    renderToStaticMarkup(createElement(Probe));
    return keys;
  };

  it('are each view command’s chord, and Details’', () => {
    useSettings.setState({
      keybindings: { 'view.history': ['Meta+Alt+h'], 'view.details': ['Meta+Alt+d'] },
    });
    const keys = rendered();
    expect(keys.history).toEqual(chordKeys(chord('Meta+Alt+h')));
    expect(keys.details).toEqual(chordKeys(chord('Meta+Alt+d')));
    expect(keys.files).toBeUndefined();
  });
});
