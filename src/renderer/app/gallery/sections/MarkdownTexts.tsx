import { Markdown } from '@renderer/ui/blocks';
import { Section } from '../GalleryParts';

const TEXT = `## The fix

\`shouldRetry\` looks at the **result** as well as the count.

### Why

- A pass ends the test at once, however many attempts it has left
- A failure still gets its retries:
  1. each attempt is printed,
  2. the last one counts.

A few checks:

- [x] Unit tests

- [ ] The nightly suite

\`\`\`ts
// A pass is final.
if (result.passed) return false;
\`\`\`

\`\`\`bash
CI=1 pnpm test --reporter=dot | tail -n 20
\`\`\`

> A retry should tell you something new.

The rule is in [the docs](https://example.com).`;

/** Rendered Markdown at both its sizes. */
export function MarkdownTexts() {
  return (
    <Section title="Markdown · CodeBlock">
      <div className="grid grid-cols-2 gap-8">
        <div className="type-body">
          <Markdown text={TEXT} />
        </div>
        <div className="type-prose">
          <Markdown text={TEXT} size="prose" />
        </div>
      </div>
    </Section>
  );
}
