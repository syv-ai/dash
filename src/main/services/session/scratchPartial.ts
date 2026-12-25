import * as crypto from 'crypto';

/**
 * What is only ever deleted: a copy under way or cut short by a quit, whose
 * source is still there, a source whose copy has arrived, or a link not yet
 * swapped in for the one beside it.
 */
export const PARTIAL_NAME = /\.[0-9a-f]{8}\.dash-partial$/;

/** A free `PARTIAL_NAME` beside `file`. */
export const partialName = (file: string): string =>
  `${file}.${crypto.randomBytes(4).toString('hex')}.dash-partial`;

/** What the older of two files with one name has after it, before any number. */
export const BESIDE = '.before-restart';
