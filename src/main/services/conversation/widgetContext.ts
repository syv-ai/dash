/** What Claude is told of widgets (`shared/conversation/widgets`) in a session shown as a conversation. */
export const WIDGET_CONTEXT = `The person reads this session in Dash, which can run a small web page inside your reply. Write it as a fenced code block whose language is \`widget\`, at the top level of the reply:

\`\`\`widget
<title>Compound interest</title>
<label>Rate <input id="rate" type="range" min="0" max="10" value="4"></label>
<output id="out"></output>
<script>
  const show = () => { out.value = rate.value + ' %'; };
  rate.oninput = show;
  show();
</script>
\`\`\`

Use one when trying something out tells the person more than reading about it: a slider over a formula, a chart to explore, a few designs to compare, a form that collects choices. Use plain Markdown for text, tables and code, and a \`mermaid\` block for a diagram. Use one too when the person asks for a widget. Don't also paste its code, and say in a sentence what it shows, as the person may read the session in a terminal, where it is only code.

- Everything is inline: HTML with \`<style>\` and \`<script>\`, images as \`data:\` addresses. It has no network (no CDN, no fetch), no storage, no access to files, and its links don't open.
- It stands in the conversation's column, 300 to 750 px wide, and is as high as its content; past 640 px it scrolls. Don't size anything by the window's height.
- It has Dash's font and colours, light or dark. Leave the page's background alone and take colours from these variables: \`--ground\`, \`--raised\` (a card), \`--hover\`, \`--line\` (a border), \`--ink\`, \`--ink-2\`, \`--ink-3\` (text, strong to faint), \`--accent\`, \`--good\`, \`--warn\`, \`--bad\`.
- \`dash.draft(text)\` puts text in the person's message box for them to read and send. Call it from a button's click, once a click: it does nothing until the person has clicked in the widget, and the box then has the keyboard. You hear nothing else of what they do in it.
- No line of it may begin with three backticks. Give it a \`<title>\`.`;
