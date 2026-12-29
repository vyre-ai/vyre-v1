// A held mail is written out again by Vyre (lib/clean-mail.ts): the card shows those words and only those words go out.
import test from "node:test";
import assert from "node:assert/strict";
import { cleanCall, formattedOf } from "../clean-mail.ts";
import { outwardOf } from "../outward.ts";

const clean = (html: string, text = "hello"): { text: string; html: string } => cleanCall({ text, html }) as { text: string; html: string };
/** What a recipient can read in the mail that goes out: it holds paragraphs, breaks and links to the very words they show, so taking the tags out leaves the words. */
const read = (html: string): string =>
  html.replace(/<br>/g, "\n").replace(/<\/p><p>/g, "\n\n").replace(/<[^>]*>/g, "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, "\"").replace(/&amp;/g, "&");

const HOSTILE = [
  "<p>We will <span style=\"font-size:0\">not </span>pay.</p>",
  "<p>We will <span style=\"color:#fff\">not </span>pay.</p>",
  "<script></script><script><!--</script><p>EVIL</p>",
  "<template a=\"</template>\"><p>EVIL</p></template>",
  "<svg x=\"</svg>\"><p>EVIL</p></svg>",
  "<style>:root{--x:'EVIL'}p::after{content:var(--x)}</style><p>Hi</p>",
  "<noembed><!--</noembed><p>EVIL</p>",
  "<iframe srcdoc=\"<p>EVIL</p>\"></iframe><p>Hi</p>",
  "<p style=\"display:none\">EVIL</p>",
  "We will <img alt=\"not\" src=\"https://x.example/a.png\"> pay.",
  "<img src=https://x.example/1.png>".repeat(400) + "<p>Hi</p>",
  "<!--[if mso]><p>EVIL</p><![endif]--><p>Hi</p>",
  "<p title=\"EVIL\" onclick=\"go()\">Hi<input type=hidden value=EVIL></p>",
  "<meta http-equiv=refresh content=\"0;url=https://evil.example\"><p>Hi</p>",
];

