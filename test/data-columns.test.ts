// @reads /modules/schema/migrations/0001_schema.sql
// The column settings against the real schema handlers: what the data screen reads, and that the server takes what it sends.
import test from "node:test";
import assert from "node:assert/strict";
import { mintRecordId } from "../lib/ids.ts";
import { openSchema } from "../modules/schema/impl.ts";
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
  assert.deepEqual(col(first, "size").set, { kind: "text", req: false, mail: false });

  await run("data.column-required", { id: "acme_lead", key: "size", required: true });
  await run("data.column-mail", { id: "acme_lead", key: "size", on: true });
  assert.deepEqual(col(await read(), "size").set, { kind: "text", req: true, mail: true });
  await run("data.column-mail", { id: "acme_lead", key: "size", on: false });
  await run("data.column-required", { id: "acme_lead", key: "size", required: false });
  assert.deepEqual(col(await read(), "size").set, { kind: "text", req: false, mail: false });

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
