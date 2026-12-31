// Where 2.0 cannot do a job yet, the line opens the old screen that does it; a person who may not open it gets no line.
import test from "node:test";
import assert from "node:assert/strict";
import { mount } from "./index.ts";
import { maps } from "./live.ts";
import { fakeCtx, fakeEl, flush, press, words } from "./test-dom.ts";

async function open(page: string, may: boolean) {
  const el = fakeEl();
  const opened: string[] = [];
  const k = fakeCtx({}, { view: "settings", start: ["still", `page=${page}`] });
  (k.ctx as { older?: unknown }).older = may ? (id: string) => () => opened.push(id) : () => null;
  mount(el as unknown as HTMLElement, k.ctx);
  await flush();
  return { el, opened };
}

test("a line opens the old screen for the job", async () => {
  const { el, opened } = await open("general", true);
  assert.ok(words(el).includes("Change the picture"), words(el));
  press(el, "Change the picture");
  assert.deepEqual(opened, ["general"]);
});

test("without the right to open it there is no line, only who looks after it", async () => {
  const { el } = await open("storage", false);
  assert.ok(!el.innerHTML.includes('data-a="older"'));
  assert.ok(words(el).includes("An owner or admin looks after storage and backups."));
});

test("on a real company every line of the home page can be pressed to its page", async () => {
  const el = fakeEl();
  const k = fakeCtx({}, { view: "settings", start: ["still"] });
  mount(el as unknown as HTMLElement, k.ctx);
  await flush();
  for (const part of ["servers", "storage", "ai", "integrations", "permissions", "members", "general", "audit", "profile", "notifications", "security"])
    assert.ok(el.innerHTML.includes(`data-part="${part}"`), `nothing opens ${part}`);
});

async function general(may: boolean) {
  const el = fakeEl();
  const k = fakeCtx({ "settings.license": { state: "none", features: [], spaceKey: "", notice: "Enter your license code to start agents." } }, { view: "settings", start: ["still", "page=general"] });
  (k.ctx as { older?: unknown }).older = may ? () => () => {} : () => null;
  mount(el as unknown as HTMLElement, k.ctx);
  await flush();
  return el;
}

test("only who looks after the workspace is asked for a license code", async () => {
  assert.ok(words(await general(true)).includes("Enter a license code"));
  const member = words(await general(false));
  assert.ok(member.includes("Vyre is not set up"), member);
  assert.ok(!member.includes("Enter a license code"), member);
  assert.ok(member.includes("Only an owner or admin can enter the code."), member);
});

test("the license is read and changed through the license capabilities", () => {
  assert.equal(maps.get?.["settings.license"]?.cap, "license.status");
  assert.equal(maps.act?.["settings.license-activate"]?.cap, "license.activate");
  assert.equal(maps.act?.["settings.license-install"]?.cap, "license.install");
});

async function phone(page: string) {
  const el = fakeEl();
  const k = fakeCtx({ "settings.license": { state: "none", features: [], spaceKey: "" } }, { view: "settings", start: ["still", `page=${page}`] });
  (k.ctx as { older?: unknown }).older = (id: string) => (["profile", "appearance", "notifications", "signin", "ai-tools"].includes(id) ? () => {} : "computer");
  mount(el as unknown as HTMLElement, k.ctx);
  await flush();
  return el;
}

test("on a phone an owner line is a sentence, not a button that leads nowhere", async () => {
  const gone: Record<string, string> = {
    servers: "Change this on a computer.",
    storage: "An owner or admin looks after storage and backups.",
    integrations: "Connect a service on a computer.",
    permissions: "Change this on a computer.",
    general: "Change the workspace picture on a computer.",
  };
  for (const [page, sentence] of Object.entries(gone)) {
    const el = await phone(page);
    assert.ok(words(el).includes(sentence), `${page}: ${words(el)}`);
    for (const id of ["computers", "backups", "export", "models", "ai-see", "services", "keys", "approvals", "teams", "general", "signin-rules"]) assert.ok(!el.innerHTML.includes(`data-id="${id}"`), `${page}: ${id} can still be pressed`);
  }
});

test("on a phone the owner is still asked for a license code", async () => {
  assert.ok(words(await phone("general")).includes("Enter a license code"));
});

async function personal(page: string) {
  const el = fakeEl();
  const k = fakeCtx({ "settings.license": { state: "none", features: [], spaceKey: "" }, "settings.whoami": { principal: { id: "me" } }, "settings.space-owner": { space: { owner: "me" } } }, { view: "settings", start: ["still", ...(page ? [`page=${page}`] : [])] });
  const gone = ["general", "backups", "export", "keys", "services", "models", "ai-see", "teams", "signin-rules", "network", "speed"];
  (k.ctx as { older?: unknown }).older = (id: string) => (gone.includes(id) ? "absent" : () => {});
  mount(el as unknown as HTMLElement, k.ctx);
  await flush();
  return el;
}

test("in a Personal Space a line with nothing behind it is gone, and so is a row with no lines", async () => {
  // The export is a part of the storage page now, and the server gives it to the owner of any Space, a Personal one too.
  assert.ok((await personal("")).innerHTML.includes("data-part=\"storage\""), "the storage row leads to the export");
  assert.ok(words(await personal("storage")).includes("Export everything"));
  const general = words(await personal("general"));
  assert.ok(!general.includes("Change the picture"), general);
  assert.ok(general.includes("Enter a license code"), "the person who owns it may still enter a code");
  const services = words(await personal("integrations"));
  assert.ok(!services.includes("Connect a service") && !services.includes("Manage keys"), services);
  assert.ok(services.includes("Set up email and texts"), services);
  assert.ok(!words(await personal("members")).includes("makes teams"));
});

test("a press that can no longer open a page says where to do it", async () => {
  let phone = false;
  const el = fakeEl();
  const k = fakeCtx({}, { view: "settings", start: ["still", "page=general"] });
  (k.ctx as { older?: unknown }).older = () => (phone ? "computer" : () => {});
  mount(el as unknown as HTMLElement, k.ctx);
  await flush();
  phone = true;
  press(el, "Change the picture");
  assert.ok(words(el).includes("Change the workspace picture on a computer."), words(el));
});

test("the screen that is opened is told which part to come back to", async () => {
  const at: unknown[] = [];
  const el = fakeEl();
  const k = fakeCtx({}, { view: "settings", start: ["still", "page=general"] });
  (k.ctx as { older?: unknown }).older = () => (part?: string) => at.push(part);
  mount(el as unknown as HTMLElement, k.ctx);
  await flush();
  press(el, "Change the picture");
  assert.deepEqual(at, ["general"]);
});

test("the Team line leads to your agents and New agent", async () => {
  const el = fakeEl();
  const k = fakeCtx({}, { view: "settings", start: ["still"] });
  const opened: unknown[] = [];
  k.ctx.onOpen = (t) => void opened.push(t);
  mount(el as unknown as HTMLElement, k.ctx);
  await flush();
  assert.ok(words(el).includes("Your agents"), words(el));
  press(el, "team");
  assert.deepEqual(opened, [{ kind: "team" }]);
});
