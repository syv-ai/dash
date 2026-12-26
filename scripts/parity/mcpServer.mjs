// An MCP server whose tools ask the person something: a form with every kind of
// field, or to open a page. Claude Code starts it from the fixture's config.

import { createInterface } from 'node:readline';

const FORM = {
  mode: 'form',
  message: 'Pick a deploy target',
  requestedSchema: {
    type: 'object',
    required: ['env', 'name'],
    properties: {
      env: { type: 'string', title: 'Environment', enum: ['staging', 'production'] },
      name: { type: 'string', title: 'Release name', description: 'Shown in the log' },
      count: { type: 'integer', title: 'Replicas', minimum: 1, maximum: 9, default: 2 },
      dry: { type: 'boolean', title: 'Dry run', default: true },
      tags: { type: 'array', title: 'Tags', items: { type: 'string', enum: ['a', 'b', 'c'] } },
    },
  },
};
const ASKS = {
  form: FORM,
  url: {
    mode: 'url',
    elicitationId: 'parity',
    url: 'https://example.com/visit',
    message: 'Open the page to go on',
  },
};

const send = (message) =>
  process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
const waiting = new Map();

function ask(params) {
  const id = `ask${waiting.size + 1}`;
  send({ id, method: 'elicitation/create', params });
  return new Promise((resolve) => waiting.set(id, resolve));
}

const METHODS = {
  initialize: ({ protocolVersion }) => ({
    protocolVersion,
    capabilities: { tools: {} },
    serverInfo: { name: 'parity', version: '1' },
  }),
  'tools/list': () => ({
    tools: Object.keys(ASKS).map((name) => ({
      name,
      description: `Asks with a ${name}`,
      inputSchema: { type: 'object', properties: {} },
    })),
  }),
  'tools/call': async ({ name }) => ({
    content: [{ type: 'text', text: JSON.stringify(await ask(ASKS[name])) }],
  }),
};

createInterface({ input: process.stdin }).on('line', async (line) => {
  const message = JSON.parse(line);
  if (!message.method) return waiting.get(message.id)?.(message.result ?? message.error);
  if (message.id === undefined) return;
  send({ id: message.id, result: (await METHODS[message.method]?.(message.params)) ?? {} });
});
