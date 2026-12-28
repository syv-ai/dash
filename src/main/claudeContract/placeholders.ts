/*
 * What stands for a long paste or a picture, in the box and in a kept prompt:
 * `[Pasted text #1 +3 lines]`, `[Image #1]`.
 */
const PASTE = 'Pasted text';
const PICTURE = 'Image';
const startOf = (what: string) => `\\[(?:${what}) #\\d+`;
const endOf = (count: string) => `(?: \\+${count} lines?)?\\]`;
const unspaced = (source: string) => source.replace(/ /g, '');

/** A placeholder; a text split at it keeps each as a part of its own. */
export const PLACEHOLDER = new RegExp(`(${startOf(`${PASTE}|${PICTURE}`)}${endOf('\\d+')})`);
/** How one begins, for a box that may wrap the rest of it. */
export const PLACEHOLDER_START = new RegExp(startOf(`${PASTE}|${PICTURE}`));
/** A paste's at the start of a text without its spaces, and how many line breaks it says the paste has. */
export const UNSPACED_PASTE = new RegExp(`^${unspaced(startOf(PASTE) + endOf('(\\d+)'))}`);
/** Every picture's in such a text. */
export const UNSPACED_IMAGE = new RegExp(unspaced(`${startOf(PICTURE)}\\]`), 'g');
