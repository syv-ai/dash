/**
 * Where a link the person clicked goes: a port the links feature sets at boot,
 * so a primitive or engine that shows a link needn't import the feature (and
 * the editor and stores behind it) to open one.
 */
export type LinkHandler = (url: string) => Promise<void>;

let handler: LinkHandler | null = null;

/** Sets the handler, or clears it with null; the links module does both. */
export function setLinkHandler(next: LinkHandler | null): void {
  handler = next;
}

/**
 * Opens `url` through main's link opener (D167); nothing before a handler is set.
 * @public Its callers are rewired in links step 7, which drops this tag.
 */
export function openLink(url: string): Promise<void> {
  return handler ? handler(url) : Promise.resolve();
}
