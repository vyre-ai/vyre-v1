// The Websites window: what a person sees and presses, over a stand-in that answers as the sites module does.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fakeCtx, fakeEl, press, type, words } from "../settings/test-dom.ts";
import { DataError } from "../provider/types.ts";
import { mount } from "./index.ts";
import { pickedFolder, upload } from "./from-computer.ts";

const tick = async (): Promise<void> => { for (let i = 0; i < 40; i++) await Promise.resolve(); };
const site = (n: number, more: Record<string, unknown> = {}) => ({ siteId: `sit_${n}`, name: `Site ${n}`, kind: "site", owner: "u", state: "ready", live: true, access: "space", url: `https://s${n}.example`, source: { repo: "a/b" }, ...more });
const version = (n: number, more: Record<string, unknown> = {}) => ({ deploymentId: `dpl_${n}`, siteId: "sit_1", env: "production", state: "ready", at: 0, message: `Version ${n}`, ...more });

type Over = { backups?: unknown[]; sites?: unknown[]; versions?: unknown[]; env?: unknown[]; listFails?: boolean; domainsFail?: boolean; answer?: Record<string, unknown>; id?: string };

function open(over: Over = {}) {
  const sites = (over.sites ?? [site(1)]) as { siteId: string }[];
  const acts: [string, Record<string, unknown>][] = [];
  const opens: unknown[] = [];
  const waits: (() => void)[] = [];
  const gets: [string, unknown][] = [];
  let fails = over.listFails === true;
  const { ctx } = fakeCtx({}, {
    ...(over.id ? { id: over.id } : {}),
    data: {
      get: async (q: string, i?: unknown) => {
        gets.push([q, i]);
        if (q === "sites.list") {
          if (fails) { fails = false; throw new DataError("Lost.", "internal"); }
          return { sites };
        }
        if (q === "sites.get") return { site: sites.find((s) => s.siteId === (i as { siteId: string }).siteId) };
        if (q === "sites.versions") return { deployments: over.versions ?? [version(2, { current: true }), version(1)] };
        if (q === "sites.domains") {
          if (over.domainsFail) throw new DataError("Only an admin can see domains.", "permission.denied");
          return { domains: [] };
        }
        if (q === "sites.backups") return { hasDatabase: true, database: { bytes: 5_000_000 }, backups: over.backups ?? [] };
        if (q === "sites.env") return { entries: over.env ?? [], wanted: [] };
        if (q === "sites.keys") return [{ handle: "#Database", name: "Database address" }, { handle: "#GitHub", name: "GitHub token", github: true }];
        if (q === "sites.logs") return { lines: ["<b>boom</b>"] };
        return null;
      },
      watch: () => () => {},
      act: async (a: string, i?: unknown) => {
        acts.push([a, i as Record<string, unknown>]);
        const v = over.answer?.[a];
        if (v instanceof Error) throw v;
        if (v !== undefined) return v;
        if (a === "sites.create") { const made = site(9, { name: (i as { name: string }).name }); sites.push(made); return { site: made }; }
        if (a === "sites.domain_add") return { domain: (i as { domain: string }).domain, records: [{ type: "CNAME", name: "shop", value: "sites.harbor.example" }], state: "waiting_dns" };
        return { ok: true };
      },
    } as never,
    onOpen: (o) => void opens.push(o),
    now: () => Date.UTC(2026, 11, 17),
    later: (_ms: number, fn: () => void) => { waits.push(fn); return () => {}; },
  });
  const el = fakeEl();
  const s = mount(el as unknown as HTMLElement, ctx);
  return { el, s, acts, opens, waits, gets, text: () => words(el) };
}

const opened = async (over: Over = {}) => {
  const h = open({ id: "sit_1", ...over });
  await tick();
  return h;
};

test("the list shows every website with its address and state, and not pages an agent made to show something", async () => {
  const h = open({ sites: [site(1), site(2, { live: false, state: "stopped" }), site(3, { kind: "artifact", name: "A chart" })] });
  assert.match(h.el.innerHTML, /v2-shape/);
  await tick();
  assert.match(h.text(), /Site 1 s1\.example Online/);
  assert.match(h.text(), /Site 2 s2\.example Offline/);
  assert.doesNotMatch(h.text(), /A chart/);
});

test("empty and failed", async () => {
  const none = open({ sites: [] });
  await tick();
  assert.match(none.text(), /No websites yet/);
  const bad = open({ listFails: true });
  await tick();
  assert.match(bad.text(), /Your websites could not be read/);
  press(bad.el, "Try again");
  await tick();
  assert.match(bad.text(), /Site 1/);
});

