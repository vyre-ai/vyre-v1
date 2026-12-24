// A folder you own and share: what a colleague adds to it opens for you too, on a started server.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { bootReach } from "./support/reach-kit.ts";
import type { Reach } from "./support/reach-kit.ts";

// eslint-disable-next-line
type Any = any;
let r: Reach;
let top = "";
before(async () => {
  r = await bootReach();
  top = (await r.must("owner", "files.tree", {}) as Any).roots.find((x: Any) => x.key === "personal" && x.folderId).folderId;
}, { timeout: 180_000 });
after(async () => { await r?.stop(); });

test("the owner of a shared folder opens and trashes what a colleague adds, is listed once, and Remove everybody keeps them in", async () => {
  const folder = (await r.must("owner", "files.folder.create", { parentId: top, name: "Plans" }) as Any).folder.folderId;
  const resource = { type: "folder", id: folder };
  const share = () => r.must("owner", "access.share", { resource, subject: { kind: "person", id: "usr_noah" }, level: "edit" });
  await share();
  const add = async (name: string) => (await r.must("member", "files.create", { folderId: folder, name, content: { text: "hi" } }) as Any).file.fileId as string;
  const first = await add("first.md");
  const sub = (await r.must("member", "files.folder.create", { parentId: folder, name: "Inner" }) as Any).folder.folderId;
  const deep = (await r.must("member", "files.create", { folderId: sub, name: "deep.md", content: { text: "hi" } }) as Any).file.fileId as string;
  await r.must("owner", "files.get", { fileId: first });
  await r.must("owner", "files.get", { fileId: deep });
  assert.match(JSON.stringify(await r.must("owner", "files.list", { folder })), /first\.md/, "it shows in the list too");
  const { review } = (await r.must("owner", "access.reviews.start", { scope: ["folder"] })) as Any;
  const asked = JSON.stringify(await r.must("owner", "access.reviews.get", { reviewId: review.id }));
  assert.ok(asked.includes("usr_noah"), "the review asks about the colleague: " + asked);
  assert.ok(!asked.includes('"usr_olivia","level"') && !asked.includes("folder-owner:"), "a review does not ask the owner to remove their own access: " + asked);
  const listed = async () => ((await r.must("owner", "access.shares_of", { resource })) as Any).shares.map((s: Any) => s.grant.subject.id);
  const ids = await listed();
  assert.equal(new Set(ids).size, ids.length, "nobody is listed twice: " + ids.join(","));
  await r.must("owner", "access.unshare", { resource });
  assert.ok(!(await listed()).includes("usr_noah"), "the colleague is out");
  await r.must("owner", "files.get", { fileId: first });
  await r.must("owner", "files.delete", { fileId: first });
});

test("taking somebody out hands their files and folders over, so the new owner can open them", async () => {
  const own = (await r.must("member", "files.tree", {}) as Any).roots.find((x: Any) => x.key === "personal" && x.folderId).folderId;
  const mine = (await r.must("member", "files.folder.create", { parentId: own, name: "Noah notes" }) as Any).folder.folderId;
  await r.must("member", "access.share", { resource: { type: "folder", id: mine }, subject: { kind: "person", id: "usr_mia" }, level: "edit" });
  const file = (await r.must("member", "files.create", { folderId: mine, name: "left.md", content: { text: "hi" } }) as Any).file.fileId;
  const hers = (await r.must("usr_mia", "files.create", { folderId: mine, name: "mia.md", content: { text: "hi" } }) as Any).file.fileId;
  await r.must("owner", "members.remove", { personId: "usr_noah", plan: [] });
  await r.must("owner", "files.folder.get", { folderId: mine });
  await r.must("owner", "files.get", { fileId: file });
  await r.must("owner", "files.get", { fileId: hers });
});
