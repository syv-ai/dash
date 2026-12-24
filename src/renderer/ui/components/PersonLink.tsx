import { TextLink } from '@renderer/ui/primitives';

/** A person, linked to their page on the forge when it has one. */
export function PersonLink({ name, url }: { name: string; url: string | null }) {
  return url ? (
    <TextLink href={url} title={`${name}'s profile`}>
      {name}
    </TextLink>
  ) : (
    <span>{name}</span>
  );
}
