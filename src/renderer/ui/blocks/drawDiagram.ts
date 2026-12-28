import { roleColor } from '@renderer/lib';

/** A Mermaid text as a picture, or why there is none. */
export type Drawing =
  | { kind: 'drawn'; src: string; width: number; height: number; type: string }
  | { kind: 'failed'; reason: string };

/** Drawings are kept while they may be shown again: scrolled back to, or in the other theme. */
const KEPT = 50;
const drawings = new Map<string, Promise<Drawing>>();

/** Draws `source` in the page's colours. The same promise for the same source and theme, so React can wait on it. */
export function drawDiagram(source: string, theme: 'dark' | 'light'): Promise<Drawing> {
  const key = `${theme}\n${source}`;
  const drawing = drawings.get(key) ?? draw(source);
  drawings.delete(key);
  drawings.set(key, drawing);
  if (drawings.size > KEPT) drawings.delete(drawings.keys().next().value!);
  return drawing;
}

/** Hex without its alpha: Mermaid works out further colours from these. */
const opaque = (token: string, fallback: string) => roleColor(token, fallback).slice(0, 7);

function themeVariables(): Record<string, string> {
  const ink = opaque('--ink', '#808080');
  const quiet = opaque('--ink-3', '#808080');
  const ground = opaque('--well', '#ffffff');
  const raised = opaque('--raised', '#ffffff');
  return {
    background: ground,
    primaryColor: raised,
    primaryTextColor: ink,
    primaryBorderColor: quiet,
    secondaryColor: ground,
    tertiaryColor: ground,
    lineColor: quiet,
    textColor: ink,
  };
}

async function draw(source: string): Promise<Drawing> {
  // Read at once, while the page still has the theme it was asked for.
  const colours = themeVariables();
  try {
    // Large, and few texts hold a diagram.
    const { default: mermaid } = await import('mermaid');
    const { svg, width, height, diagramType } = await mermaid.render('diagram', source, {
      config: {
        theme: 'base',
        themeVariables: colours,
        // The picture stands alone in an <img>, where the page's variables don't reach.
        output: { cssVariables: false },
      },
    });
    const src = `data:image/svg+xml,${encodeURIComponent(svg)}`;
    return { kind: 'drawn', src, width, height, type: diagramType };
  } catch (error) {
    return { kind: 'failed', reason: reasonOf(error) };
  }
}

function reasonOf(error: unknown): string {
  const { shortMessage, line } = error as { shortMessage?: string; line?: number };
  if (!shortMessage) return error instanceof Error ? error.message : String(error);
  return line ? `Line ${line}: ${shortMessage}` : shortMessage;
}
