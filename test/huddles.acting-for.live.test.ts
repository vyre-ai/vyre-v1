// An agent works for somebody: it gets into a chat's huddle only if that person can open the chat, and so can it. A booted daemon with the real access checker; the model is a stand-in.
import test from "node:test";
import assert from "node:assert/strict";
import { boot, connect, newAgent, seededDir, standIn } from "./memory-live-kit.ts";
import { ok, PEOPLE, providerFetch } from "./vault-turn-asker-kit.ts";
import { stop } from "./support/eco-live.ts";

process.env["VYRE_DEV_LICENSE"] = "1";

test("an agent's huddle calls count the person it works for", { timeout: 180_000 }, async () => {
  let agent = "", other = "";
  // a token is a person's id, or `desk+usr_x` / `other+usr_x`: that agent working for that person
  const session = (h: Record<string, string | undefined>) => {
    const t = String(h["authorization"] ?? "").replace(/^Bearer /, "");
    const [name, forWhom] = t.split("+");
    if (name === "desk" || name === "other") return { space: "spc_core", principal: { kind: "agent", id: name === "desk" ? agent : other }, actingFor: forWhom, device: "mac" };
    return { space: "spc_core", principal: { kind: "person", id: PEOPLE.includes(t) ? t : "usr_olivia" }, device: "mac" };
  };
  const d = await boot(seededDir(), standIn, undefined, { providerFetch, session } as never);
  let n = 0;
  const call = async (who: string, cap: string, input: object = {}) => {
    const r = await fetch(`${d.url}/v1/${cap.replaceAll(".", "/")}`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${who}` }, body: JSON.stringify({ ...(cap === "huddles.get" ? {} : { idempotencyKey: `h-${++n}` }), ...input }) });
    const b = (await r.json()) as { data?: { huddle?: { huddleId: string } | null }; error?: { code: string; message: string } };
    return { status: r.status, huddle: b.data?.huddle, said: b.error ? `${b.error.code}: ${b.error.message}` : "" };
  };
  try {
    await connect(d);
    agent = String((await newAgent(d, "Desk")).id);
    other = String((await newAgent(d, "Elsewhere")).id);
    const chat = String((await ok(d, "threads.start", { kind: "chat", agentIds: [agent], title: "Private", first: "hello" })).thread.threadId);
    const madeUp = `${chat.slice(0, -6)}000000`;

    // Noah is not in the chat: the same words whether he asks or an agent asks for him, for this chat as for one that is not there
    for (const cap of ["huddles.start", "huddles.get"]) {
      for (const who of ["desk+usr_noah", "usr_noah"]) {
        const nothing = await call(who, cap, { threadId: madeUp });
        const r = await call(who, cap, { threadId: chat });
        assert.deepEqual([r.status, r.said], [nothing.status, nothing.said], `${who} ${cap}`);
      }
    }
    assert.equal((await call("usr_olivia", "huddles.get", { threadId: chat })).huddle, null, "no huddle was started");
    // an agent that is not in the chat does not get in because the person it works for is
    assert.equal((await call("other+usr_olivia", "huddles.start", { threadId: chat })).status, 404, "an agent outside the chat");

    const started = await call("usr_olivia", "huddles.start", { threadId: chat });
    assert.equal(started.status, 200, started.said);
    const huddleId = started.huddle!.huddleId;
    // the agent holds a seat in Olivia's huddle, and may use it for nobody who can not open the chat
    const calls: Array<[string, object]> = [
      ["huddles.get", { huddleId }],
      ["huddles.bring", { huddleId, via: "member", member: "usr_noah" }],
      ["huddles.mute", { huddleId, on: true }],
      ["huddles.speaking", { huddleId, on: true }],
      ["huddles.beat", { huddleId }],
      ["huddles.ice", { huddleId }],
      ["huddles.signal", { huddleId, to: "usr_olivia", kind: "bye" }],
      ["huddles.leave", { huddleId }],
    ];
    for (const who of ["desk+usr_noah", "usr_noah"])
      for (const [cap, input] of calls) {
        const r = await call(who, cap, input);
        assert.deepEqual([r.status, r.said], [404, "validation.not_found: That huddle does not exist or is not yours."], `${who} ${cap}`);
      }
    // for Olivia, who can open it, the same agent still works
    assert.equal((await call("desk+usr_olivia", "huddles.get", { huddleId })).status, 200);
    assert.equal((await call("desk+usr_olivia", "huddles.start", { threadId: chat })).status, 200);
    assert.equal((await call("desk+usr_olivia", "huddles.mute", { huddleId, on: true })).status, 200);
  } finally {
    await stop(d);
  }
});
