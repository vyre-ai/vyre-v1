// @reads /modules/mounts/handlers/engine.ts
// mounts.engine_folders (owner ruling 3 Nov): the folders a person mounted from their own computers, with the path there, for that person's CLI engine. Only Vyre itself asks; a person, an agent or
// an outside actor is refused. A cloud mount and someone else's folder are never in the answer.
import test from "node:test";
import assert from "node:assert/strict";
import type { Ctx } from "../../../packages/contracts/src/ctx.ts";
import { handlers } from "../impl.ts";
import { harness } from "../fixtures/world.ts";

type Row = Record<string, unknown>;
const call = (ctx: Ctx, cap: string, input: Row): Promise<Row> =>
  (handlers as unknown as Record<string, (c: Ctx, i: unknown) => Promise<Row>>)[cap]!(ctx, input);

test("the engine's folders: the person's own local mounts, with their paths, for Vyre itself only", async () => {
  const w = harness();
  const mine = await call(w.ctx, "mounts.add", {
    into: "fld_into",
    source: { kind: "local", deviceId: "dev_mac", localPath: "/Users/maya/Contracts" },
  });
  const ravi = w.as({ kind: "person", id: "usr_ravi" });
  await call(ravi, "mounts.add", {
    into: "fld_into",
    source: { kind: "local", deviceId: "dev_pc", localPath: "/home/ravi/notes" },
  }).catch(() => undefined);
  const host = w.as({ kind: "service", id: "svc_host" });
  const out = await call(host, "mounts.engine_folders", { person: "usr_owner" });
  assert.deepEqual(out["folders"], [
    { mountId: mine["mountId"], folderId: mine["folderId"], deviceId: "dev_mac", path: "/Users/maya/Contracts", name: "Contracts" },
  ]);
  assert.deepEqual((await call(host, "mounts.engine_folders", { person: "usr_nobody" }))["folders"], []);
  // asked about one folder: the owner is told nothing extra, anybody else that it is on another person's computer
  const about = { folderId: mine["folderId"] };
  assert.equal((await call(host, "mounts.engine_folders", { person: "usr_owner", ...about }))["theirs"], undefined);
  assert.deepEqual(await call(host, "mounts.engine_folders", { person: "usr_nobody", ...about }), { folders: [], theirs: true });
  for (const who of [w.ctx, w.as({ kind: "agent", id: "agt_1" }), w.as({ kind: "actor", id: "act_1" })]) {
    await assert.rejects(
      () => call(who, "mounts.engine_folders", { person: "usr_owner" }),
      /only Vyre itself reads where a person's folders are/,
    );
  }
});

test("a folder that was on a computer only and has been removed is said to be removed", async () => {
  const w = harness();
  const add = (name: string, mode: string) =>
    call(w.ctx, "mounts.add", { into: "fld_into", mode, source: { kind: "local", deviceId: "dev_mac", localPath: `/Users/maya/${name}` } });
  const live = await add("Live", "live_only");
  const copied = await add("Copied", "server_copy");
  const host = w.as({ kind: "service", id: "svc_host" });
  const about = async (folderId: unknown) => (await call(host, "mounts.engine_folders", { person: "usr_owner", folderId }))["removed"];
  assert.equal(await about(live["folderId"]), undefined);
  await call(w.ctx, "mounts.remove", { mountId: live["mountId"], keepCopy: true });
  await call(w.ctx, "mounts.remove", { mountId: copied["mountId"], keepCopy: true });
  assert.equal(await about(live["folderId"]), true);
  assert.equal(await about(copied["folderId"]), undefined, "a folder with its files copied here goes on as a folder in Vyre");
});

test("a computer folder says where it is to the person whose computer it is, and to nobody else", async () => {
  const w = harness();
  const made = await call(w.ctx, "mounts.add", { into: "fld_into", source: { kind: "local", deviceId: "dev_mac", localPath: "/Users/maya/Contracts" } });
  const at = async (ctx: Ctx) => ((await call(ctx, "mounts.get", { mountId: made["mountId"] }))["mount"] as Row)["localPath"];
  assert.equal(await at(w.ctx), "/Users/maya/Contracts");
  assert.equal(await at(w.as({ kind: "person", id: "usr_ravi" })), undefined);
});

test("Windows: a folder added from a PC is kept, by drive letter, share or long form; a relative path or a device is not", async () => {
  const w = harness();
  // each leaf differs: the folder's name is the leaf, and two of one name cannot sit in one folder
  const paths = [
    "C:\\Users\\Dana Reyes\\Client Files",
    "D:/Matters",
    "\\\\nas\\legal\\Shared",
    "\\\\?\\C:\\Users\\dana\\Deep",
    "\\\\?\\UNC\\nas\\legal\\Archive",
    "Relative\\x",
    "\\\\.\\pipe\\agent",
    "C:loose",
  ];
  const added: string[] = [];
  for (const localPath of paths) {
    const r = await call(w.ctx, "mounts.add", {
      into: "fld_into",
      source: { kind: "local", deviceId: "dev_pc", localPath },
    }).catch(() => null);
    if (r) added.push(localPath);
  }
  const host = w.as({ kind: "service", id: "svc_host" });
  const got = ((await call(host, "mounts.engine_folders", { person: "usr_owner" }))["folders"] as Row[]).map(
    (f) => f["path"],
  );
  assert.equal(added.length, paths.length, "mounts.add keeps what the device names; the engine's list is what decides");
  assert.deepEqual(
    [...got].sort(),
    paths.slice(0, 5).sort(),
    "every absolute Windows path reaches the engine; a relative path, a device and a drive-relative path do not",
  );
});
