// Two people, one Automation: a draft carries the version it started on, every write sends that base, and a refused save overwrites nothing and is not retried on the new version. Plus the gating a person without the right sees.
// Changed for AUTOMATIONS-BUILD-RC29 (1c): there is no Save button; every edit is a draft write (automations.draft.save) after a short pause, and the refusal is the server's.
import test from "node:test";
import assert from "node:assert/strict";
import { createRoot } from "test-renderer";
import { find, flush, installDom, mount, press, textOf } from "../../../../../../ui/src/testing/dom.ts";
import { AutomationsDataProvider } from "../canvas/data.tsx";
import { createSampleAutomations, northwind } from "../sidebar/sample.ts";
import { BuilderPage } from "./BuilderPage.tsx";

const OTHER = { triggers: [{ key: "manual" }], nodes: [] };
const open = async (id: string, extra: Record<string, unknown> = {}, tweak: (d: object) => object = (d) => d) => {
  installDom();
  const s = createSampleAutomations(northwind);
  const root = await mount(
    createRoot,
    <AutomationsDataProvider value={tweak(s.data) as never}>
      <BuilderPage automationId={id} {...extra} />
    </AutomationsDataProvider>,
  );
  await flush();
  return { s, root };
};
const updates = (s: ReturnType<typeof createSampleAutomations>) =>
  s.calls.filter((c) => c.cap === "automations.update" || c.cap === "automations.draft.save");
const stored = (s: ReturnType<typeof createSampleAutomations>, id: string) =>
  s.replica.rows("automations").find((r) => r["id"] === id) as unknown as { version: number; definition: unknown };

test("Off with autosave: another person saves while I hold a draft; mine is refused, theirs stays, and it is not retried on their version", async () => {
  const { s, root } = await open("aut_lead", { initialSelected: "draft" });
  const started = stored(s, "aut_lead").version;
  await press(find(root, "delete-step"));
  // a second writer saves on the version I started from, inside my 900 ms
  await s.data.call("automations.update", { automationId: "aut_lead", definition: OTHER, expectedVersion: started });
  await flush();
  await new Promise((r) => setTimeout(r, 1300));
  await flush();
  const mine = updates(s).filter((c) => (c.input as { definition?: unknown }).definition !== OTHER);
  assert.equal(mine.length, 1, "one attempt, no retry on the new version");
  assert.equal(
    (mine[0]!.input as { expectedVersion: number }).expectedVersion,
    started,
    "the base is the version the draft started on",
  );
  assert.deepEqual(stored(s, "aut_lead").definition, OTHER, "their save is still there");
  assert.equal(stored(s, "aut_lead").version, started + 1);
  assert.ok(find(root, "save-conflict"), "the page says someone else changed it");
});

test("On, no Save button: the same two writers; my draft write is refused, nothing is overwritten, and Keep mine as a copy keeps my edit", async () => {
  const { s, root } = await open("aut_digest", { initialSelected: "post" });
  const started = stored(s, "aut_digest").version;
  await press(find(root, "delete-step"));
  await s.data.call("automations.update", { automationId: "aut_digest", definition: OTHER, expectedVersion: started });
  await flush();
  await new Promise((r) => setTimeout(r, 1000));
  await flush();
  const mine = updates(s).filter((c) => (c.input as { definition?: unknown }).definition !== OTHER);
  assert.equal(mine.length, 1);
  assert.equal((mine[0]!.input as { expectedVersion: number }).expectedVersion, started);
  assert.deepEqual(stored(s, "aut_digest").definition, OTHER);
  assert.ok(find(root, "save-conflict"));
  await new Promise((r) => setTimeout(r, 1200));
  assert.equal(updates(s).length, 2, "autosave and retries stay stopped until the person chooses");
  assert.equal(find(root, "sv-bar-Save"), null, "there is no Save button");
  await press(find(root, "conflict-copy"));
  await flush();
  const made = s.calls.filter((c) => c.cap === "automations.create");
  assert.equal(made.length, 1, "my edit is kept as a copy");
  assert.equal(find(root, "save-conflict"), null, "the choice clears the bar");
});

test("See theirs asks once, then discards my draft", async () => {
  const { s, root } = await open("aut_digest", { initialSelected: "post" });
  const started = stored(s, "aut_digest").version;
  await press(find(root, "delete-step"));
  await s.data.call("automations.update", { automationId: "aut_digest", definition: OTHER, expectedVersion: started });
  await flush();
  await new Promise((r) => setTimeout(r, 1000));
  await flush();
  await press(find(root, "conflict-theirs"));
  assert.equal(find(root, "conflict-discard") !== null, true, "one confirm first");
  await press(find(root, "conflict-discard"));
  await flush();
  assert.equal(find(root, "save-conflict"), null);
  assert.equal(find(root, "sv-bar-Make live"), null, "the draft is gone");
});

