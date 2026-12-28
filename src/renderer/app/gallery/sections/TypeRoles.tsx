import { Section } from '../GalleryParts';

/** The type roles, each named in its own style. */
export function TypeRoles() {
  return (
    <Section title="Type roles">
      <div className="grid gap-2">
        <p className="type-title">type-title · Delete task</p>
        <p className="type-heading">type-heading · Session</p>
        <p className="type-subheading">type-subheading · Staged</p>
        <p className="type-label">type-label · Last active</p>
        <p className="type-body">type-body · Fix the flaky test in the runner.</p>
        <p className="type-prose">type-prose · The runner retried the test twice.</p>
        <p className="type-prose-heading">type-prose-heading · What I changed</p>
        <p className="type-caption">type-caption · 4 minutes ago</p>
      </div>
    </Section>
  );
}
