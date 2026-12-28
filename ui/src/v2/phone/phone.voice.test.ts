// The voice key card is the computer chat's own, so the phone must answer the names it asks with. ElevenLabs is a stub here: nothing leaves the machine.
import test from "node:test";
import assert from "node:assert/strict";
import { createTestClock } from "../clock.ts";
import { createLiveProvider } from "../provider/index.ts";
import { maps } from "./live.ts";

function open() {
  const calls: { cap: string; input: Record<string, unknown> }[] = [];
  const call = async (cap: string, input: unknown) => {
    calls.push({ cap, input: input as Record<string, unknown> });
    return cap === "talk.status" ? { source: "none", spaceOn: false, mayManage: true } : {};
  };
  return { data: createLiveProvider({ call }, maps, createTestClock()), calls };
}

test("the phone knows whether Talk is on", async () => {
  assert.deepEqual(await open().data.get("room.voice"), { source: "none", spaceOn: false, mayManage: true });
});

test("the key typed on the phone goes to the Vault call, for me or for everyone", async () => {
  const s = open();
  await s.data.act("room.voice.mine", { provider: "elevenlabs", key: "el-STUB" });
  await s.data.act("room.voice.space", { provider: "elevenlabs", key: "el-STUB" });
  assert.deepEqual(s.calls.map((c) => [c.cap, (c.input["fields"] as { value: string }[])[0]!.value]), [["talk.connect", "el-STUB"], ["talk.space.connect", "el-STUB"]]);
});
