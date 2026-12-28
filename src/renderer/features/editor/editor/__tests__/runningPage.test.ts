// @vitest-environment happy-dom
import { expect, it, vi } from 'vitest';
import { runningDocument } from '../previewDocument';

it('has the field that had the keyboard take it again as it comes back to the page', async () => {
  const [, script] = /<script>([^]*?)<\/script>/.exec(runningDocument('')) ?? [];
  new Function(script!)();
  document.body.innerHTML = '<input id="a"><input id="b">';
  const field = document.querySelector<HTMLInputElement>('#b')!;
  const comesBack = () => window.dispatchEvent(new Event('focus'));
  const hasFocus = vi.spyOn(document, 'hasFocus');
  const settled = () => new Promise((done) => setTimeout(done));

  field.focus();
  hasFocus.mockReturnValue(false);
  field.blur();
  await settled();
  comesBack();
  expect(document.activeElement).toBe(field);

  // Refused as it comes back, it takes it at the first key.
  const refused = vi.spyOn(field, 'focus').mockImplementationOnce(() => {});
  hasFocus.mockReturnValue(false);
  field.blur();
  await settled();
  comesBack();
  expect(document.activeElement).toBe(document.body);
  document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }));
  expect(document.activeElement).toBe(field);
  refused.mockRestore();

  // Left by the person or the page while the page has the keyboard, it stays left.
  hasFocus.mockReturnValue(true);
  field.blur();
  await settled();
  comesBack();
  expect(document.activeElement).toBe(document.body);
});
