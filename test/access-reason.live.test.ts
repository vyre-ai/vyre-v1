// On a running Vyre: an agent that read something closed asks for access with a reason. Nobody has to say yes first, and whoever decides gets the reason only when they may open what it came from.
import assert from "node:assert/strict";
import test from "node:test";
import { as } from "./support/people.ts";
import { bodies, fresh, key, qs, settle, turn, world } from "./carried-words-kit.ts";
import type { World } from "./carried-words-kit.ts";
import { ok } from "./support/model-space.ts";

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
const WHY = "the limit is 310k";

/** Noah has a folder of his own to decide about, and the agent asks for it for the owner. `place`: the chat it asks in. */
async function askIn(w: World, place: string, read: boolean): Promise<string> {
  const project = (await ok(w.d, w.noah.token, "projects.create" as never, { type: "project", title: "Noah plan", ...key() } as never)) as Any;
  const { folder } = (await ok(w.d, w.noah.token, "files.folder.create" as never, { parentId: project.folderId, name: "Noah papers", ...key() } as never)) as Any;
  const resource = { type: "folder", id: folder.folderId };
  await turn(w, place, ...(read ? [["tasks_get", { taskId: w.closed }] as never] : []), ["access_request", { resource, level: "manage", note: WHY, ...key() }]);
  return folder.folderId;
}
const seenByNoah = async (w: World): Promise<string> => {
  let all = "";
  for (const [cap, input] of [["access.requests.list", {}], ["tasks.list", { scope: "all", limit: 200 }], ["tasks.needs_you", {}], ["notifications.list", {}], ["threads.list", {}]] as const)
    all += JSON.stringify((await as(w.d, w.noah.token)(cap as never, input as never)).data ?? null);
  return all;
};

for (const read of [true, false])
  test(read ? "after reading something closed to him, Noah gets the ask and not the reason" : "with nothing read, Noah gets the reason", { timeout: 300_000 }, () => world(async (w) => {
    const c = await fresh(w);
    const folder = await askIn(w, c, read);
    assert.equal((await qs(w)).length, 0, "asking for access needs no yes");
    const asks = async (): Promise<Any[]> => (((await as(w.d, w.noah.token)("access.requests.list" as never, {} as never)).data as Any)?.requests ?? []).filter((r: Any) => r.resource.id === folder);
    await settle(w, "the ask reached Noah", async () => (await asks()).length === 1 && (await seenByNoah(w)).includes("access to"));
    assert.equal((await asks())[0].note, read ? undefined : WHY);
    if (read) assert.doesNotMatch(await seenByNoah(w), /310k/);
  }));

test("in a chat with Noah, words can not travel as the reason, the key or the name of a thing", { timeout: 300_000 }, () => world(async (w) => {
  const c = await fresh(w);
  // the agent opens nothing closed while Noah is in the chat, so it reads it before
  assert.match(await turn(w, c, ["tasks_get", { taskId: w.closed }]), /310k/, "the agent read it while the owner was alone in the chat");
  await ok(w.d, w.owner.token, "threads.members.add", { threadId: c, personId: w.noah.id });
  const before = (await bodies(w, w.owner.token, c)).length;
  await turn(w, c, ["access_request", { resource: { type: "folder", id: "fld_limit310k" }, level: "view", note: WHY, idempotencyKey: "limit310k" }]);
  await settle(w, "the agent answered", async () => (await bodies(w, w.owner.token, c)).length > before + 1);
  // the ask was really made, only its card is not in the chat
  assert.match(JSON.stringify((await as(w.d, w.owner.token)("access.requests.list" as never, { mine: true } as never)).data), /fld_limit310k/);
  const chat = JSON.stringify((await as(w.d, w.noah.token)("chat.messages.list", { threadId: c })).data);
  assert.doesNotMatch(chat + (await seenByNoah(w)), /310k/);
}));
