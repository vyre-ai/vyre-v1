// @reads /modules/schema/migrations/0001_schema.sql
// The column settings against the real schema handlers: what the data screen reads, and that the server takes what it sends.
import test from "node:test";
import assert from "node:assert/strict";
import { mintRecordId } from "../lib/ids.ts";
import { openSchema } from "../modules/schema/impl.ts";
import { withChoices } from "../ui/src/v2/data/field-cols.ts";
import { maps } from "../ui/src/v2/data/live.ts";

type Def = { order: string[]; cols: Array<{ k: string; set?: { kind: string; req: boolean; mail: boolean | null } }> };
type Checked = { previewToken: string; confirm: string[]; lost: number; why: string };
type Map = { cap: string; input: (i: unknown) => unknown; out: (raw: unknown, i: unknown) => unknown };
const ctx = { trace: { traceId: "0123456789abcdef0123456789abcdef" }, emit: () => {}, actor: "usr_dana", call: async () => ({ held: [] }) };

test("required, emails, move and change kind are read back as they were set", async () => {
  const s = openSchema({ now: () => 1_800_000_000_000, publicBase: "https://acme.vyre.run", readFile: async () => "" });
  const h = s.handlers as unknown as Record<string, (c: unknown, i: unknown) => Promise<unknown>>;
  await h["schema.apply"]!(ctx, { ops: [{ op: "type.create", type: "acme_lead", def: { title: "Lead", plural: "Leads", titleField: "name", fields: [{ key: "name", type: "text", title: "Name" }, { key: "size", type: "text", title: "Size" }, { key: "city", type: "text", title: "City" }] } }] });
  await s.store.create("acme_lead", mintRecordId(), { name: "A", size: "12", city: "Pune" });
  await s.store.create("acme_lead", mintRecordId(), { name: "B", size: "big", city: "Pune" });

  const act = maps.act!;
  const get = maps.get!;
  const run = async (name: string, i: Record<string, unknown>): Promise<unknown> => {
    const m = act[name as never] as unknown as Map;
    return m.out(await h[m.cap]!(ctx, m.input(i)), i);
  };
  const read = async (): Promise<Def> => {
    const m = get["data.table.def" as never] as unknown as Map;
    return m.out(await h["schema.describe"]!(ctx, m.input({ id: "acme_lead" })), { id: "acme_lead" }) as Def;
  };
  const col = (def: Def, k: string) => def.cols.find((c) => c.k === k)!;

  const first = await read();
  assert.deepEqual(col(first, "size").set, { kind: "text", req: false, mail: false, label: "internal" });

  await run("data.column-required", { id: "acme_lead", key: "size", required: true });
  await run("data.column-mail", { id: "acme_lead", key: "size", on: true });
  assert.deepEqual(col(await read(), "size").set, { kind: "text", req: true, mail: true, label: "internal" });
  await run("data.column-mail", { id: "acme_lead", key: "size", on: false });
  await run("data.column-required", { id: "acme_lead", key: "size", required: false });
  assert.deepEqual(col(await read(), "size").set, { kind: "text", req: false, mail: false, label: "internal" });

  const order = [...(await read()).order];
  const a = order.indexOf("size");
  const b = order.indexOf("city");
  [order[a], order[b]] = [order[b]!, order[a]!];
  await run("data.column-move", { id: "acme_lead", order });
  assert.deepEqual((await read()).order, order);

  const got = await run("data.column-kind-check", { id: "acme_lead", key: "size", kind: "number" }) as Checked;
  assert.equal(got.why, "");
  assert.equal(got.lost, 1, "big is not a number");
  await run("data.column-retype", { id: "acme_lead", key: "size", kind: "number", previewToken: got.previewToken, confirm: got.confirm });
  assert.equal(col(await read(), "size").set!.kind, "number");

  // removed, then listed under its own title, then brought back with its values
  const kill = await run("data.column-check", { id: "acme_lead", key: "city" }) as Checked;
  await run("data.column-remove", { id: "acme_lead", key: "city", previewToken: kill.previewToken, confirm: kill.confirm });
  assert.equal(col(await read(), "city"), undefined);
  const list = async (): Promise<unknown> => (get["data.column-trash" as never] as unknown as Map).out(await h["schema.trash.list"]!(ctx, {}), {});
  // size is listed too, for the values its old kind keeps; the page leaves out a column that is still there
  assert.deepEqual((await list() as { k: string }[]).map((x) => x.k), ["city", "size"]);
  await run("data.column-restore", { id: "acme_lead", key: "city" });
  assert.ok(col(await read(), "city"));
  assert.deepEqual((await list() as { k: string }[]).map((x) => x.k), ["size"]);
});

