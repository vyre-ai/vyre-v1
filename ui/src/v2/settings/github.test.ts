// GitHub on the Settings page of a real company: what a person sees in each state, and what a press sends.
import test from "node:test";
import assert from "node:assert/strict";
import { mount } from "./index.ts";
import { click, fakeCtx, fakeEl, flush, press, pressables, words, type FakeEl } from "./test-dom.ts";
import { DataError } from "../provider/types.ts";
import { maps } from "./live.ts";
import { captureGithubReturn, takeGithubReturn } from "./github-return.ts";

const BACK = "https://space.test/v2/w/settings?start=page%3Dintegrations";
const went: string[] = [], opened: unknown[][] = [];
const place = { origin: "https://space.test", pathname: "/v2/w/settings", search: "?start=page%3Dintegrations", hash: "", assign: (u: string) => void went.push(u) };
Object.assign(globalThis, {
  location: place,
  history: { replaceState: (_s: unknown, _t: string, url: string) => { place.hash = url.includes("#") ? url.slice(url.indexOf("#")) : ""; } },
  open: (...a: unknown[]) => void opened.push(a),
});

const ON = { connected: true, login: "octo", source: "vyre", connectedAt: 1, needsReconnect: false };
const REACH = {
  login: "octo",
  orgs: [
    { login: "octo", install: "all", url: "https://github.com/settings/installations/1" },
    { login: "acme", install: "selected", url: "https://github.com/organizations/acme/settings/installations/2" },
    { login: "newco", install: "none", url: "https://github.com/apps/x/installations/new/permissions?target_id=3" },
    { login: "shut", install: "none", url: null },
  ],
  repos: [{ repo: "octo/a", installationId: 1 }, { repo: "octo/b", installationId: 1 }, { repo: "acme/site", installationId: 2 }],
};
const POLICY = { policy: { read: "always", push_branch: "always", push_default: "ask", open_pr: "always", comment: "always", merge: "ask" } };
const USED = { uses: [{ consumer: "linked.prs", repo: "acme/site", action: "read", at: 1 }] };

type Answers = Record<string, unknown>;
async function open(answers: Answers = {}, act: (a: string, i: unknown) => unknown = () => ({}), start = ["still", "page=integrations"]) {
  went.length = 0; opened.length = 0;
  const el = fakeEl();
  const k = fakeCtx({ "settings.github": ON, "settings.github-reach": REACH, "settings.github-policy": POLICY, "settings.github-usage": USED, ...answers }, { view: "settings", start });
  k.ctx.data.act = async (a: string, input?: unknown) => { k.acts.push({ a, input }); return act(a, input); };
  const surface = mount(el as unknown as HTMLElement, k.ctx);
  const settle = async () => { for (let i = 0; i < 10; i++) await flush(); };
  await settle();
  const sent = () => k.acts.filter((x) => x.a.startsWith("settings.github")).map((x) => [x.a, x.input]);
  const has = (text: string) => pressables(el).some((b) => b.textContent === text);
  const sees = (text: string) => assert.ok(words(el).includes(text), `no "${text}" in: ${words(el)}`);
  const not = (text: string) => assert.ok(!words(el).includes(text), `"${text}" is in: ${words(el)}`);
  return { el, sent, settle, has, sees, not, surface };
}
const item = (el: FakeEl, v: string) => { const b = pressables(el).find((x) => x.dataset.a === "gh-mode" && x.dataset.v === v); assert.ok(b, `no choice ${v}`); click(el, b); };
const picker = (el: FakeEl, m: string) => { const b = pressables(el).find((x) => x.dataset.a === "menu" && x.dataset.m === m); assert.ok(b, `no picker ${m}`); return b; };

test("not connected: one button starts GitHub's own page, coming back to Settings", async () => {
  const o = await open({ "settings.github": { connected: false, source: "vyre", needsReconnect: false } }, () => ({ authUrl: "https://github.com/login/oauth/authorize?state=s", state: "s", source: "vyre" }));
  o.sees("Connect GitHub once");
  o.sees("Vyre uses it to sign you in, and agents use it for your repos.");
  o.sees("Uses the Vyre GitHub app");
  o.not("No code repositories connected yet.");
  press(o.el, "Connect GitHub");
  o.sees("Connecting…");
  await o.settle();
  assert.deepEqual(o.sent(), [["settings.github-connect", { return: BACK }]]);
  assert.deepEqual(went, ["https://github.com/login/oauth/authorize?state=s"]);
});

