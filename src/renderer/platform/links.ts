import { caught } from '@shared/caught';
import { MAX_URL_LENGTH } from '@shared/links';

/**
 * Where a link the person clicked goes: a port the links feature sets at boot,
 * so a primitive or engine that shows a link needn't import the feature (and
 * the editor and stores behind it) to open one.
 */
export type LinkHandler = (url: string, options?: LinkOptions) => Promise<void>;

export interface LinkOptions {
  /** What the link showed, where it isn't its URL (an OSC 8 link's text); main asks when it names another target. */
  text?: string;
}

let handler: LinkHandler | null = null;

/** Sets the handler; the returned release clears it unless another has taken its place. */
export function setLinkHandler(next: LinkHandler): () => void {
  handler = next;
  return () => {
    if (handler === next) handler = null;
  };
}

/** Opens `url` through main's link opener: the port every link in the renderer opens through. */
export function openLink(url: string, options?: LinkOptions): Promise<void> {
  // Cut text can't be its link, so main asks about it rather than refusing it.
  const text = options?.text?.slice(0, MAX_URL_LENGTH + 1);
  if (handler) return handler(url, options && { ...options, text });
  caught('links.unset', new Error(), 'a link was clicked before the links module set its handler');
  return Promise.resolve();
}
