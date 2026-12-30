// Ticket 765: a card that says everyone in the Space still names a guest from outside who can open the task.
import test from "node:test";
import assert from "node:assert/strict";
import { world } from "./guest-channel-kit.ts";
import { api, ok } from "./member-key-kit.ts";
import { clock } from "./memory-live-kit.ts";
import { taskReaders } from "../modules/gate/handlers/task-readers.ts";

test("the card names a guest beside everyone in the Space, and no member", { timeout: 300_000 }, async () => {
  const w = await world();
  const d = w.d;
  try {
    const guest = await w.invite(w.pub, "reply", "gus@example.com", "gustav");
    const settle = async (): Promise<void> => {
      for (let k = 0; k < 8; k++) {
        clock.t += 1000;
        await d.hooks?.pump?.();
        await new Promise((r) => setTimeout(r, 40));
      }
    };
    const taskId = (await ok(d, d.token, "tasks.create", { title: "Zebrafinch", kind: "work", idempotencyKey: "g-task", assigned: { kind: "person", id: "usr_olivia" }, source: { kind: "chat", id: w.other.mainThreadId } })).task.id as string;
    await settle();
    const made = await w.o("projects.create", { type: "project", title: "Garden", idempotencyKey: "g-pj" });
    await ok(d, d.token, "projects.members.set", { projectId: made.projectId ?? made.project.projectId, principal: guest.personId, role: "guest", idempotencyKey: "g-pm" });
    await settle();
    for (const cap of ["tasks.links.add", "tasks.links.remove"]) {
      await ok(d, d.token, cap, { taskId, recordId: made.recordId ?? made.project.recordId, idempotencyKey: cap });
      await settle();
    }
    assert.equal((await api(d, guest.token, "tasks.get", { taskId })).status, 200, "the guest still opens it");
    const read = async (token: string, cap: string, input: unknown): Promise<unknown> => {
      const r = await api(d, token, cap, input);
      if (r.status !== 200) throw { error: (r.data as { error?: unknown }).error };
      return (r.data as { data?: unknown }).data ?? r.data;
    };
    const tokens: Record<string, string> = { usr_olivia: d.token, [w.maya.personId]: w.maya.token, [guest.personId]: guest.token };
    const ctx = {
      call: (cap: string, i: unknown) => read(d.token, cap, i),
      readAs: async (x: { principal: { id: string } }, cap: string, i: unknown) => {
        const token = tokens[x.principal.id];
        if (!token) throw { error: { code: "permission.denied" } };
        return read(token, cap, i);
      },
      inSeat: () => false,
    } as never;
    const card = await taskReaders(ctx, "tasks.update", { taskId, title: "x" }, undefined, "usr_olivia");
    assert.ok(card!.names.includes("everyone in the Space"), JSON.stringify(card!.names));
    assert.ok(card!.names.includes("gustav"), JSON.stringify(card!.names));
    assert.equal(card!.names.includes("maya"), false, JSON.stringify(card!.names));
  } finally {
    await w.stop();
  }
});
