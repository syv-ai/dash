import { createElement } from 'react';
import { describe, expect, it } from 'vitest';
import { wrapping } from '../../__tests__/helpers/markup';
import { ToastView } from '../ToastView';

describe('ToastView', () => {
  it('keeps the line breaks of its description', () => {
    const description = 'error: Could not read f81c\nfatal: Failed to traverse parents';
    const toast = createElement(ToastView, {
      id: 't',
      kind: 'error',
      title: 'Could not push',
      description,
      onDismiss: () => {},
    });
    expect(wrapping(toast, description).classes).toContain('whitespace-pre-line');
  });
});
