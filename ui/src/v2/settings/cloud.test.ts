// Cloud storage in Settings: what is connected, and adding a folder from a service.
import test from "node:test";
import assert from "node:assert/strict";
import { mount } from "./index.ts";
import { fakeCtx, fakeEl, flush, press, words } from "./test-dom.ts";

async function storage(data: Record<string, unknown>) {
  const el = fakeEl();
  const k = fakeCtx(data, { view: "settings", start: ["still", "page=storage"] });
  (k.ctx as { older?: unknown }).older = () => () => {};
  mount(el as unknown as HTMLElement, k.ctx);
  await flush();
  return { el, k };
}
const DATA = {
  "settings.cloud-mounts": { mounts: [{ mountId: "mnt_1", kind: "dropbox", provider: "Dropbox", path: "/Clients" }] },
  "settings.cloud-accounts": { connections: [{ connectionId: "con_1", title: "Work", state: "active" }] },
  "settings.cloud-dropbox": { connections: [{ connectionId: "con_1", email: "a@x.test" }] },
  "settings.cloud-browse": { items: [{ ref: "fold_1", name: "Contracts", isFolder: true, path: "/Contracts" }, { ref: "f", name: "a.pdf", isFolder: false }] },
  "settings.cloud-roots": { roots: [{ key: "personal", folderId: "fld_me" }, { key: "shared_knowledge", folderId: "fld_all" }] },
};
const added = (k: { acts: { a: string; input: unknown }[] }) => k.acts.filter((x) => x.a === "settings.cloud-add").map((a) => a.input as Record<string, unknown>);

test("lists what is connected and offers to add", async () => {
  const { el } = await storage(DATA);
  const t = words(el);
  assert.ok(t.includes("Dropbox: /Clients, in Files."), t);
  assert.ok(t.includes("Add cloud storage"), t);
});

test("adding goes service, folder, who sees it, and only folders are offered", async () => {
  const { el, k } = await storage(DATA);
  press(el, "cl-open");
  press(el, "Google Drive");
  await flush();
  assert.ok(!words(el).includes("a.pdf"), words(el));
  press(el, "Contracts");
  await flush();
  press(el, "Everyone here");
  press(el, "cl-add");
  await flush();
  const sent = added(k)[0]!;
  assert.equal(sent.into, "fld_all");
  assert.deepEqual(sent.source, { kind: "google_drive", connectionId: "con_1", ref: "fold_1", path: "/Contracts" });
  assert.equal(sent.name, "Contracts");
  assert.ok(words(el).includes("Added Contracts."), words(el));
});

test("nothing is added until the person presses Add, and it is theirs only unless they say so", async () => {
  const { el, k } = await storage(DATA);
  press(el, "cl-open");
  press(el, "Dropbox");
  await flush();
  press(el, "Contracts");
  await flush();
  assert.equal(added(k).length, 0);
  press(el, "cl-add");
  await flush();
  assert.equal(added(k)[0]!.into, "fld_me");
});

test("a person who may not read the mounts sees no cloud part", async () => {
  const { el } = await storage({});
  assert.ok(!words(el).includes("Add cloud storage"), words(el));
});

test("with no sign-in it says to connect first, and with two it asks which", async () => {
  const none = await storage({ ...DATA, "settings.cloud-dropbox": { connections: [] } });
  press(none.el, "cl-open");
  press(none.el, "Dropbox");
  await flush();
  assert.ok(words(none.el).includes("Dropbox is not connected here yet."), words(none.el));
  assert.ok(words(none.el).includes("Open connections"), words(none.el));
  const two = await storage({ ...DATA, "settings.cloud-accounts": { connections: [{ connectionId: "con_1", title: "Work", state: "active" }, { connectionId: "con_2", title: "Home", state: "active" }] } });
  press(two.el, "cl-open");
  press(two.el, "Google Drive");
  await flush();
  assert.ok(words(two.el).includes("Which account?"), words(two.el));
  press(two.el, "Home");
  await flush();
  assert.ok(words(two.el).includes("Contracts"), words(two.el));
});