test("a sign-in address that is not GitHub's is not followed, and a refusal says why", async () => {
  const off = { "settings.github": { connected: false, source: "space", needsReconnect: false } };
  const o = await open(off, () => ({ authUrl: "https://evil.example/login", state: "s" }));
  press(o.el, "Connect GitHub");
  await o.settle();
  assert.deepEqual(went, []);
  o.sees("GitHub was not connected.");
  const n = await open(off, () => { throw new DataError("Try again in a minute.", "rate.limited"); });
  press(n.el, "Connect GitHub");
  await n.settle();
  n.sees("GitHub was not connected. Try again in a minute.");
  assert.ok(n.has("Connect GitHub"));
});

test("a Space with no GitHub app says so and offers no button", async () => {
  const o = await open({ "settings.github": { connected: false, needsReconnect: false } });
  o.sees("GitHub is not set up on this Space.");
  assert.ok(!o.has("Connect GitHub"));
});

test("while it is being read it says so, and a failed read can be tried again", async () => {
  const slow = await open({ "settings.github": () => new Promise(() => {}) });
  slow.sees("Reading your GitHub connection");
  let n = 0;
  const o = await open({ "settings.github": () => { if (!n++) throw new DataError("The server could not be reached.", "network"); return ON; } });
  o.sees("Your GitHub connection could not be read. The server could not be reached.");
  press(o.el, "Try again");
  await o.settle();
  o.sees("@octo");
});

test("connected: the account, where Vyre can work, what agents may do and who used it", async () => {
  const o = await open();
  o.sees("Account");
  o.sees("@octo");
  o.sees("Signs you in to Vyre · through the Vyre GitHub app");
  o.sees("Where Vyre can work");
  o.sees("all 2 repos");
  o.sees("1 repo");
  o.sees("Not installed");
  o.sees("Ask the owner of shut to install the app");
  o.sees("What agents may do");
  o.sees("Read code");
  o.sees("Merge a pull request");
  o.sees("Used by");
  o.sees("The Linked tab");
  press(o.el, "Install");
  press(o.el, "Change", 1);
  assert.deepEqual(opened.map((a) => a[0]), [REACH.orgs[2]!.url, REACH.orgs[1]!.url]);
  assert.equal(picker(o.el, "gh-read").textContent, "Always");
  assert.equal(picker(o.el, "gh-merge").textContent, "Ask me first");
});

test("words from GitHub stay words, and only github.com pages open", async () => {
  const o = await open({ "settings.github": { ...ON, login: "<img src=x>" }, "settings.github-reach": { login: "o", orgs: [{ login: "<b>x</b>", install: "none", url: "javascript:alert(1)" }], repos: [] } });
  assert.ok(!o.el.innerHTML.includes("<img src=x>"));
  assert.ok(!o.el.innerHTML.includes("<b>x</b>"));
  assert.ok(!o.has("Install"));
});

test("a choice is saved, and a refused one goes back with the reason", async () => {
  const o = await open();
  click(o.el, picker(o.el, "gh-merge"));
  item(o.el, "Never");
  await o.settle();
  assert.deepEqual(o.sent(), [["settings.github-policy-set", { policy: { merge: "never" } }]]);
  const n = await open({}, () => { throw new DataError("Try again in a minute.", "rate.limited"); });
  click(n.el, picker(n.el, "gh-push_default"));
  item(n.el, "Always");
  await n.settle();
  n.sees("Not saved. Try again in a minute.");
  assert.equal(picker(n.el, "gh-push_default").textContent, "Ask me first");
});

test("disconnect waits for the yes, then shows the Connect button", async () => {
  let on = true;
  const o = await open({ "settings.github": () => (on ? ON : { connected: false, source: "vyre", needsReconnect: false }) }, () => { on = false; return { disconnected: true }; });
  press(o.el, "Disconnect");
  o.sees("Agents, CI and the Linked tab stop using your repos. Your password keeps working.");
  assert.deepEqual(o.sent(), []);
  press(o.el, "Cancel");
  o.not("stop using your repos");
  press(o.el, "Disconnect");
  press(o.el, "gh-offgo");
  await o.settle();
  assert.deepEqual(o.sent(), [["settings.github-disconnect", {}]]);
  assert.ok(o.has("Connect GitHub"));
});

test("a connection GitHub no longer accepts asks to be connected again", async () => {
  const o = await open({ "settings.github": { ...ON, needsReconnect: true } }, () => ({ authUrl: "https://github.com/login/oauth/authorize?state=r" }));
  o.sees("Reconnect GitHub once");
  o.sees("@octo");
  assert.ok(o.has("Disconnect"));
  o.not("Where Vyre can work");
  press(o.el, "Reconnect");
  await o.settle();
  assert.equal(went.length, 1);
});

