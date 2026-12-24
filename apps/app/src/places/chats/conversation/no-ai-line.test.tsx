// The composer no-AI line for a colleague: it names who can add an account, asks them with one press (a Vault request), and never sends twice.
import test from "node:test";
import assert from "node:assert/strict";
import { createRoot } from "test-renderer";
import { find, flush, installDom, mount, press, textOf } from "../../../../../../ui/src/testing/dom.ts";
import { NoAiLine } from "./Conversation.tsx";

installDom();

function space(o: { admin?: boolean; requests?: unknown[]; fail?: boolean; held?: Promise<void> } = {}) {
  const calls: string[] = [];
  const call = async (cap: string): Promise<unknown> => {
    calls.push(cap);
    if (cap === "engine.account.resolve") return { allowed: false, why: "no_account" };
    if (cap === "providers.space_key.get") return { set: false, models: [], mayManage: o.admin === true };
    if (cap === "access.principals.list")
      return {
        principals: [{ id: "usr_o", kind: "person", name: "Ilian Ibarra", status: "active", roles: ["rol_owner"] }],
      };
    if (cap === "vault.requests.list") return { requests: o.requests ?? [] };
    if (cap === "vault.request") {
      if (o.fail) throw new Error("offline");
      await o.held;
      return { request: { id: "vrq_1" } };
    }
    throw new Error(cap);
  };
  const data = { call, nav: {}, me: { id: "usr_me", name: "Lee Park" } };
  return { data: data as never, calls };
}
const line = (data: never) => mount(createRoot, <NoAiLine data={data} threadId="thr_1" agentId="agt_1" />);
const sent = (calls: string[]) => calls.filter((c) => c === "vault.request").length;

test("a colleague sees who can add an account, asks once, and is told it was asked", async () => {
  let answer = (): void => undefined;
  const s = space({ held: new Promise<void>((r) => (answer = r)) });
  const root = await line(s.data);
  assert.match(textOf(find(root, "no-ai-line")), /Ilian Ibarra \(owner\) can add one for everyone\./);
  const button = find(root, "no-ai-ask");
  assert.match(textOf(button), /Ask Ilian Ibarra/);
  // a second press before the first has answered
  await press(button);
  await press(find(root, "no-ai-ask"));
  assert.equal(sent(s.calls), 1);
  answer();
  await flush();
  assert.equal(sent(s.calls), 1);
  assert.equal(find(root, "no-ai-ask"), null);
  assert.match(textOf(find(root, "no-ai-asked")), /Asked Ilian Ibarra to add one\./);
});

test("already asked, from before: it says so and offers no second ask", async () => {
  const root = await line(space({ requests: [{ name: "AI_key", state: "waiting" }] }).data);
  assert.ok(find(root, "no-ai-asked"));
  assert.equal(find(root, "no-ai-ask"), null);
});

test("a send that fails says so and the button stays", async () => {
  const root = await line(space({ fail: true }).data);
  await press(find(root, "no-ai-ask"));
  assert.match(textOf(find(root, "no-ai-line")), /That did not send\. Try again\./);
  assert.ok(find(root, "no-ai-ask"));
});

test("an owner or admin is not offered an ask", async () => {
  const root = await line(space({ admin: true }).data);
  assert.ok(find(root, "no-ai-line"));
  assert.equal(find(root, "no-ai-ask"), null);
});
