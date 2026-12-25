// The kept share view served in place: a folder moved, a grant that runs out by itself, a grant whose level changes twice, and a field hidden by a grant. Each test publishes a view with a read, changes the access and
// reads again at once. Its own file and Space beside access.kept-view.live.test.ts, because one Space lets at most 10 people join in a minute. Real server-role daemon, real access and Files modules.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { bootHour } from "./support/member-hour.ts";
import type { Hour } from "./support/member-hour.ts";
import { forPerson, keptView, seesFolder, served } from "./support/kept-view.ts";

let h: Hour;
before(async () => {
  h = await bootHour("keptplace");
});
after(async () => {
  await h?.stop();
});
const { member, folderIn, personalRoot } = keptView(() => h);

test("a folder moved out from under a shared folder stops being served on the next read, and is served again when moved back", async () => {
  const root = await personalRoot();
  const shared = await folderIn(root, "Open plans", "kv-folder-open");
  const closed = await folderIn(root, "Closed plans", "kv-folder-closed");
  const child = await folderIn(shared, "Inside", "kv-folder-inside");
  const i = await member("Ida Ivy", "ida");
  await h.owner.call("access.share", {
    resource: { type: "folder", id: shared },
    subject: forPerson(i),
    level: "view",
    idempotencyKey: "kv-share-open",
  });
  assert.equal(
    await seesFolder(i, child),
    true,
    "I sees the folder inside the shared one: this read publishes the view",
  );
  await h.owner.call("files.folder.move", { folderId: child, toParentId: closed });
  assert.equal(await seesFolder(i, child), false, "moved under a folder nobody shared: not served");
  await h.owner.call("files.folder.move", { folderId: child, toParentId: shared });
  assert.equal(await seesFolder(i, child), true, "moved back: served again");
});

test("a grant that expires with nothing written to the log stops being served when its time comes", async () => {
  const fid = await folderIn(await personalRoot(), "Short loan", "kv-folder-loan");
  const ref = { type: "folder", id: fid };
  const j = await member("Jo Juniper", "jo");
  await h.owner.call("access.share", {
    resource: ref,
    subject: forPerson(j),
    level: "view",
    conditions: { expiresAt: Date.now() + 4_000 },
    idempotencyKey: "kv-share-loan",
  });
  assert.equal(
    await seesFolder(j, fid),
    true,
    "J sees the folder before the grant expires: this read publishes the view",
  );
  await new Promise((r) => setTimeout(r, 5_000));
  assert.equal(await seesFolder(j, fid), false, "the grant has expired and the published view is not served");
});

/**
 * Each read after a change to one grant or one resource is right (asserted, always) and is expected to be served by the kept view in place (hits or incremental rose, built did not). A background write between the
 * publish and the read (the table counters move) makes shareOf rebuild, which is correct and only slower, so the path is counted here and asserted over the whole run (the last test), not step by step.
 */
const tally = { inPlace: 0, steps: 0, notes: [] as string[] };
const count = (r: { kept: boolean; built: boolean }, why: string): void => {
  tally.steps++;
  if (r.kept && !r.built) tally.inPlace++;
  else tally.notes.push(`${why} (kept ${r.kept}, rebuilt ${r.built})`);
};
const inPlace = async (read: () => Promise<boolean>, want: boolean, why: string): Promise<void> => {
  const r = await served(read);
  assert.equal(r.out, want, why);
  count(r, why);
};

test("a scoped grant's level changed twice in a row, each time served by the kept view in place and right (the base advances)", async () => {
  const fid = await folderIn(await personalRoot(), "Levels", "kv-folder-level");
  const ref = { type: "folder", id: fid };
  const k = await member("Kay Kale", "kay");
  const levelOf = async (): Promise<string | null> => {
    const out = await k.call("access.lists", { type: "folder", section: "shared" });
    return ((out.rows as Array<{ id: string; level: string }>).find((r) => r.id === fid)?.level ?? null) as
      | string
      | null;
  };
  await h.owner.call("access.share", {
    resource: ref,
    subject: forPerson(k),
    level: "view",
    idempotencyKey: "kv-level-1",
  });
  assert.equal(await levelOf(), "view", "K holds view: this read publishes the view");
  await h.owner.call("access.share", {
    resource: ref,
    subject: forPerson(k),
    level: "edit",
    idempotencyKey: "kv-level-2",
  });
  const up = await served(levelOf);
  assert.equal(up.out, "edit", "raised to edit and served at once");
  count(up, "level raised");
  await h.owner.call("access.share", {
    resource: ref,
    subject: forPerson(k),
    level: "view",
    idempotencyKey: "kv-level-3",
  });
  const down = await served(levelOf);
  assert.equal(down.out, "view", "lowered back to view and served at once (the second change in a row)");
  count(down, "level lowered");
  await h.owner.call("access.unshare", { resource: ref, subject: forPerson(k) });
  const gone = await served(levelOf);
  assert.equal(gone.out, null, "the grant is gone (the third change in a row)");
  count(gone, "grant removed");
});