test("coming back from GitHub finishes the sign-in and opens on it, with the code gone from the address", async () => {
  place.hash = "#github_connect_code=abc&github_connect_state=xyz";
  captureGithubReturn();
  assert.equal(place.hash, "");
  let on = false;
  const o = await open({ "settings.github": () => (on ? ON : { connected: false, source: "vyre", needsReconnect: false }) }, () => { on = true; return { login: "octo" }; }, ["still"]);
  assert.deepEqual(o.sent(), [["settings.github-complete", { code: "abc", state: "xyz" }]]);
  o.sees("@octo");
  assert.equal(takeGithubReturn(), null);
});

test("a refused or cancelled sign-in says so", async () => {
  place.hash = "#github_connect=denied";
  const o = await open({ "settings.github": { connected: false, source: "vyre", needsReconnect: false } });
  assert.equal(place.hash, "");
  o.sees("GitHub was not connected. You cancelled it on GitHub.");
  place.hash = "#github_connect_code=abc&github_connect_state=old";
  const n = await open({ "settings.github": { connected: false, source: "vyre", needsReconnect: false } }, () => { throw new DataError("That sign-in link is not valid any more. Connect GitHub again.", "input.invalid"); });
  n.sees("That sign-in link is not valid any more.");
  assert.ok(n.has("Connect GitHub"));
});

test("the GitHub calls are the server's own", () => {
  assert.deepEqual(["settings.github", "settings.github-reach", "settings.github-policy", "settings.github-usage"].map((n) => maps.get?.[n]?.cap), ["github.me.status", "github.me.reach", "github.me.policy.get", "github.me.usage"]);
  assert.deepEqual(["settings.github-connect", "settings.github-complete", "settings.github-policy-set", "settings.github-disconnect"].map((n) => maps.act?.[n]?.cap), ["github.me.connect", "github.me.complete", "github.me.policy.set", "github.me.disconnect"]);
});

const HERE = { available: true, on: false };
const NOT_YET = { "settings.github": { connected: false, source: "vyre", needsReconnect: false } };

test("the sign-in on this computer: looked at only after a press, shown by name, used only after a yes", async () => {
  const answers: Answers = { ...NOT_YET, "settings.github-own": HERE };
  const o = await open(answers, (a) => (a === "settings.github-own-look" ? { ...HERE, found: "<b>octo" } : { on: true }));
  assert.deepEqual(o.sent(), []);
  o.not("octo");
  press(o.el, "Use the sign-in on this computer");
  o.sees("Looking…");
  await o.settle();
  o.sees("@<b>octo");
  o.sees("It reaches every repo of that account.");
  assert.deepEqual(o.sent(), [["settings.github-own-look", {}]]);
  press(o.el, "Cancel");
  o.not("octo");
  press(o.el, "Use the sign-in on this computer");
  await o.settle();
  press(o.el, "Use it");
  await o.settle();
  assert.deepEqual(o.sent().at(-1), ["settings.github-own-set", { login: "<b>octo" }]);
});

test("the sign-in on this computer in use: the account, what git may do, and one press stops it", async () => {
  const o = await open({ ...NOT_YET, "settings.github-own": { available: true, on: true, login: "octo" } });
  o.sees("@octo");
  o.sees("Push to main");
  o.not("Merge a pull request");
  o.not("Where Vyre can work");
  o.sees("Used by");
  assert.ok(o.has("Connect GitHub"), "pull requests still need it");
  press(o.el, "Stop using it");
  await o.settle();
  assert.deepEqual(o.sent(), [["settings.github-own-set", {}]]);
});

test("the sign-in on this computer is offered where no GitHub app is set up, and nowhere it can not be used", async () => {
  const none = { connected: false, needsReconnect: false };
  const o = await open({ "settings.github": none, "settings.github-own": HERE });
  assert.ok(o.has("Use the sign-in on this computer"));
  const away = await open({ "settings.github": none, "settings.github-own": { available: false, on: false } });
  away.sees("GitHub is not set up on this Space.");
  assert.ok(!away.has("Use the sign-in on this computer"));
  const on = await open({ "settings.github-own": HERE });
  assert.ok(!on.has("Use the sign-in on this computer"), "a connected GitHub goes first");
});

test("no sign-in on this computer, or a refusal, says so and changes nothing", async () => {
  const answers: Answers = { ...NOT_YET, "settings.github-own": HERE };
  const o = await open(answers, () => ({ ...HERE, why: "none" }));
  press(o.el, "Use the sign-in on this computer");
  await o.settle();
  o.sees("Git on this computer has no GitHub sign-in.");
  assert.ok(!o.has("Use it"));
  const n = await open(answers, (a) => { if (a === "settings.github-own-set") throw new DataError("This computer is signed in to another GitHub account now.", "validation.precondition_failed"); return { ...HERE, found: "octo" }; });
  press(n.el, "Use the sign-in on this computer");
  await n.settle();
  press(n.el, "Use it");
  await n.settle();
  n.sees("Not changed. This computer is signed in to another GitHub account now.");
});
