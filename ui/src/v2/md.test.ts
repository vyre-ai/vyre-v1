// Markdown as a person reads it: tables, lists, task boxes, bold, code and quotes are drawn, never their raw signs, and nothing in the text becomes markup.
import test from "node:test";
import assert from "node:assert/strict";
import { mdHtml, mdNodes } from "./md.ts";
import { findAll, h, textOf } from "./room/vnode.ts";

const DOC = `# Prices

The **new** price is *small*, see [our page](https://acme.test/p).

| Plan | Price |
|------|------:|
| Solo | 9 |

- one
- two

- [x] done
- [ ] open

> quoted words

\`\`\`js
const a = 1;
\`\`\`
`;

test("a document is drawn with no raw signs", () => {
  const html = mdHtml(DOC);
  for (const tag of [
    "<h1>Prices</h1>",
    "<strong>new</strong>",
    "<em>small</em>",
    "<table>",
    "<th>Plan</th>",
    '<td class="r">9</td>',
    "<ul>",
    "<li>one</li>",
    "<blockquote>quoted words</blockquote>",
    "<pre",
  ])
    assert.ok(html.includes(tag), `${tag} in ${html}`);
  assert.ok(html.includes('href="https://acme.test/p"'), html);
  for (const raw of ["**", "|---", "- one", "[x]", "```", "# Prices"]) assert.ok(!html.includes(raw), raw);
  assert.equal(html.match(/role="checkbox"/g)?.length, 2);
  assert.ok(html.includes('aria-checked="true"'));
});

test("outside text is only text, and only web and mail links are links", () => {
  const html = mdHtml(
    `<img src=x onerror=alert(1)> <script>alert(2)</script> [a](javascript:alert(3)) ![pic](https://evil.test/t.png) \`<b>\`\n\n| <i onclick=1> |\n|---|\n| x |`,
  );
  assert.ok(!/<img|<script|<i |href="javascript/.test(html), html);
  assert.ok(html.includes("&lt;b&gt;"), html);
  // a picture from outside is never fetched by showing the text; it stays a link
  assert.ok(html.includes('href="https://evil.test/t.png"'), html);
});

test("text still being written is drawn as far as it got", () => {
  assert.doesNotThrow(() => mdNodes("```js\nconst a", { streaming: true }));
  assert.ok(mdHtml("```js\nconst a", { streaming: true }).includes("const a"));
  assert.ok(mdHtml("| A | B |\n|---|---|\n| 1 | 2", { streaming: true }).includes("<table>"));
});

test("the caller may draw a code block of one language itself", () => {
  const nodes = mdNodes("```mermaid\ngraph TD; A-->B\n```", {
    code: (lang, text) => (lang === "mermaid" ? h("div", { cls: "diagram" }, text) : null),
  });
  const root = h("div", null, nodes);
  assert.equal(findAll(root, (n) => n.cls === "diagram").length, 1);
  assert.ok(textOf(root).includes("A-->B"));
  assert.equal(findAll(root, (n) => n.tag === "pre").length, 0);
});
