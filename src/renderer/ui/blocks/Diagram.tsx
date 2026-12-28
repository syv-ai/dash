import { Suspense, use, useState } from 'react';
import { Maximize2 } from 'lucide-react';
import { IconButton } from '@renderer/ui/components';
import { useMeasure, usePageTheme } from '@renderer/ui/hooks';
import { Button, Fade } from '@renderer/ui/primitives';
import { CodeBlock } from './CodeBlock';
import { CopyButton } from './CopyButton';
import { Dialog, DialogBody, DialogHeader } from './Dialog';
import { drawDiagram, type Drawing } from './drawDiagram';

interface DiagramProps {
  /** Mermaid's text. */
  source: string;
  size?: 'compact' | 'prose';
}

/**
 * A Mermaid diagram as a picture in the theme's colours: its text while it is
 * drawn, and where it can't be, or would be too small to read in the room it
 * has, with what it needs.
 */
export function Diagram(props: DiagramProps) {
  return (
    <Suspense fallback={<Source {...props} />}>
      <Drawn {...props} />
    </Suspense>
  );
}

const Source = ({ source, size }: DiagramProps) => (
  <CodeBlock code={source} lang="mermaid" size={size} />
);

/** The least of its own size a diagram is still read at. */
const LEAST_SCALE = 0.7;

function Drawn({ source, size }: DiagramProps) {
  const drawing = use(drawDiagram(source, usePageTheme()));
  const [ref, room] = useMeasure<HTMLDivElement>();
  const [isOpen, setIsOpen] = useState(false);
  const needs = drawing.kind === 'drawn' ? Math.ceil(drawing.width * LEAST_SCALE) : 0;
  const open = () => setIsOpen(true);
  return (
    <div ref={ref} className="min-w-0">
      {drawing.kind === 'failed' ? (
        <>
          <Source source={source} size={size} />
          <p className="type-caption mt-1">Not drawn. {drawing.reason}</p>
        </>
      ) : room && needs > room.width ? (
        <>
          <Source source={source} size={size} />
          <p className="type-caption mt-1">
            The diagram needs {needs} px across, and there are {room.width}.{' '}
            <Button variant="link" onClick={open}>
              Open it large
            </Button>
          </p>
        </>
      ) : (
        <Fade>
          <div className="group/diagram relative rounded-lg border border-line p-3">
            <Picture drawing={drawing} />
            <div className="absolute top-1.5 right-1.5 flex rounded-md bg-raised opacity-0 transition-opacity group-focus-within/diagram:opacity-100 group-hover/diagram:opacity-100 has-data-copied:opacity-100">
              <IconButton size="sm" title="Open large" onClick={open}>
                <Maximize2 size={14} strokeWidth={1.8} />
              </IconButton>
              <CopyButton text={source} title="Copy its text" />
            </div>
          </div>
        </Fade>
      )}
      {isOpen && drawing.kind === 'drawn' && (
        <Dialog size="page" onClose={() => setIsOpen(false)}>
          <DialogHeader
            title="Diagram"
            actions={<CopyButton text={source} title="Copy its text" />}
          />
          <DialogBody>
            <Picture drawing={drawing} isWhole />
          </DialogBody>
        </Dialog>
      )}
    </div>
  );
}

/** The picture, never larger than its own size; `isWhole` keeps it at that, however wide. */
function Picture({
  drawing: { src, width, height, type },
  isWhole = false,
}: {
  drawing: Extract<Drawing, { kind: 'drawn' }>;
  isWhole?: boolean;
}) {
  return (
    <img
      src={src}
      width={width}
      height={height}
      alt={`Diagram: ${type}`}
      draggable={false}
      className={isWhole ? 'mx-auto max-w-none' : 'mx-auto h-auto max-w-full'}
    />
  );
}