test("stages, a column label and the change list work against the real handlers", async () => {
  const s = openSchema({ now: () => 1_800_000_000_000, publicBase: "https://acme.vyre.run", readFile: async () => "" });
  const h = s.handlers as unknown as Record<string, (c: unknown, i: unknown) => Promise<unknown>>;
  const stages = [{ key: "lead", title: "New lead" }, { key: "won", title: "Won", needToEnter: ["name"] }];
  await h["schema.apply"]!(ctx, { ops: [{ op: "type.create", type: "acme_deal", def: { title: "Deal", plural: "Deals", titleField: "name", fields: [{ key: "name", type: "text", title: "Name" }, { key: "stage", type: "status", title: "Stage", options: { stagesOn: true, stages } }, { key: "note", type: "text", title: "Note" }] } }] });
  await s.store.create("acme_deal", mintRecordId(), { name: "A", stage: "won" });

  type Full = { cols: Array<{ k: string; opts?: Record<string, unknown>; choices?: Array<{ key: string; title: string }>; set?: { label?: string; mail: boolean | null } }> };
  const m = (name: string): Map => (maps.act![name as never] ?? maps.get![name as never]) as unknown as Map;
  const run = async (name: string, i: Record<string, unknown>): Promise<unknown> => m(name).out(await h[m(name).cap]!(ctx, m(name).input(i)), i);
  const col = async (k: string) => (m("data.table.def").out(await h["schema.describe"]!(ctx, { type: "acme_deal" }), { id: "acme_deal" }) as Full).cols.find((c) => c.k === k)!;

  const next = withChoices((await col("stage")).opts!, ["New lead", "Signed"], "Lost");
  assert.ok("options" in next);
  await run("data.column-choices", { id: "acme_deal", key: "stage", options: next.options });
  const after = await col("stage");
  assert.deepEqual(after.choices!.map((c) => [c.key, c.title]), [["lead", "New lead"], ["won", "Signed"], ["lost", "Lost"]]);
  assert.deepEqual((after.opts!["stages"] as Array<{ needToEnter?: string[] }>)[1]!.needToEnter, ["name"]);

  await run("data.column-mail", { id: "acme_deal", key: "note", on: true });
  // the server refuses a private label on a column that can go in emails, so the screen switches that off first
  await assert.rejects(run("data.column-label", { id: "acme_deal", key: "note", label: "confidential" }), /cannot go in emails/);
  await run("data.column-mail", { id: "acme_deal", key: "note", on: false });
  await run("data.column-label", { id: "acme_deal", key: "note", label: "confidential" });
  const note = await col("note");
  assert.equal(note.set!.label, "confidential");
  assert.equal(note.set!.mail, null);
  await run("data.column-label", { id: "acme_deal", key: "note", label: "internal" });
  assert.equal((await col("note")).set!.label, "internal");

  const changes = (await run("data.type-changes", { id: "acme_deal" })) as Array<{ text: string; at: number }>;
  assert.ok(changes.length >= 3);
  console.log(changes.map((c) => c.text));
});

test("a link column and a choice column can be added against the real handlers", async () => {
  const s = openSchema({ now: () => 1_800_000_000_000, publicBase: "https://acme.vyre.run", readFile: async () => "" });
  const h = s.handlers as unknown as Record<string, (c: unknown, i: unknown) => Promise<unknown>>;
  for (const [type, title, plural] of [["acme_job", "Job", "Jobs"], ["acme_firm", "Firm", "Firms"]]) await h["schema.apply"]!(ctx, { ops: [{ op: "type.create", type, def: { title, plural, titleField: "name", fields: [{ key: "name", type: "text", title: "Name" }] } }] });
  const m = maps.act!["data.add-column" as never] as unknown as Map;
  await h[m.cap]!(ctx, m.input({ id: "acme_job", key: "added_firm", name: "Firm", kind: "link", to: "acme_firm", inverse: "added_acme_job_firm", inverseTitle: "Jobs" }));
  await h[m.cap]!(ctx, m.input({ id: "acme_job", key: "added_size", name: "Size", kind: "choice", choices: [{ key: "s", title: "Small" }] }));
  const get = maps.get!["data.table.def" as never] as unknown as Map;
  const cols = async (id: string) => (get.out(await h["schema.describe"]!(ctx, { type: id }), { id }) as { cols: Array<{ k: string; t: string; to?: string; choices?: Array<{ title: string }> }> }).cols;
  assert.equal((await cols("acme_job")).find((c) => c.k === "added_firm")!.to, "acme_firm");
  assert.deepEqual((await cols("acme_job")).find((c) => c.k === "added_size")!.choices!.map((c) => c.title), ["Small"]);
  const back = (await cols("acme_firm")).find((c) => c.k === "added_acme_job_firm")!;
  assert.deepEqual([back.t, back.to], ["Jobs", "acme_job"]);
});
