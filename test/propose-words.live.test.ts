// On a running Vyre: an agent that read something closed suggests a change to a folder a colleague looks after. The colleague would get a card with those words, so nothing is sent.
import assert from "node:assert/strict";
import test from "node:test";
import { as } from "./support/people.ts";
import { fresh, key, qs, settle, turn, world } from "./carried-words-kit.ts";
import type { World } from "./carried-words-kit.ts";
import { ok } from "./support/model-space.ts";

/** A folder of the owner that Noah may edit, and the agent's suggestion for it. */
async function suggest(w: World, read: boolean): Promise<string> {
  const project = (await ok(w.d, w.owner.token, "projects.create" as never, { type: "project", title: "Shared plan", ...key() } as never)) as unknown as { folderId: string };
  const { folder } = (await ok(w.d, w.owner.token, "files.folder.create" as never, { parentId: project.folderId, name: "Shared papers", ...key() } as never)) as unknown as { folder: { folderId: string } };
  const resource = { type: "folder", id: folder.folderId };
  await ok(w.d, w.owner.token, "access.share" as never, { resource, subject: { kind: "person", id: w.noah.id }, level: "edit", ...key() } as never);
  return turn(w, await fresh(w), ...(read ? [["tasks_get", { taskId: w.closed }] as never] : []), ["access_propose_change", { resource, change: { name: "limit is 310k" }, note: "the limit is 310k", ...key() }]);
}
const noahsCards = async (w: World): Promise<string> =>
  JSON.stringify((await as(w.d, w.noah.token)("tasks.list" as never, { scope: "all", limit: 200 } as never)).data ?? null);

test("after reading something closed to Noah, a suggestion to him is refused, and the agent is told why", { timeout: 300_000 }, () => world(async (w) => {
  assert.match(await suggest(w, true), /not open to everyone/);
  assert.doesNotMatch(await noahsCards(w), /310k|proposes a change/);
  assert.equal((await qs(w)).length, 0);
}));

test("with nothing read, the suggestion reaches Noah without a yes", { timeout: 300_000 }, () => world(async (w) => {
  await suggest(w, false);
  await settle(w, "Noah got it", async () => (await noahsCards(w)).includes("310k"));
  assert.equal((await qs(w)).length, 0);
}));
