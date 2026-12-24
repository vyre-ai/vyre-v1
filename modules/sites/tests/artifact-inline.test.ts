// A closed page loads nothing, so a page made of several files is folded into one when it is published.
import assert from "node:assert/strict";
import { test } from "node:test";
import { onePage } from "../handlers/artifact-inline.ts";

const file = (path: string, text: string, mime = "text/plain") => ({ path, base64: Buffer.from(text).toString("base64"), mime });
const INDEX = file(
  "index.html",
  `<!doctype html><head><link rel="stylesheet" href="css/a.css"><script src="./js/app.js" defer></script></head><body><img src="pic.png" alt="x"><a href="https://example.com/a.css">out</a><script src="https://cdn.example.com/x.js"></script></body>`,
  "text/html",
);
const FILES = [
  INDEX,
  file("css/a.css", `body{background:url("../pic.png")}`, "text/css"),
  file("js/app.js", `document.title = "</script><b>";`, "text/javascript"),
  file("pic.png", "PNG", "image/png"),
];

test("styles, scripts and pictures of the folder go into the page itself", () => {
  const out = onePage(FILES)!.page;
  assert.match(out, /<style>body\{background:url\("data:image\/png;base64,UE5H"\)\}<\/style>/);
  assert.ok(!out.includes("css/a.css\""), "no link to the folder is left");
  assert.match(out, /<img src="data:image\/png;base64,UE5H" alt="x">/);
  // a deferred script runs after the page is there, so it goes to the end; a closing tag in its text cannot end it early
  assert.ok(out.indexOf("document.title") > out.indexOf("<img"));
  assert.ok(out.includes(`"<\\/script><b>";</script></body>`), out);
});

test("an address outside the folder is left as it was, and the closed page blocks it", () => {
  const out = onePage(FILES)!.page;
  assert.ok(out.includes(`<script src="https://cdn.example.com/x.js"></script>`));
  assert.ok(out.includes(`href="https://example.com/a.css"`));
});

test("without a page to fold into there is nothing to do", () => {
  assert.equal(onePage([file("a.txt", "a")]), null);
});

test("a file that could not be put into the page is named, so the writer can be told", () => {
  const spaced = file("my pic.png", "PNG", "image/png");
  const folder = [
    file("index.html", `<link rel="stylesheet" href="a.css"><img src="my%20pic.png">`, "text/html"),
    file("a.css", `@import "b.css";`, "text/css"),
    file("b.css", "p{}", "text/css"),
    spaced,
  ];
  const out = onePage(folder)!;
  assert.match(out.page, /<img src="data:image\/png;base64,UE5H">/);
  assert.deepEqual(out.leftOut, ["b.css"]);
  assert.deepEqual(onePage(FILES)!.leftOut, []);
});
