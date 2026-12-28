/** A page on claude.ai that a conversation made, changed or was given. */
export interface Artifact {
  url: string;
  /** Empty where the session never said it. */
  title: string;
  /** The person took it off the conversation, which hasn't named it since. */
  isDetached: boolean;
}
