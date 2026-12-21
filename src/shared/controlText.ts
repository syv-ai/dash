// C0 controls but tab and newline, DEL, and C1: text from outside (an issue's
// body) holding ESC[201~ would end the bracketed paste early and let its next
// newline submit the prompt; any other control would drive the terminal.
// eslint-disable-next-line no-control-regex
const CONTROL = /[\x00-\x08\x0b-\x1f\x7f-\x9f]/g;

/** `text` with its line breaks as `\n` and no other control character. */
export function withoutControlChars(text: string): string {
  return text.replace(/\r\n?/g, '\n').replace(CONTROL, '');
}