test("a new website is made and published, and needs a name and a GitHub project", async () => {
  const h = open({ sites: [] });
  await tick();
  press(h.el, "New website");
  press(h.el, "Make and publish");
  assert.match(h.text(), /Give the website a name/);
  type(h.el, "name", "Shop");
  press(h.el, "Make and publish");
  assert.match(h.text(), /like company\/website/);
  type(h.el, "repo", "https://github.com/harbor/shop");
  press(h.el, "Make and publish");
  await tick();
  assert.deepEqual(h.acts.map(([a]) => a), ["sites.create", "sites.deploy"]);
  assert.deepEqual(h.acts[0]![1]["source"], { repo: "harbor/shop" });
  assert.ok(h.acts[0]![1]["idempotencyKey"]);
  assert.match(h.text(), /The website is made\. Publishing has started/);
});

test("a new website offers only keys that can open a GitHub project", async () => {
  const h = await opened();
  press(h.el, "Websites");
  await tick();
  press(h.el, "New website");
  assert.match(h.el.innerHTML, /GitHub token/);
  assert.doesNotMatch(h.el.innerHTML, /Database address/);
});

test("a held website waits on its screen, and trying again carries the same key", async () => {
  const h = open({ sites: [], answer: { "sites.create": { status: "held", taskId: "tsk_7" } } });
  await tick();
  press(h.el, "New website");
  type(h.el, "name", "Shop");
  type(h.el, "repo", "harbor/shop");
  press(h.el, "Make and publish");
  await tick();
  assert.match(h.text(), /Making the website is waiting for a yes/);
  press(h.el, "Open the task");
  assert.deepEqual(h.opens, [{ kind: "task", id: "tsk_7" }]);
  press(h.el, "Make and publish");
  await tick();
  assert.equal(h.acts[0]![1]["idempotencyKey"], h.acts[1]![1]["idempotencyKey"]);
  assert.equal(h.acts.length, 2);
});

test("publish, cancel, and going back are sent for this website; going back takes two presses", async () => {
  const h = await opened();
  press(h.el, "Publish the latest version");
  await tick();
  press(h.el, "Go back to this");
  assert.equal(h.acts.length, 1);
  press(h.el, "Yes, go back");
  await tick();
  assert.deepEqual(h.acts[0], ["sites.deploy", { siteId: "sit_1" }]);
  assert.equal(h.acts[1]![0], "sites.rollback");
  assert.equal(h.acts[1]![1]["toDeploymentId"], "dpl_1");
  const busy = await opened({ versions: [version(3, { state: "building" })] });
  assert.doesNotMatch(busy.text(), /Publish the latest version/);
  press(busy.el, "Cancel");
  await tick();
  assert.deepEqual(busy.acts[0], ["sites.cancel", { siteId: "sit_1", deploymentId: "dpl_3" }]);
});

test("while a version is publishing the website is read again", async () => {
  const h = await opened({ versions: [version(3, { state: "building" })] });
  assert.equal(h.waits.length, 1);
  const before = h.gets.filter(([q]) => q === "sites.versions").length;
  h.waits[0]!();
  await tick();
  assert.equal(h.gets.filter(([q]) => q === "sites.versions").length, before + 1);
});

test("taking a website offline takes two presses, and one that is held says so", async () => {
  const h = await opened({ answer: { "sites.stop": { status: "held", taskId: "tsk_1" } } });
  press(h.el, "Take offline");
  assert.equal(h.acts.length, 0);
  press(h.el, "Yes, take it offline");
  await tick();
  assert.match(h.text(), /Taking the website offline is waiting for a yes/);
  assert.match(h.text(), /Online/);
});

test("a public website is put online through the press that asks a person", async () => {
  const h = await opened({ sites: [site(1, { live: false, access: "public" })] });
  press(h.el, "Put online");
  await tick();
  assert.equal(h.acts[0]![0], "sites.promote");
});

test("a domain is added and says what to set where it was bought", async () => {
  const h = await opened();
  type(h.el, "domain", "https://Shop.Harbor.example/");
  press(h.el, "Add domain");
  await tick();
  assert.equal(h.acts[0]![1]["domain"], "shop.harbor.example");
  assert.match(h.text(), /add this to its settings.*CNAME shop sites\.harbor\.example/);
});

test("a setting is saved beside the ones already there, and a secret goes by its Vault name", async () => {
  const h = await opened({ env: [{ name: "EMAIL", vaultName: "", injected: true, kind: "plain", value: "a@b.c", scope: "production" }] });
  type(h.el, "envName", "DB");
  for (const f of h.el._l["change"] ?? []) f({ target: { dataset: { in: "envKey" }, value: "#Database" } });
  press(h.el, "Save setting");
  await tick();
  assert.deepEqual(h.acts[0], ["sites.env_set", { siteId: "sit_1", entries: [{ name: "EMAIL", scope: "production", value: "a@b.c", confirmPlain: true }, { name: "DB", vaultHandle: "#Database" }] }]);
});

