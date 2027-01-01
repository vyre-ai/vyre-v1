// What the agent's direct DevTools line counts as the web, and the one way a web page could be walked into Vyre for Chrome from the Space browser: a page the add-on lets any site load.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { foreignContext, webTarget, webUrl } from "../images/space-browser/browserd/agentreach.ts";

test("web pages, frames and workers count; add-ons and the browser's own parts do not", () => {
  for (const url of ["https://a.example/x", "http://127.0.0.1:9/", "about:blank", "data:text/html,hi", "blob:https://a.example/1", "blob:null/1", ""]) assert.equal(webUrl(url), true, url);
  for (const url of ["chrome-extension://abc/x.html", "blob:chrome-extension://abc/1", "chrome://settings/", "chrome-untrusted://print/", "devtools://devtools/", "file:///etc/passwd", undefined]) assert.equal(webUrl(url), false, String(url));
  assert.equal(webTarget({ type: "service_worker", url: "https://a.example/sw.js" }), true);
  for (const info of [{ type: "service_worker", url: "chrome-extension://abc/w.js" }, { type: "background_page", url: "https://a.example/" }, { type: "tab", url: "" }, null]) assert.equal(webTarget(info), false);
  assert.equal(foreignContext({ origin: "chrome-extension://abc" }), true);
  for (const origin of ["https://a.example", "://", ""]) assert.equal(foreignContext({ origin }), false, origin);
});

test("the Space browser blocks every part of Vyre for Chrome that a web page may load from being opened as a page", () => {
  const manifest = JSON.parse(readFileSync(new URL("../apps/chrome/manifest.json", import.meta.url), "utf8")) as { web_accessible_resources: { resources: string[] }[] };
  const setup = readFileSync(new URL("../images/space-browser/browserd/setup-extension.mjs", import.meta.url), "utf8");
  for (const resource of manifest.web_accessible_resources.flatMap((w) => w.resources))
    assert.ok(setup.includes(`chrome-extension://\${id}/${resource.replace(/\/\*$/, "")}\``), `${resource} is not in URLBlocklist in setup-extension.mjs`);
});
