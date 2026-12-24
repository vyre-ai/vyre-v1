// esc and setText: outside text never becomes markup.
import test from "node:test";
import assert from "node:assert/strict";
import { esc, safeHref, setAttr, setText, stripBidi } from "./esc.ts";

test("esc turns markup characters into text", () => {
  assert.equal(
    esc(`<img src=x onerror="a('b')">&\``),
    "&lt;img src=x onerror=&quot;a(&#39;b&#39;)&quot;&gt;&amp;&#96;",
  );
});

test("esc leaves plain words alone and makes null and undefined empty", () => {
  assert.equal(esc("Mira Patel"), "Mira Patel");
  assert.equal(esc(null), "");
  assert.equal(esc(undefined), "");
  assert.equal(esc(42), "42");
});

test("setText sets textContent, never markup", () => {
  const el = { textContent: "old" } as unknown as Element;
  setText(el, "<b>hi</b>");
  assert.equal(el.textContent, "<b>hi</b>");
  setText(el, undefined);
  assert.equal(el.textContent, "");
});

const HOSTILE: string[] = [
  "javascript:alert(1)",
  "JavaScript:alert(1)",
  "JAVASCRIPT:alert(1)",
  "jAvAsCrIpT:alert(1)",
  " javascript:alert(1)",
  "\tjavascript:alert(1)",
  "\njavascript:alert(1)",
  "java\nscript:alert(1)",
  "java\tscript:alert(1)",
  "java\rscript:alert(1)",
  "java\u0000script:alert(1)",
  "\u0001javascript:alert(1)",
  "\u00a0javascript:alert(1)",
  "\u2028javascript:alert(1)",
  "\ufeffjavascript:alert(1)",
  "\u200bjavascript:alert(1)",
  "&#106;avascript:alert(1)",
  "javascript&colon;alert(1)",
  "data:text/html,<script>alert(1)</script>",
  "DATA:text/html;base64,PHNjcmlwdD4=",
  "vbscript:msgbox(1)",
  "VbScript:msgbox(1)",
  "blob:https://evil.example/uuid",
  "file:///etc/passwd",
  "ftp://evil.example/x",
  "about:blank",
  "//evil.example/x",
  "///evil.example/x",
  "\\\\evil.example\\x",
  "/\\evil.example",
  "https://user:pass@evil.example/",
  "https://@evil.example/",
  "https:///nohost",
  "http://",
  "https:evil.example",
  "tel:+1555",
  "sms:+1555",
  "x-man://open",
  "mailto",
  "",
  "https://evil.example/ x",
  "https://evil.example/\u0000",
  "/open/../../x ",
];

test("safeHref refuses every hostile address", () => {
  for (const h of HOSTILE) assert.equal(safeHref(h, ["/v2", "/open"]), null, JSON.stringify(h));
  assert.ok(HOSTILE.length >= 30);
});

test("safeHref refuses what is not text and what is far too long", () => {
  assert.equal(safeHref(undefined as unknown as string), null);
  assert.equal(safeHref(null as unknown as string), null);
  assert.equal(safeHref(42 as unknown as string), null);
  assert.equal(safeHref(`https://a.example/${"x".repeat(5000)}`), null);
});

test("safeHref allows web and mail addresses, and only the app routes it is told", () => {
  assert.equal(safeHref("https://example.com/a?b=c#d"), "https://example.com/a?b=c#d");
  assert.equal(safeHref("HTTP://EXAMPLE.com"), "HTTP://EXAMPLE.com");
  assert.equal(safeHref("mailto:mira@example.com?subject=Hi"), "mailto:mira@example.com?subject=Hi");
  assert.equal(safeHref("/v2/mail?id=1", ["/v2"]), "/v2/mail?id=1");
  assert.equal(safeHref("/v2", ["/v2"]), "/v2");
  assert.equal(safeHref("/v2#x", ["/v2"]), "/v2#x");
  assert.equal(safeHref("/v2x", ["/v2"]), null, "a longer name is not the route");
  assert.equal(safeHref("/chat", ["/v2"]), null);
  assert.equal(safeHref("/v2/mail"), null, "no routes named, no relative address");
});

function fakeEl(): Element & { attrs: Record<string, string> } {
  const attrs: Record<string, string> = {};
  return {
    attrs,
    setAttribute: (k: string, v: string) => void (attrs[k] = v),
    removeAttribute: (k: string) => void delete attrs[k],
  } as unknown as Element & { attrs: Record<string, string> };
}

test("setAttr refuses event handlers, style, srcdoc and odd names, whatever the casing", () => {
  for (const name of [
    "onclick",
    "onerror",
    "ONLOAD",
    "onmouseover",
    "onfocus",
    "style",
    "STYLE",
    "srcdoc",
    "srcset",
    "is",
    "",
    "1x",
    "a b",
    "a=b",
    'x"y',
    "<x>",
  ]) {
    const el = fakeEl();
    assert.equal(setAttr(el, name, "alert(1)"), false, name);
    assert.deepEqual(el.attrs, {}, name);
  }
});

test("setAttr runs href, src and the other address attributes through safeHref", () => {
  for (const name of ["href", "src", "action", "formaction", "poster", "xlink:href", "HREF"]) {
    const bad = fakeEl();
    assert.equal(setAttr(bad, name, "javascript:alert(1)"), false, name);
    assert.deepEqual(bad.attrs, {});
    const ok = fakeEl();
    assert.equal(setAttr(ok, name, "https://example.com/x"), true, name);
    assert.equal(ok.attrs[name.toLowerCase()], "https://example.com/x");
  }
  const el = fakeEl();
  assert.equal(setAttr(el, "href", "/v2/chat", ["/v2"]), true);
  assert.equal(setAttr(el, "href", "/chat", ["/v2"]), false);
  assert.equal(el.attrs["href"], "/v2/chat", "a refused value leaves the old one");
});

test("setAttr sets plain attributes as text and removes on null", () => {
  const el = fakeEl();
  assert.equal(setAttr(el, "aria-label", '<b>"hi"</b>'), true);
  assert.equal(el.attrs["aria-label"], '<b>"hi"</b>');
  assert.equal(setAttr(el, "data-id", 7), true);
  assert.equal(el.attrs["data-id"], "7");
  assert.equal(setAttr(el, "data-id", null), true);
  assert.equal("data-id" in el.attrs, false);
});

test("setAttr is case-insensitive about names: HREF, SRC, STYLE, SRCDOC, ONCLICK and PING with bad values are refused", () => {
  for (const [n, v] of [
    ["HREF", "javascript:alert(1)"],
    ["Src", "JaVaScRiPt:alert(1)"],
    ["STYLE", "background:url(javascript:alert(1))"],
    ["SRCDOC", "<script>alert(1)</script>"],
    ["ONCLICK", "alert(1)"],
    ["PING", "https://user:pw@evil.example/"],
    ["background", "data:text/html,x"],
  ] as const) {
    const el = fakeEl();
    assert.equal(setAttr(el, n, v), false, n);
    assert.deepEqual(el.attrs, {}, n);
  }
});

test("stripBidi removes the controls that can make a link read as another address", () => {
  assert.equal(stripBidi("good\u202eelpmaxe.com\u202c.evil"), "goodelpmaxe.com.evil");
  assert.equal(stripBidi("a\u2066b\u2069c\u200ed\u200fe\u061cf"), "abcdef");
  assert.equal(stripBidi(null), "");
  assert.equal(stripBidi("plain"), "plain");
});
