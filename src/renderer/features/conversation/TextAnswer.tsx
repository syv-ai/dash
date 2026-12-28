import { Button, Textarea } from '@renderer/ui/primitives';
import { TAKES_KEYS } from './dockFocus';
import { usePanelDraft } from './panelDraftStore';
import { PanelFooter, type PanelProps } from './PanelFooter';

/** A panel answered in the person's own words, from what stands there already. */
export function TextAnswer({
  taskId,
  rev,
  disabled,
  act,
  initial,
}: Pick<PanelProps, 'taskId' | 'rev' | 'disabled' | 'act'> & { initial: string }) {
  const [text, setText] = usePanelDraft({ taskId, rev }, 'answer', () => initial);
  const submit = () => {
    if (!disabled && text.trim()) act({ do: 'enter', text });
  };
  return (
    <>
      <Textarea
        {...TAKES_KEYS}
        autoGrow={{ minRows: 2, maxRows: 10 }}
        aria-label="Your answer"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === 'Escape' && !disabled) act({ do: 'cancel' });
          else if (e.key === 'Enter' && !e.shiftKey) submit();
          else return;
          e.preventDefault();
        }}
      />
      <PanelFooter>
        <Button variant="ghost" size="sm" disabled={disabled} onClick={() => act({ do: 'cancel' })}>
          Back
        </Button>
        <Button size="sm" disabled={disabled || !text.trim()} onClick={submit}>
          Submit
        </Button>
      </PanelFooter>
    </>
  );
}
