import {
  Avatar,
  Badge,
  Card,
  Collapsible,
  CollapsibleContent,
  Input,
  Textarea,
} from '@renderer/ui/primitives';
import { DetailItem, DetailList, DetailSection } from '@renderer/ui/blocks';
import { DisclosureButton, Expandable } from '@renderer/ui/components';
import { Section } from '../GalleryParts';

/** Every fold: a band in a view, a card's header, a form's optional fields.
 *  Type in a field, fold it and unfold it: the text is still there. */
export function Disclosures() {
  return (
    <Section title="DetailSection · DisclosureButton · Expandable">
      <div>
        <DetailSection title="Checks" summary="2" collapsible closedHint={<Badge>passing</Badge>}>
          <DetailList>
            <DetailItem label="Build">passing</DetailItem>
            <DetailItem label="Lint">passing</DetailItem>
          </DetailList>
        </DetailSection>
        <DetailSection title="Context prompt" collapsible defaultOpen={false}>
          <Input aria-label="Fold keeps this" placeholder="Type, fold, unfold" />
        </DetailSection>
      </div>
      <Collapsible asChild>
        <Card padding="none">
          <header className="flex min-w-0 items-start gap-1.5 p-1.5">
            <DisclosureButton>
              <span className="flex h-7 min-w-0 items-center gap-2">
                <Avatar name="Ann Reviewer" />
                <span className="type-heading truncate">Ann Reviewer</span>
                <span className="type-caption">2 replies</span>
              </span>
            </DisclosureButton>
          </header>
          <CollapsibleContent>
            <div className="border-t border-line px-4 pt-3.5 pb-3 type-body">
              Rename this; the old name reads as a verb.
            </div>
          </CollapsibleContent>
        </Card>
      </Collapsible>
      <Expandable label="Advanced" hint="optional">
        <Textarea aria-label="Extra arguments" rows={2} placeholder="--verbose" />
      </Expandable>
    </Section>
  );
}
