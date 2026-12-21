// The package's own typings declare it under the name it had before turndown
// forked it (`domino`), so its own name has none.
declare module '@mixmark-io/domino' {
  /** An HTML document parsed from `html` as a browser would. */
  export function createDocument(html?: string): Document;
}
