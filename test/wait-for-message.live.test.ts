// On a booted server: somebody asks to be told when a message arrives in a chat. Who is in the chat is told, once it happens. Who is outside, or was taken out meanwhile, is not told and learns nothing.
import test from "node:test";
import assert from "node:assert/strict";
import { boot, seededDir } from "./memory-live-kit.ts";
import { looks, ok, okAs, PEOPLE, providerFetch } from "./vault-turn-asker-kit.ts";
import type { Daemon } from "../host/src/daemon/daemon.ts";

const start = (dir: string): Promise<Daemon> => {
  const session = (h: Record<string, string | undefined>) => {
    const id = String(h["authorization"] ?? "").replace(/^Bearer /, "");
    return { space: "spc_core", principal: { kind: "person", id: PEOPLE.includes(id) ? id : "usr_olivia" }, device: "mac" };
  };
  return boot(dir, looks, undefined, { providerFetch, session } as never);
};
const status = (d: Daemon, id: string): string => (d.db!.all("SELECT status FROM runs_items WHERE id = ?", id)[0] as { status: string }).status;
const look = async (d: Daemon): Promise<void> => {
  await d.hooks!.pump();
  await d.hooks!.runPeriodic("runs.sweep_waits");
};
const waits = async (d: Daemon, who: string, on: Record<string, unknown>): Promise<string> =>
  String((await okAs(d, who, "runs.wait_for", { on, timeout: "1h" })).runId);

test("a message in a private channel wakes who waits for it in there, and nobody who is outside", async () => {
  const dir = seededDir();
  let d = await start(dir);
  try {
    const ch = (await ok(d, "channels.create", { name: "quiet-pay", visibility: "invite" })).channel;
    const other = (await ok(d, "channels.create", { name: "other-talk", visibility: "invite" })).channel;
    await ok(d, "channels.members.add", { channelId: ch.channelId, personIds: ["usr_mia", "usr_sana"] });
    await ok(d, "chat.post", { threadId: ch.mainThreadId, body: "From before anybody waited" });
    const on = { event: "message.received", filter: { threadId: ch.mainThreadId } };
    const w = {
      olivia: await waits(d, "usr_olivia", on),
      mia: await waits(d, "usr_mia", on),
      sana: await waits(d, "usr_sana", on),
      noah: await waits(d, "usr_noah", on),
      noahAny: await waits(d, "usr_noah", { event: "message.*" }),
      miaOther: await waits(d, "usr_mia", { event: "message.received", filter: { threadId: other.mainThreadId } }),
    };
    const all = (): Record<string, string> => Object.fromEntries(Object.entries(w).map(([k, id]) => [k, status(d, id)]));
    await look(d);
    assert.deepEqual([...new Set(Object.values(all()))], ["waiting"], "a message from before does not count");
    await ok(d, "chat.post", { threadId: other.mainThreadId, body: "Something else" });
    await look(d);
    assert.deepEqual([...new Set(Object.values(all()))], ["waiting"], "nor one in another chat, and Mia is not in that one");
    await ok(d, "channels.members.remove", { channelId: ch.channelId, personId: "usr_sana" });
    await ok(d, "chat.post", { threadId: ch.mainThreadId, body: "Pay goes up" });
    // the server stops before it looked: what happened is not lost
    await d.stop();
    d = await start(dir);
    await look(d);
    const told = { olivia: "succeeded", mia: "succeeded", sana: "waiting", noah: "waiting", noahAny: "waiting", miaOther: "waiting" };
    assert.deepEqual(all(), told);
    const said = (await okAs(d, "usr_mia", "runs.get", { runId: w.mia })) as unknown;
    assert.doesNotMatch(JSON.stringify(said), /Pay goes up/, "it says that it happened, not what was written");
    await ok(d, "chat.post", { threadId: ch.mainThreadId, body: "And again" });
    await look(d);
    assert.deepEqual(all(), told, "once");
  } finally {
    await d.stop();
  }
});
