// The Allow screen and its doors: what it says, what it marks as the app's own words, and what a link may and may not do.
import test from "node:test";
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import { AllowScreen, CAN_DO, SELF_DECLARED, STOPS, endedWords, framed } from "./AllowScreen.tsx";
import { routeDesktopLink } from "../shell/session/desktop.ts";

const never = (): Promise<unknown> => new Promise(() => undefined);

test("before a number is typed it never offers Allow", () => {
  const html = renderToStaticMarkup(<AllowScreen call={never} me="Dana" />);
  assert.ok(!html.includes('data-testid="allow-allow"'));
});

test("the words hold what was decided", () => {
  assert.match(SELF_DECLARED, /calls itself\. Vyre has not checked it\./);
  assert.match(CAN_DO, /what you can here, and no more/);
  assert.match(STOPS, /Sends, posts and payments still wait for your yes/);
  assert.match(endedWords({ error: { code: "auth.expired" } }), /ended/);
  assert.match(endedWords({ error: { code: "permission.role_lacks_permission" } }), /cannot add agents/);
});

test("inside a frame nothing is offered", () => {
  const self = {};
  assert.equal(framed({ top: self, self }), false);
  assert.equal(framed({ top: {}, self }), true);
  assert.equal(framed({ self }), false);
});

test("a deep link opens Allow only with a well-formed request, and never from a sign-in link", () => {
  const base = { address: "https://northwind.vyre.run", allow: "oar_abc123" };
  assert.deepEqual(routeDesktopLink({ action: "open", params: base }), {
    kind: "allow",
    address: "https://northwind.vyre.run",
    request: "oar_abc123",
  });
  assert.deepEqual(routeDesktopLink({ action: "open", params: { ...base, allow: "javascript:alert(1)" } }), {
    kind: "signin",
    address: "https://northwind.vyre.run",
  });
  assert.deepEqual(routeDesktopLink({ action: "signin", params: base }), {
    kind: "signin",
    address: "https://northwind.vyre.run",
  });
  assert.equal(
    routeDesktopLink({ action: "open", params: { address: "http://evil.example", allow: "oar_abc123" } }),
    null,
    "an address that is neither https nor loopback goes nowhere",
  );
  assert.deepEqual(
    routeDesktopLink({ action: "open", params: { address: "http://127.0.0.1:41800", allow: "oar_abc123" } }),
    { kind: "allow", address: "http://127.0.0.1:41800", request: "oar_abc123" },
    "a Personal Space lives on loopback",
  );
});

import { createRoot } from "test-renderer";
import { find, flush, installDom, mount, press, textOf, typeInto } from "../../../../ui/src/testing/dom.ts";
import { ASK_LINE, SETUP_LINE, SETUP_TITLE, TYPE_IT } from "./AllowScreen.tsx";

/** The screen after its person has typed the app's number. */
async function typed(call: (cap: string, input: unknown) => Promise<unknown>, me: string) {
  const s = await mount(createRoot, <AllowScreen call={call} me={me} />);
  await typeInto(find(s, "allow-number-box"), "482113");
  await press(find(s, "allow-continue"));
  await flush();
  return s;
}

test("an owner or admin chooses what it may do: Ask me first is the default and sends no grant; Act for me, including setup is a choice that says what it means in one line and sends the grant; a member sees no choice", async () => {
  installDom();
  const request = (canSetup: boolean) => ({
    request: {
      clientName: "Claude Code",
      spaceName: "Northwind",
      expiresAt: 1,
      rejoins: false,
      ...(canSetup ? { canSetup: true } : {}),
    },
  });
  const calls: { cap: string; input: unknown }[] = [];
  const fake = (canSetup: boolean) => async (cap: string, input: unknown) => {
    calls.push({ cap, input });
    return cap === "mcp.oauth.request" ? request(canSetup) : { agentId: "agt_1", name: "Claude Code" };
  };
  const owner = await typed(fake(true), "Olivia");
  assert.match(textOf(owner), new RegExp(SETUP_TITLE));
  assert.match(textOf(find(owner, "allow-mode-line")), new RegExp(ASK_LINE.slice(0, 30)), "starts on Ask me first");
  await press(find(owner, "allow-allow"));
  await flush();
  assert.deepEqual(calls.find((c) => c.cap === "mcp.oauth.allow")?.input, { code: "482113" }, "no grant unless chosen");

  calls.length = 0;
  const chooser = await typed(fake(true), "Olivia");
  await press(find(chooser, "allow-mode-setup"));
  assert.match(textOf(find(chooser, "allow-mode-line")), new RegExp(SETUP_LINE.slice(0, 40)));
  await press(find(chooser, "allow-allow"));
  await flush();
  assert.deepEqual(calls.find((c) => c.cap === "mcp.oauth.allow")?.input, { code: "482113", setup: true });

  const member = await typed(fake(false), "Noah");
  assert.equal(find(member, "allow-mode-setup"), null, "no choice for a member");
  assert.equal(find(member, "allow-mode-line"), null);
});

test("without the number nothing about any app is shown: the person types what their app shows, and a wrong one says so and stays", async () => {
  installDom();
  const calls: { cap: string; input: unknown }[] = [];
  const call = async (cap: string, input: unknown) => {
    calls.push({ cap, input });
    if ((input as { code: string }).code !== "482113") throw { code: "validation.not_found" };
    return { request: { clientName: "Claude Code", spaceName: "Northwind", expiresAt: 1, rejoins: true, replaces: "Simba" } };
  };
  const s = await mount(createRoot, <AllowScreen call={call} me="Olivia" />);
  await flush();
  assert.deepEqual(calls, [], "nothing is asked before a number is typed");
  assert.match(textOf(s), new RegExp(TYPE_IT));
  assert.match(textOf(s), /Only type a number from an app you started yourself\./);
  assert.equal(find(s, "allow-allow"), null);
  await typeInto(find(s, "allow-number-box"), "000 000");
  await press(find(s, "allow-continue"));
  await flush();
  assert.match(textOf(find(s, "allow-number-error")), /No app is waiting with that number/);
  await typeInto(find(s, "allow-number-box"), "482 113");
  await press(find(s, "allow-continue"));
  await flush();
  assert.match(textOf(find(s, "allow-replaces")), /gives the agent of the Claude Code you connected before, Simba, to this one\. The earlier sign-in stops working/);
  await press(find(s, "allow-decline"));
  assert.deepEqual(calls.at(-1), { cap: "mcp.oauth.decline", input: { code: "482113" } });
});

