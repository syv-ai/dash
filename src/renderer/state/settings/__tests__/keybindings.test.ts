import { describe, expect, it } from 'vitest';
import { decodeKeyOverrides } from '../keybindings';

describe('decodeKeyOverrides', () => {
  it('reads nothing stored, unparsable JSON or a value that is no chord list as no overrides', () => {
    for (const raw of [null, 'not json', '{"x":3}', '[]', '"Meta+w"']) {
      expect(decodeKeyOverrides(raw, 'darwin'), String(raw)).toEqual({});
    }
  });

  it('keeps each override as written, an id no command has yet included', () => {
    expect(decodeKeyOverrides('{"tab.close":["Meta+w"],"nope":[]}', 'darwin')).toEqual({
      'tab.close': ['Meta+w'],
      nope: [],
    });
  });

  it('drops an override holding a chord it cannot read, so the default applies', () => {
    expect(
      decodeKeyOverrides('{"tab.close":["Hyper+w","Meta+w"],"task.new":["Meta+n",3]}', 'linux'),
    ).toEqual({});
  });
});
