// An option an agent offers, pressed in the chat of 1.0: the words are the agent's, so they are only ever posted, and the post says it was a press.
import test from "node:test";
import assert from "node:assert/strict";
import { createRoot } from "test-renderer";
import { Dimensions } from "react-native";
import { press as click, flush, installDom, mount } from "../../../../../../ui/src/testing/dom.ts";
import type { Node } from "../../../../../../ui/src/testing/dom.ts";
import { Composer } from "../../../../../../ui/src/Composer/index.tsx";
import { installComposerForTests } from "../../../../../../ui/src/Composer/Deferred.tsx";
import { forgetPressed } from "../../../../../../ui/src/stream/Blocks.tsx";
import { Conversation } from "./Conversation.tsx";
import { createSample } from "./sample.ts";
import { CrewProvider } from "../crew/context.tsx";

installComposerForTests(Composer);
Dimensions.set({ window: { width: 1280, height: 800, scale: 1, fontScale: 1 }, screen: { width: 1280, height: 800, scale: 1, fontScale: 1 } });

const HELPER = { kind: "helper", id: "thr_numbers", parentThreadId: "thr_0", title: "Three-year cost", name: "Numbers", agentId: "agt_numbers", state: "working", startedAt: 1_000, elapsedMs: 5_000, tokensIn: 0, tokensOut: 0, costMicros: 0 };
const F = "```";

async function press(option: string): Promise<Array<{ cap: string; input: Record<string, unknown> }>> {
  forgetPressed(); // each option is pressed in a chat of its own
  const s = createSample("idle");
  const calls: Array<{ cap: string; input: Record<string, unknown> }> = [];
  const data = {
    ...s.data,
    call: async (cap: string, input: unknown) => {
      calls.push({ cap, input: input as Record<string, unknown> });
      if (cap === "engine.crew.status") return { members: [HELPER], totals: { members: 1, working: 1, done: 0, needsYou: 0, failed: 0, stopped: 0, tokensIn: 0, tokensOut: 0, costMicros: 0, filesChanged: 0, added: 0, deleted: 0, elapsedMs: 5_000 } };
      return s.data.call(cap, input as never);
    },
  };
  const rows = s.replica.rows("messages") as unknown as Array<Record<string, unknown> & { author: { kind: string }; threadSeq: number }>;
  const like = rows.find((m) => m.author.kind === "agent" && m["kind"] !== "quiet")!;
  s.replica.put("messages", [{ ...like, id: "m_offer", messageId: "m_offer", threadSeq: Math.max(...rows.map((m) => m.threadSeq)) + 1, body: `Done.\n\n${F}choices\n${option}\nKeep it\n${F}\n` } as never]);
  const root = await mount(createRoot, <CrewProvider call={data.call as never} threadId={data.threadId}><Conversation data={data as never} /></CrewProvider>);
  await flush();
  const all = (n: Node | string): Node[] => (typeof n === "string" ? [] : [n, ...(n.children as Array<Node | string>).flatMap(all)]);
  const button = all(root).find((n) => /^choice-.*-0$/.test(String(n.props.testID ?? n.props["data-testid"] ?? "")));
  assert.ok(button, "the option is a button");
  calls.length = 0;
  await click(button);
  await flush();
  return calls;
}

test("a press posts the words and says it was a press; it steers no helper and runs no command", async () => {
  const restore = installDom();
  try {
    for (const option of ["Send it to the whole team", "@Numbers use the 8% rate", "/compact"]) {
      const calls = await press(option);
      const posts = calls.filter((c) => c.cap === "chat.post");
      assert.deepEqual(posts.map((c) => c.input["body"]), [option]);
      assert.match(String(posts[0]!.input["idempotencyKey"]), /^pick_/);
      assert.equal(calls.some((c) => c.cap === "chat.helper.steer"), false);
    }
  } finally {
    restore();
  }
});
