// @vitest-environment happy-dom
import { expect, it } from 'vitest';
import { hasScripts } from '../scriptsIn';

it.each([
  '<script>go()</script>',
  '<script type="module">go()</script>',
  '<script type="Text/JavaScript">go()</script>',
  '<body onload="go()">',
  '<button class="b" ONCLICK=go()>x</button>',
  '<a href=" javascript:go()">x</a>',
  '<a href="java&#115;cript:go()">x</a>',
  '<a href="java\nscript:go()">x</a>',
  '<a href="java&Tab;script&colon;go()">x</a>',
  '<iframe srcdoc="&lt;script>go()&lt;/script>"></iframe>',
  '<div><template shadowrootmode="open"><button onclick="go()">x</button></template></div>',
])('finds what runs: %s', (html) => expect(hasScripts(html)).toBe(true));

it.each([
  '<h1>Report</h1><style>p { color: red }</style>',
  '<p>Write &lt;script> or onclick= to run code, or a javascript: link</p>',
  '<!-- <script>go()</script> -->',
  '<p title="turn onclick=on">x</p>',
  '<p title="about javascript: links">x</p>',
  '<script type="application/ld+json">{ "@type": "Report" }</script>',
  '<script type="text/template"><b onclick="go()">x</b></script>',
  '<template><button onclick="go()">x</button></template>',
  '<iframe srcdoc="<p>hi</p>"></iframe>',
])('leaves what does not: %s', (html) => expect(hasScripts(html)).toBe(false));
