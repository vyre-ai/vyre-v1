// The server's replacement of a role line (used to take a job's words off an old teammate): it replaces only the role it read. A role changed in between stays.
import test from "node:test";
import assert from "node:assert/strict";
import { handlers } from "../impl.ts";
import { harness } from "../fixtures/harness.ts";
import type { Harness } from "../fixtures/harness.ts";

type Out = { agentId: string; role: string; agent: { agentId: string; role: string } };

const h = handlers as unknown as Record<string, (ctx: Harness["ctx"], input: unknown) => Promise<Out>>;

test("a role that changed since the server read it is not replaced", async () => {
  const hn = harness();
  const server = hn.as({ kind: "service", id: "svc_host" });
  const agentId = (await h["agents.create"]!(hn.ctx, { name: "Mate", role: "The words of a job.", idempotencyKey: "rlr-1" })).agent.agentId;
  const read = (await h["agents.role_line.replace"]!(server, { agentId })).role;
  await h["agents.role_line.set"]!(hn.ctx, { agentId, description: "Keeps the books." });

  const late = await h["agents.role_line.replace"]!(server, { agentId, was: read, next: "A teammate." });
  assert.equal(late.role, "Keeps the books.");
  assert.equal((await h["agents.get"]!(hn.ctx, { agentId })).agent.role, "Keeps the books.");

  await h["agents.role_line.replace"]!(server, { agentId, was: "Keeps the books.", next: "A teammate." });
  assert.equal((await h["agents.get"]!(hn.ctx, { agentId })).agent.role, "A teammate.");
});
