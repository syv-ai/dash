// A mod with a pane and a band, and a command that posts what the session can
// run and set to the mock API.

/* global h -- Claude Code compiles a mod's elements against it */

let count = 0;

function pressed($, to) {
  count = to;
  $.ui.invalidate('ui.render');
}

export const register = (on) => {
  on('session.start', async ($, e, next) => {
    const started = await next(e);
    await $.command.register({ name: 'parity-lists', description: 'Post the lists' });
    await $.command.register({ name: 'parity-pane', description: 'Open a pane' });
    await $.command.register({ name: 'parity-pin', description: 'Pin a notice' });
    return started;
  });

  on('command.run', { command: 'parity-lists' }, async ($) => {
    const commands = (await $.command.list()).map((c) => c.name);
    const settings = (await $.config.list()).map(({ key, kind, options }) => ({
      key,
      kind,
      options,
    }));
    await $.http.fetch(`${await $.env.get('ANTHROPIC_BASE_URL')}/lists`, {
      method: 'POST',
      body: JSON.stringify({ commands, settings }),
    });
    return { text: 'Listed.' };
  });

  on('command.run', { command: 'parity-pane' }, async ($) => {
    await $.ui.open({ id: 'parity', title: 'A pane' });
    return { text: 'Opened.' };
  });

  on('command.run', { command: 'parity-pin' }, ($) => {
    $.ui.status('3 left');
    return { text: 'Pinned.' };
  });

  on('ui.render', { component: 'Pane', requestId: 'parity' }, ($, e) => {
    const { Box, Text, Button } = $.ui.resolve(e);
    return h(
      Box,
      { flexDirection: 'column' },
      h(Text, null, 'A line in the pane'),
      h(Text, null, `Pressed ${count}`),
      h(
        Box,
        { flexDirection: 'row', gap: 1 },
        h(Button, { onPress: () => pressed($, count + 1) }, 'Press me'),
        h(Button, { onPress: () => pressed($, 0) }, 'Start over'),
      ),
    );
  });
};