test("a person without the right: no Turn on or off, no +, no Add a step, no step form, no autosave, one line saying why", async () => {
  const { s, root } = await open("aut_lead", { initialSelected: "draft" }, (d) => ({ ...d, canSpace: false }));
  for (const id of ["sv-primary", "sv-secondary", "sv-add", "inspector", "delete-step"])
    assert.equal(find(root, id), null, `${id} is not shown`);
  assert.ok(find(root, "read-only-note"), "one line says who can edit");
  await new Promise((r) => setTimeout(r, 1200));
  assert.equal(updates(s).length, 0, "no write");
});

test("a trigger can be added by hand: an empty Automation shows one row, Choose what starts this; Or adds another", async () => {
  installDom();
  const s = createSampleAutomations(northwind);
  const row = s.replica.rows("automations").find((r) => r["id"] === "aut_nurture")!;
  const root0 = await mount(
    createRoot,
    <AutomationsDataProvider value={s.data}>
      <BuilderPage automationId="aut_digest" />
    </AutomationsDataProvider>,
  );
  await flush();
  // changed for AUTOMATIONS-BUILD-RC29 (round two, item 1): no Or row under When; another trigger is added from the page menu
  assert.equal(find(root0, "sv-add-trigger"), null, "no Or row");
  assert.equal(find(root0, "sv-choose-trigger"), null, "a trigger exists, so no empty row");
  void row;
  const s2 = createSampleAutomations(northwind);
  const mine = s2.replica.rows("automations").find((r) => r["id"] === "aut_digest")!;
  s2.replica.put("automations", [{ ...mine, status: "off", definition: { triggers: [], nodes: [] } }]);
  const root = await mount(
    createRoot,
    <AutomationsDataProvider value={s2.data}>
      <BuilderPage automationId="aut_digest" />
    </AutomationsDataProvider>,
  );
  await flush();
  assert.ok(find(root, "sv-choose-trigger"), "one row, Choose what starts this");
  const before = textOf(root);
  await press(find(root, "sv-choose-trigger"));
  await flush();
  assert.notEqual(textOf(root), before, "pressing it opens the list of what can start this: never a silent press");
});

test("an edit the Space refuses for access says so in words once, and autosave stops asking", async () => {
  let attempts = 0;
  const { root } = await open("aut_lead", { initialSelected: "draft" }, (d) => ({
    ...d,
    call: async (cap: string, input: unknown) => {
      if (cap === "automations.draft.save") {
        attempts++;
        throw Object.assign(new Error("This needs edit on the automation."), { code: "permission.no_grant" });
      }
      return (d as { call(cap: string, input: unknown): Promise<unknown> }).call(cap, input);
    },
  }));
  await press(find(root, "delete-step"));
  await new Promise((r) => setTimeout(r, 1300));
  await flush();
  assert.equal(attempts, 1);
  assert.match(textOf(find(root, "builder-note")), /You can open this Automation but not change it/);
  assert.equal(find(root, "save-conflict"), null, "a refusal for access is not a version conflict");
  await new Promise((r) => setTimeout(r, 1500));
  assert.equal(attempts, 1, "nothing is asked again at the next pause");
});

test("Off: between the save answering and the saved version arriving, the page does not go back to the old steps", async () => {
  let saves = 0;
  let version = 0;
  const { s, root } = await open("aut_lead", { initialSelected: "draft" }, (d) => ({
    ...d,
    call: async (cap: string, input: unknown) => {
      if (cap !== "automations.draft.save") return (d as { call(c: string, i: unknown): Promise<unknown> }).call(cap, input);
      // the server took it, and this screen has not read it back yet
      saves++;
      return { automation: { version: version + 1, status: "off" } };
    },
  }));
  version = stored(s, "aut_lead").version;
  await press(find(root, "delete-step"));
  await flush();
  const edited = textOf(root);
  await new Promise((r) => setTimeout(r, 1300));
  await flush();
  assert.equal(saves, 1);
  assert.equal(textOf(root), edited, "the removed step did not come back");
});

test('a saved change that was overtaken says so when the page opens, and throwing it away really removes it', async () => {
  installDom();
  const s = createSampleAutomations(northwind);
  const started = stored(s, 'aut_digest').version;
  await s.data.call('automations.draft.save', { automationId: 'aut_digest', definition: OTHER, expectedVersion: started });
  await s.data.call('automations.update', { automationId: 'aut_digest', definition: stored(s, 'aut_digest').definition, expectedVersion: started });
  const root = await mount(
    createRoot,
    <AutomationsDataProvider value={s.data}>
      <BuilderPage automationId='aut_digest' />
    </AutomationsDataProvider>,
  );
  await flush();
  assert.match(textOf(find(root, 'save-conflict')), /changed after your edits, so they can no longer go live/);
  await press(find(root, 'conflict-theirs'));
  await press(find(root, 'conflict-discard'));
  await flush();
  assert.equal(find(root, 'save-conflict'), null);
  assert.equal(s.calls.filter((c) => c.cap === 'automations.draft.discard').length, 1, 'the stuck change is removed on the server too');
});
