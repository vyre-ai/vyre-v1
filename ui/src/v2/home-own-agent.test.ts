// Home names the person's own agent in the next step, never a shared one somebody else made (767).
import assert from "node:assert/strict";
import test from "node:test";
import { maps as shellMaps } from "./shell/live.ts";
import { wallHtml } from "./shell/view.ts";

const words = (html: string): string => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
const wall = (o: object = {}): string => wallHtml({ projects: [], screens: [{ name: "Home", items: [] }], screen: 0, openAsk: null, needs: 0, ...o } as never);

test("a shared agent somebody else made is never named as the person own: their own assistant is", () => {
  const sage = { id: "agent_sage", name: "Sage", status: "asleep", face: "", mine: false };
  const nova = { id: "agent_nova", name: "Nova", status: "idle", face: "", mine: true, assistant: true };
  const html = wall({ made: [nova, sage] });
  assert.match(words(html), /Now give Nova a goal\./);
  assert.doesNotMatch(words(html), /Now give Sage/);
  assert.match(html, /data-id="agent_sage"/, "the shared agent is still there to meet");
  assert.doesNotMatch(html, /data-id="agent_nova"/, "their own assistant is not one of the agents somebody made");
});

test("an agent they made themselves is named before their assistant, and an assistant alone is no made agent", () => {
  const nova = { id: "agent_nova", name: "Nova", status: "idle", face: "", mine: true, assistant: true };
  const otto = { id: "agent_otto", name: "Otto", status: "idle", face: "", mine: true };
  assert.match(words(wall({ made: [nova, otto] })), /Now give Otto a goal\./);
  assert.match(words(wall({ made: [nova] })), /Tell Vyre what you want done/);
});

test("the read behind Home marks which agents are theirs: their own assistant tells who is looking", () => {
  const agents = [
    { agentId: "a_me", name: "Nova", kind: "assistant", ownerId: "usr_me", status: "idle" },
    { agentId: "a_sage", name: "Sage", kind: "agent", ownerId: "usr_boss", status: "idle" },
    { agentId: "a_otto", name: "Otto", kind: "agent", ownerId: "usr_me", status: "idle" },
  ];
  const map = shellMaps.get!["shell.faces"] as { out: (a: unknown) => unknown };
  const got = map.out({ agents }) as { made: { id: string; mine?: boolean; assistant?: boolean }[] };
  assert.deepEqual(got.made.map((a) => [a.id, a.assistant === true, a.mine !== false]), [["a_me", true, true], ["a_sage", false, false], ["a_otto", false, true]]);
});