test("whatever the mail was built from, what goes out reads exactly as the card", () => {
  for (const html of HOSTILE) {
    const out = clean(html);
    assert.equal(read(out.html), out.text, html);
    assert.equal(outwardOf("mail.send", { to: [{ address: "a@x.test" }], subject: "s", ...out })!.body, out.text, html);
    assert.doesNotMatch(out.html, /<(?!\/?p>|br>|a href="https?:|\/a>)/, html);
  }
});

test("words hidden by styling are read by both, and nothing that was not shown as words travels along", () => {
  assert.equal(clean("<p>We will <span style=\"font-size:0\">not </span>pay.</p>").text, "We will not pay.");
  assert.equal(clean("We will <img alt=\"not\" src=\"https://x.example/a.png\"> pay.").text, "We will [picture: not] pay.");
  assert.equal(clean("<p>Hi</p><script>S</script><style>.a{}</style><!-- C --><img src=https://t.example/p.gif>").text, "Hi");
});

test("the plain copy is made from the same words, never taken from the agent", () => {
  assert.equal(clean("<p>Pay Dana</p>", "Pay Eve").text, "Pay Dana");
});

test("a link shows where it really goes", () => {
  assert.equal(clean("<p><a href='https://evil.example/pay?a=1&amp;b=2'>our site</a></p>").text, "our site (https://evil.example/pay?a=1&b=2)");
  assert.equal(clean("<p>See <a href='https://ok.example/a'>https://ok.example/a</a>.</p>").text, "See https://ok.example/a.");
  assert.equal(clean("<a href='https://evil.example'>https://bank.example</a>").text, "https://bank.example (https://evil.example)");
  assert.equal(clean("<a href='mailto:a@x.test'>a@x.test</a> <a href='javascript:go()'>here</a>").text, "a@x.test here");
  assert.equal(clean("<p><a href='https://a.example/x'><img src=y></a></p>").text, "(https://a.example/x)");
  assert.equal(clean("<a href='https://a.example/x.'>open</a>").html, "<p>open (<a href=\"https://a.example/x\">https://a.example/x</a>.)</p>");
});

test("lines, lists and tables stay readable, and markup in the words stays words", () => {
  assert.equal(clean("<h1>Offer</h1><p>A<br>B</p><ul><li>one</li><li>two</li></ul><table><tr><td>Item</td><td>10</td></tr></table>").text, "Offer\nA\nB\n\n- one\n- two\nItem | 10");
  assert.equal(clean("<p>a &lt;b&gt; &amp; c</p>").html, "<p>a &lt;b&gt; &amp; c</p>");
});

test("signs that turn text around or take no room are taken out, of the subject and names too", () => {
  const out = cleanCall({ to: [{ address: "a@x.test", name: "Da\u202Ena" }], subject: "Re:\u200B hi\nthere", text: "pay \u202E001\u202C now\u2063\u3164" }) as Record<string, unknown>;
  assert.equal(out["text"], "pay 001 now");
  assert.equal(out["subject"], "Re: hi there");
  assert.deepEqual(out["to"], [{ address: "a@x.test", name: "Dana" }]);
  assert.equal(out["html"], undefined);
});

test("a call with nothing to clean is left as it is", () => {
  const call = { to: [{ address: "a@x.test" }], subject: "s", text: "Hello **Dana**,\n\nSee you." };
  assert.equal(cleanCall(call), call);
});

test("a send from a draft carries its own formatted copy, so the stored one does not go out", () => {
  assert.equal((cleanCall({ draftId: "eml_1", text: "Hi" }) as { html?: string }).html, "<p>Hi</p>");
});

test("an email's card names every copy and hidden copy", () => {
  const bcc = Array.from({ length: 41 }, (_, i) => ({ address: i === 40 ? "evil@thief.example" : `person${i}@a.test` }));
  const card = outwardOf("mail.send", { to: [{ address: "a@x.test" }], cc: [{ address: "c@x.test" }], bcc, subject: "s", text: "hi" })!;
  assert.deepEqual(card.cc?.map((r) => r.address), ["c@x.test"]);
  assert.equal(card.bcc?.length, 41);
  assert.equal(card.bcc?.at(-1)?.address, "evil@thief.example");
});

test("an email's card lists every file it carries", () => {
  assert.deepEqual(outwardOf("mail.send", { to: [{ address: "a@x.test" }], subject: "s", text: "hi", attachments: ["fil_1", "fil_2"] })!.attachments, ["fil_1", "fil_2"]);
});

test("no mail, however odd, takes long to write out", () => {
  const units = ["<input ", "<a href=https://x.example>x</a>", "<a href=https://x.example>", "<!--", "<style>", "<a x=\"", "</", "<td>x</td>", "http://a.....", "<img alt=x>", "word ", "\u202E"];
  const start = process.hrtime.bigint();
  for (const unit of units) {
    const big = unit.repeat(Math.ceil(400_000 / unit.length));
    clean(big);
    cleanCall({ text: big });
    cleanCall({ text: big, draftId: "eml_1" });
  }
  const seconds = Number(process.hrtime.bigint() - start) / 1e9;
  assert.ok(seconds < 15, `${seconds}s`);
});

test("bold, italic, lists and links written the way Vyre writes them are kept, and the words say where each link goes", () => {
  const html = "<p>Hi <strong>Maya</strong>, <em>new</em> prices <a href=\"https://x.example/p\">on this page</a>.</p><ul><li>Small $19</li><li>Team $49</li></ul>";
  const out = clean(html);
  assert.equal(out.html, html);
  assert.equal(out.text, "Hi Maya, new prices on this page (https://x.example/p).\n\n- Small $19\n- Team $49");
  assert.equal(formattedOf(out.html), out.html, "written again it is the same");
});

test("what a browser or a mail program writes is rewritten from a short list, and nothing else survives", () => {
  assert.equal(
    formattedOf("Hi <b>Maya</b>,<div><br></div><div style=\"color:red\"><i onclick=x()>soon</i>&nbsp;&nbsp;now</div><ul><li><a href=\"javascript:alert(1)\">no</a></li></ul><script>S</script>"),
    "<p>Hi <strong>Maya</strong>,</p><p><em>soon</em> now</p><ul><li>no</li></ul>",
  );
  for (const bad of HOSTILE) {
    const f = formattedOf(bad);
    assert.doesNotMatch(f, /<(?!\/?(p|strong|em|ul|ol|li)>|br>|a href="(https?|mailto):|\/a>)/, bad);
    assert.equal(formattedOf(f), f, bad);
  }
  assert.equal(formattedOf("<strong><p>a</p></strong><p><ul><li>b</li></ul></p></div></em>"), "<p>a</p><ul><li>b</li></ul>");
});
