import { expect, it } from 'vitest';
import { contextReport, isContextReport } from '../readers/contextReport';

// A report with what the recorded one, of a new session, lacks (2.1.358).
const REPORT = `## Context Usage

**Model:** claude-haiku-5-5
**Tokens:** 40k / 400k (10%)

### Estimated usage by category

| Category | Tokens | Percentage |
|----------|--------|------------|
| System prompt | 6k | 1.5% |
| MCP tools (deferred) | 36.5k | 9.1% |
| Memory files | 34k | 8.5% |
| Free space | 327k | 81.7% |
| Autocompact buffer | 33k | 8.3% |

### Other MCP tools, by server

| Server | Tools | Tokens if all were loaded |
|--------|-------|---------------------------|
| github | 35 | 20.8k |

### Memory Files

| Type | Path | Tokens |
|------|------|--------|
| Project | /repo/CLAUDE.md | 34k |
`;

it('has the largest part first, and apart what is loaded only when needed', () => {
  expect(isContextReport(REPORT)).toBe(true);
  expect(contextReport(REPORT)).toMatchObject({
    used: '40k',
    total: '400k',
    share: 10,
    parts: [
      {
        name: 'Memory files',
        share: 85,
        items: [{ name: '/repo/CLAUDE.md', source: 'Project', tokens: '34k' }],
      },
      { name: 'System prompt', share: 15, items: [] },
    ],
    onDemand: [
      { name: 'MCP tools', items: [{ name: 'github', source: '35 tools', tokens: '20.8k' }] },
    ],
    free: '327k',
    buffer: '33k',
  });
});

it('reads none where Claude Code tells it another way', () => {
  expect(contextReport('## Context Usage\n\nAlmost full.')).toBeNull();
});
