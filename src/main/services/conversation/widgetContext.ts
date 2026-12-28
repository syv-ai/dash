/** What Claude is told of widgets (`shared/conversation/widgets`) in a session shown as a conversation. */
export const WIDGET_CONTEXT = `The person reads this session in Dash, which can run a small web page inside your reply. Write it as a fenced code block whose language is \`widget\`, at the top level of the reply:

\`\`\`widget
<title>Compound interest</title>
<style>
  main { display: grid; gap: 20px; }
  .field { display: grid; gap: 8px; }
</style>
<main>
  <label class="field">Rate <input id="rate" type="range" min="0" max="10" value="4"></label>
  <output id="out"></output>
</main>
<script>
  const show = () => { out.value = rate.value + ' %'; };
  rate.oninput = show;
  show();
</script>
\`\`\`

Use one when trying something out tells the person more than reading about it: a slider over a formula, a chart to explore, a few designs to compare, a form that collects choices. Use plain Markdown for text, tables and code, and a \`mermaid\` block for a diagram. Use one too when the person asks for a widget. Don't also paste its code, and say in a sentence what it shows, as the person may read the session in a terminal, where it is only code.

- Everything is inline: HTML with \`<style>\` and \`<script>\`, images as \`data:\` addresses. It has no network (no CDN, no fetch), no storage, no access to files, and its links don't open.
- It stands in the conversation's column, 300 to 750 px wide, and is as high as its content; past 960 px it scrolls. Don't size anything by the window's height.
- Give it room: 16 to 24 px between its parts (a control, a figure, a chart, a row of buttons), 8 px between a label and what it names, 12 to 16 px inside a card. Set it with \`gap\` on a grid or flex container, as above, so that nothing touches.
- It has Dash's font, and follows the person's theme, light or dark, which can change while it is open. The page has no background: it stands right on the conversation. Don't put a panel behind the whole of it, and write no fixed colour, white and black included, but where the colour is the subject itself (a palette, a mock-up). Take colours from these variables: \`--ground\`, \`--raised\` (a card), \`--hover\`, \`--line\` (a border), \`--ink\`, \`--ink-2\`, \`--ink-3\` (text, strong to faint), \`--accent\`, \`--good\`, \`--warn\`, \`--bad\`.
- \`dash.draft(text)\` puts text in the person's message box for them to read and send. Call it from a button's click: it does nothing until the person has clicked in the widget. The keyboard stays in the widget, and nothing is sent. Another call takes the place of the widget's last text, until the person changes or sends what is in the box. You hear nothing else of what they do in it.
- No line of it may begin with three backticks. Give it a \`<title>\`.`;
