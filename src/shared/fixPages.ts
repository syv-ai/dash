/**
 * The pages Dash links beside a failure for its fix (`IpcResponse.link`): a
 * closed list Dash chose, so no URL a server or git wrote can become a link.
 */
export const FIX_PAGES = [
  /** Azure DevOps' own page for an expired SSH key, the one its refusal names. */
  'https://aka.ms/ado-ssh-public-key-expired',
] as const;

export type FixPage = (typeof FIX_PAGES)[number];

/** Whether `url` is one of `FIX_PAGES`: checked again wherever a link is drawn. */
export const isFixPage = (url: unknown): url is FixPage =>
  (FIX_PAGES as readonly unknown[]).includes(url);