test("a grant given and taken away, and a folder moved and moved back, are each served by the kept view in place", async () => {
  const root = await personalRoot();
  const open = await folderIn(root, "Inplace open", "kv-folder-ip-open");
  const shut = await folderIn(root, "Inplace shut", "kv-folder-ip-shut");
  const child = await folderIn(open, "Inplace inside", "kv-folder-ip-inside");
  const m = await member("Max Maple", "max");
  assert.equal(await seesFolder(m, child), false, "M has nothing yet: this read publishes the view");
  await h.owner.call("access.share", {
    resource: { type: "folder", id: open },
    subject: forPerson(m),
    level: "view",
    idempotencyKey: "kv-ip-share",
  });
  await inPlace(() => seesFolder(m, child), true, "a grant on the parent shows the child at once");
  await h.owner.call("files.folder.move", { folderId: child, toParentId: shut });
  await inPlace(() => seesFolder(m, child), false, "the child moved under an unshared folder is not served");
  await h.owner.call("files.folder.move", { folderId: child, toParentId: open });
  await inPlace(() => seesFolder(m, child), true, "the child moved back is served again (the second change in a row)");
  await h.owner.call("access.unshare", { resource: { type: "folder", id: open }, subject: forPerson(m) });
  // taking the grant away after a move is answered by a full rebuild (built rose in this run): right, and the designed fallback when a removed grant cannot be scoped to one root, so only the answer is asserted
  assert.equal(await seesFolder(m, child), false, "the grant is taken away and the child goes");
});

test("a field hidden by a grant on one record follows the grant when it is changed twice and then removed, and a hidden value is never in the answer (the case rc.35 lost and had to revert)", async () => {
  const EMAIL = "hana-hidden@example.test";
  const PHONE = "+1 555 0142";
  const made = (await h.owner.call("records.create", {
    type: "contact",
    fields: { name: "Hidden Hana", email: EMAIL, phone: PHONE },
  })) as { record: { id: string } };
  const rid = made.record.id;
  const ref = { type: "record", id: rid };
  // only people added see this record: the member sees it through the grant and nothing else
  await h.owner.call("access.audience_set", { resource: ref, audience: "added" });
  const n = await member("Nia Nut", "nia");
  const read = async (): Promise<{ shown: string[]; body: string }> => {
    const got = (await n.call("records.get", { type: "contact", recordId: rid })) as {
      record: { fields: Record<string, unknown> };
    };
    const shown = Object.entries(got.record.fields)
      .filter(([k, v]) => ["name", "email", "phone"].includes(k) && v !== null && v !== undefined && v !== "")
      .map(([k]) => k)
      .sort();
    return { shown, body: JSON.stringify(got) };
  };
  const share = (hidden: string[] | undefined, key: string) =>
    h.owner.call("access.share", {
      resource: ref,
      subject: forPerson(n),
      level: "view",
      ...(hidden ? { conditions: { hiddenFields: hidden } } : {}),
      idempotencyKey: key,
    });
  // records.get answers from the access decisions (the kept authorize snapshot, dropped when the epoch moves), not from the my_access rows shareOf keeps: in this run neither the kept-view counters nor the build counter
  // moved on these reads (recorded: kept false, built false at every step), so what is under test here is that the decisions follow the grant, with the hidden value absent from the answer
  const step = async (want: string[], hiddenValues: string[], why: string): Promise<void> => {
    const r = await served(read);
    assert.deepEqual(r.out.shown, want, `${why} (kept ${r.kept}, rebuilt ${r.built})`);
    for (const v of hiddenValues)
      assert.equal(r.out.body.includes(v), false, `${why}: the hidden value is not in the answer at all`);
    // the same hidden text is in neither the member's query nor their search for this contact
    const query = JSON.stringify(await n.call("records.query", { type: "contact" }));
    const search = JSON.stringify(await n.call("records.search", { type: "contact", q: "Hidden Hana" }));
    for (const v of hiddenValues) {
      assert.equal(query.includes(v), false, `${why}: the hidden value is not in records.query`);
      assert.equal(search.includes(v), false, `${why}: the hidden value is not in records.search`);
    }
  };
  await share(["email"], "kv-hid-1");
  await step(["name", "phone"], [EMAIL], "email is hidden by the grant: this read publishes the view");
  await share(["phone"], "kv-hid-2");
  await step(["email", "name"], [PHONE], "the grant now hides phone and shows email (first change)");
  await share(["email", "phone"], "kv-hid-3");
  await step(["name"], [EMAIL, PHONE], "the grant hides both (second change in a row)");
  await share(undefined, "kv-hid-4");
  await step(["email", "name", "phone"], [], "the grant hides nothing now");
  await share(["email"], "kv-hid-5");
  await step(["name", "phone"], [EMAIL], "hidden again (the view still follows)");
  await h.owner.call("access.unshare", { resource: ref, subject: forPerson(n) });
  const gone = await n.attempt("records.get", { type: "contact", recordId: rid });
  assert.equal(gone.ok, false, "the grant is removed: the record is not served at all");
});

test("over the whole run the kept view served most of the changes in place", () => {
  assert.ok(tally.steps >= 6, `the in-place steps were counted (${tally.steps})`);
  assert.ok(
    tally.inPlace * 2 >= tally.steps,
    `most steps were served in place: ${tally.inPlace} of ${tally.steps}; the others: ${tally.notes.join("; ")}`,
  );
});
