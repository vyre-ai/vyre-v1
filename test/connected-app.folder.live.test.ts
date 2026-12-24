// A connected app\x27s folder, on a real server: its person\x27s and the app\x27s only. Not the owner of the Space\x27s, who can not give themselves the app either, and still not after the app is removed.
import assert from "node:assert/strict";
import { expectStatus } from "../golden/steps/02-space.ts";
import { Client, signIn, withOutsideSpace as withSpace } from "./support/outside-client.ts";

withSpace("a connected app\x27s folder opens to its person only, also once the app is removed", async (s, owner, mcp) => {
  const noah = s.signedIn("usr_noah");
  const { agentId } = await signIn(s, new Client(mcp), noah);
  await s.d.hooks?.pump?.();
  const folderId = (expectStatus(await s.call("agents.get", noah, { agentId }), 200, "agents.get") as { agent: { folderId: string } }).agent
    .folderId as string;
  expectStatus(
    await s.call("files.create", noah, { folderId, name: "secret.txt", content: { text: "zebra" }, idempotencyKey: "ca-1" }),
    200,
    "files.create",
  );
  const shut = async (when: string): Promise<void> => {
    const listed = await s.call("files.list", owner, { folder: folderId });
    assert.doesNotMatch(JSON.stringify(listed), /secret\.txt/, `${when}: the owner of the Space sees nothing in it`);
  };
  await shut("connected");
  const agent = { type: "agent", id: agentId };
  const me = { kind: "person", id: "usr_olivia" };
  assert.notEqual((await s.call("access.share", owner, { resource: agent, subject: me, level: "use" })).status, 200);
  assert.notEqual((await s.call("access.audience_set", owner, { resource: agent, audience: "added" })).status, 200);
  await shut("after trying to share it");
  expectStatus(await s.call("mcp.connected.remove", noah, { agentId }), 200, "mcp.connected.remove");
  await s.d.hooks?.pump?.();
  await shut("removed");
});