test("a short password is not sent; a saved one leaves the box", async () => {
  const h = await opened();
  type(h.el, "password", "short");
  press(h.el, "Save password");
  assert.match(h.text(), /8 characters or more/);
  type(h.el, "password", "long enough now");
  press(h.el, "Save password");
  await tick();
  assert.deepEqual(h.acts, [["sites.password_set", { siteId: "sit_1", password: "long enough now" }]]);
  assert.doesNotMatch(h.el.innerHTML, /long enough now/);
});

test("the log is shown as text, never as markup", async () => {
  const h = await opened();
  press(h.el, "Show what the website says");
  await tick();
  assert.match(h.el.innerHTML, /&lt;b&gt;boom/);
});

test("a part that cannot be read, or a press that is refused, says why and the rest still works", async () => {
  const h = await opened({ domainsFail: true, answer: { "sites.deploy": new DataError("You cannot publish this website.", "permission.denied") } });
  assert.match(h.text(), /Only an admin can see domains/);
  press(h.el, "Publish the latest version");
  await tick();
  assert.match(h.text(), /You cannot publish this website/);
  assert.match(h.text(), /Version 2/);
});

test("a website from a folder on this computer: its files go into Files without what a build makes, then it is published from there", async () => {
  const at = (path: string): File => Object.assign(new File(["x"], path.split("/").pop()!), { webkitRelativePath: path });
  const picked = pickedFolder([at("shop/index.html"), at("shop/img/a.png"), at("shop/node_modules/x/y.js"), at("shop/.DS_Store")]);
  assert.equal(picked.name, "shop");
  assert.equal(picked.files.length, 2);
  const calls: [string, Record<string, string>][] = [];
  const data = {
    get: async () => ({ roots: [{ key: "deployments", folderId: "dep" }] }),
    act: async (a: string, i: Record<string, string>) => {
      calls.push([a, i]);
      if (a === "files.place.newFolder") return { folder: { folderId: `${i["parentId"]}/${i["name"]}`, name: i["name"] } };
      return { file: { fileId: "f", name: i["name"] } };
    },
  } as never;
  const source = await upload(data, undefined, picked, Date.UTC(2027, 0, 2, 9, 30), () => {});
  const top = "dep/shop 2027-01-02 09.30";
  assert.deepEqual(source, { folderId: top });
  assert.deepEqual(
    calls.map(([a, i]) => `${a} ${i["folderId"] ?? i["parentId"]} ${i["name"]}`),
    [`files.place.newFolder dep shop 2027-01-02 09.30`, `files.place.create ${top} index.html`, `files.place.newFolder ${top} img`, `files.place.create ${top}/img a.png`],
  );
});

const withDb = () => site(1, { name: "Shop", addons: [{ kind: "postgres", state: "ready" }] });
const backup = (n: number, more: Record<string, unknown> = {}) => ({ backupId: `bkp_${n}`, siteId: "sit_1", state: "ready", by: "person", at: 0, bytes: 2_000_000, ...more });

test("a website with no database offers one, and a press adds it", async () => {
  const h = await opened();
  assert.match(h.text(), /no database of its own/);
  press(h.el, "Add a database");
  await tick();
  const [name, input] = h.acts.at(-1)!;
  assert.equal(name, "sites.addon_add");
  assert.equal(input["kind"], "postgres");
  assert.match(h.text(), /Publish again/);
});

test("backups are listed, made, kept, and deleted only on the second press", async () => {
  const h = await opened({ sites: [withDb()], backups: [backup(1), backup(2, { state: "failed", note: "The disk is full." })] });
  assert.match(h.text(), /The database is 5 MB/);
  assert.match(h.text(), /2 MB/);
  assert.match(h.text(), /The disk is full/);
  press(h.el, "Back up now");
  await tick();
  assert.deepEqual(h.acts.at(-1), ["sites.backup_create", { siteId: "sit_1" }]);
  press(h.el, "Keep");
  await tick();
  assert.deepEqual(h.acts.at(-1), ["sites.backup_pin", { siteId: "sit_1", backupId: "bkp_1", pinned: true }]);
  const before = h.acts.length;
  press(h.el, "Delete");
  await tick();
  assert.equal(h.acts.length, before);
  press(h.el, "Yes, delete it");
  await tick();
  assert.equal(h.acts.at(-1)![0], "sites.backup_delete");
});

test("putting a backup back needs the website's name typed", async () => {
  const h = await opened({ sites: [withDb()], backups: [backup(1)], answer: { "sites.backup_restore": { ok: false, detail: "It was not put back. Nothing changed." } } });
  press(h.el, "Put back");
  press(h.el, "Put it back");
  await tick();
  assert.equal(h.acts.length, 0);
  assert.match(h.text(), /Type Shop to confirm/);
  type(h.el, "dbName", "shop");
  press(h.el, "Put it back");
  await tick();
  assert.deepEqual(h.acts.at(-1), ["sites.backup_restore", { siteId: "sit_1", backupId: "bkp_1" }]);
  assert.match(h.text(), /It was not put back/);
});
