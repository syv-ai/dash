/** A page on claude.ai that a conversation made, changed or was given. */
export interface Artifact {
  url: string;
  /** Empty where the session never said it. */
  title: string;
}
