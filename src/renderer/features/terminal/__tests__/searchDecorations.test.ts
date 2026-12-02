import { describe, expect, it } from 'vitest';
import { opaqueRole, searchDecorations } from '../searchDecorations';

describe('opaqueRole', () => {
  it('lays a translucent token over the ground it sits on', () => {
    expect(opaqueRole('0 0% 100% / 0.5', '0 0% 0%')).toBe('#808080');
  });

  it('keeps an opaque token as it is', () => {
    expect(opaqueRole('0 100% 50%', '0 0% 0%')).toBe('#ff0000');
  });
});

describe('searchDecorations', () => {
  const tokens: Record<string, string> = {
    '--well': '0 0% 0%',
    '--select': '0 0% 100% / 0.25',
    '--focus': '240 100% 50%',
    '--ink-3': '0 0% 50%',
  };

  it('takes every colour from the role tokens, as #rrggbb', () => {
    const d = searchDecorations((t) => tokens[t] ?? '');
    expect(d.matchBackground).toBe('#404040');
    expect(d.activeMatchBorder).toBe('#0000ff');
    expect(d.matchOverviewRuler).toBe('#808080');
    for (const c of Object.values(d).filter((v) => v !== 'transparent'))
      expect(c).toMatch(/^#[0-9a-f]{6}$/);
  });

  it('falls back when a token is missing (very early in boot)', () => {
    expect(searchDecorations(() => '').matchBackground).toMatch(/^#[0-9a-f]{6}$/);
  });
});
