import { marked, type Tokens } from 'marked';

/** One thing that takes room in the context: a tool, a memory file, a skill. */
export interface ContextItem {
  name: string;
  /** Where it comes from ("Plugin", "Project"), or what else is said of it. */
  source: string;
  tokens: string;
}

/** What one kind of thing takes. */
export interface ContextPart {
  name: string;
  tokens: string;
  /** Of all that is in the context, 0 to 100. */
  share: number;
  items: ContextItem[];
}

/** What `/context` says, the largest part first. */
export interface ContextReport {
  used: string;
  total: string;
  /** Of the window, 0 to 100. */
  share: number;
  parts: ContextPart[];
  /** What comes into the context only once Claude needs it. */
  onDemand: ContextPart[];
  free: string | null;
  /** Kept free for auto-compact. */
  buffer: string | null;
}

const UNITS: Record<string, number> = { k: 1e3, m: 1e6 };

/** "~7.5k" as 7500. */
function count(tokens: string): number {
  const [, figure = '0', unit = ''] = /([\d.]+)\s*([km]?)/i.exec(tokens) ?? [];
  return Number(figure) * (UNITS[unit.toLowerCase()] ?? 1);
}

const DEFERRED = / \(deferred\)$/;
/** The table that lists a part's items, where it goes by another name. */
const LISTED_AS: Record<string, string> = {
  'mcp tools (deferred)': 'other mcp tools, by server',
};

/** The tokens come last, the name first but where its kind (`Type`) does; a table of servers counts their tools. */
function itemsOf({ header, rows }: Tokens.Table): ContextItem[] {
  const name = header[0]?.text === 'Type' ? 1 : 0;
  const isCount = header[1]?.text === 'Tools';
  return rows.map((row) => {
    const between = row.length > 2 ? row[1 - name]!.text : '';
    return {
      name: row[name]?.text ?? '',
      source: isCount ? `${between} ${between === '1' ? 'tool' : 'tools'}` : between,
      tokens: row.at(-1)?.text ?? '',
    };
  });
}

/** The report in the Markdown Claude Code writes of it; null where it isn't in the shape known here. */
export function contextReport(text: string): ContextReport | null {
  const [, used, total, share] =
    /^\*\*Tokens:\*\* (\S+) \/ (\S+) \((\d+(?:\.\d+)?)%\)/m.exec(text) ?? [];
  if (!used || !total) return null;
  const tables = new Map<string, Tokens.Table>();
  let title = '';
  for (const token of marked.lexer(text)) {
    if (token.type === 'heading') title = (token as Tokens.Heading).text.toLowerCase();
    if (token.type === 'table') tables.set(title, token as Tokens.Table);
  }
  const categories = [...tables.values()].find(({ header }) => header[0]?.text === 'Category');
  if (!categories) return null;
  const rows = categories.rows.map(([name, tokens]) => ({
    name: name?.text ?? '',
    tokens: tokens?.text ?? '',
  }));
  const isRoom = (name: string) => name === 'Free space' || name === 'Autocompact buffer';
  const room = (name: string) => rows.find((row) => row.name === name)?.tokens ?? null;
  const parts = rows
    .filter(({ name }) => !isRoom(name))
    .map(({ name, tokens }): ContextPart => {
      const table = tables.get(LISTED_AS[name.toLowerCase()] ?? name.toLowerCase());
      return {
        name,
        tokens,
        share: (count(tokens) / (count(used) || 1)) * 100,
        items: table ? itemsOf(table) : [],
      };
    })
    .sort((a, b) => b.share - a.share);
  return {
    used,
    total,
    share: Number(share),
    parts: parts.filter(({ name }) => !DEFERRED.test(name)),
    onDemand: parts
      .filter(({ name }) => DEFERRED.test(name))
      .map((part) => ({ ...part, name: part.name.replace(DEFERRED, '') })),
    free: room('Free space'),
    buffer: room('Autocompact buffer'),
  };
}
