// A client can only open a whole address: the form editor shows the form's link on the Space's own address with a Copy link button, or says why there is none to give.
import test from "node:test";
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import { setLinkOrigin } from "../../../share/rows.ts";
import { FormLink } from "./FormLink.tsx";

test("the link a person gives a client carries the Space's address and can be copied", () => {
  setLinkOrigin("https://larkin.vyre.run");
  const html = renderToStaticMarkup(<FormLink url="/f/intake?t=abc" />);
  assert.match(html, />https:\/\/larkin\.vyre\.run\/f\/intake\?t=abc</);
  assert.match(html, /Copy link/);
  setLinkOrigin(null);
});

test("the website code points at the whole address too", () => {
  setLinkOrigin("https://larkin.vyre.run");
  const html = renderToStaticMarkup(<FormLink url="/f/intake" embed={'<iframe src="/f/intake" title="Intake"></iframe>'} />);
  assert.match(html, /src=&quot;https:\/\/larkin\.vyre\.run\/f\/intake&quot;/);
  setLinkOrigin(null);
});

test("an address that is already whole is left as it is", () => {
  setLinkOrigin("https://larkin.vyre.run");
  const html = renderToStaticMarkup(<FormLink url="https://forms.example.com/f/intake" />);
  assert.match(html, />https:\/\/forms\.example\.com\/f\/intake</);
  setLinkOrigin(null);
});

test("with no public address there is no half link to copy, only the reason", () => {
  setLinkOrigin(null);
  const html = renderToStaticMarkup(<FormLink url="/f/intake" />);
  assert.match(html, /no public address/);
  assert.doesNotMatch(html, /Copy link|\/f\/intake/);
});
