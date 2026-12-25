// An admin removes somebody who owns more records than one page of a list holds, and one record whose owner may appear only once and is taken. Every record is handed on, only the taken one keeps its name.
import test from "node:test";
import assert from "node:assert/strict";
import { seededDir } from "./memory-live-kit.ts";
import { hold } from "./support/message-kill-server.ts";
import { as, join } from "./support/people.ts";

const MANY = 520;

test("a removal hands on every record, also past the first 500, and a taken owner does not stop it", { timeout: 300_000 }, async (t) => {
  const up = await hold(seededDir());
  t.after(() => up.child.kill("SIGKILL"));
  const owner = as(up.d, up.d.token);
  const ada = await join(up.d, owner, "Admin", "ada", "ada");
  const noah = await join(up.d, owner, "Member", "noah", "noah");
  const [a, n] = [as(up.d, ada.token), as(up.d, noah.token)];
  const field = (key: string, more: object = {}): object => ({ key, type: "text", title: key, ...more });
  for (const [type, only] of [["zz_plain", {}], ["zz_once", { unique: true }]] as const) {
    const def = { title: type, plural: type, icon: "table", titleField: "name", fields: [field("name"), field("owner", only)] };
    const made = await owner("schema.apply", { ops: [{ op: "type.create", type, def }] });
    assert.equal(made.status, 200, JSON.stringify(made.data));
  }
  const make = async (who: typeof a, type: string, name: string, of: string): Promise<string> => {
    const made = await who("records.create", { type, fields: { name, owner: of } });
    assert.equal(made.status, 200, JSON.stringify(made.data));
    return made.data.record.id;
  };
  await make(a, "zz_once", "Taken", ada.id);
  const taken = await make(n, "zz_once", "Second", noah.id);
  const ids: string[] = [];
  for (let i = 0; i < MANY; i += 20) ids.push(...(await Promise.all(Array.from({ length: 20 }, (_, j) => make(n, "zz_plain", "Row " + (i + j), noah.id)))));

  const out = await a("members.remove", { personId: noah.id, plan: [] });
  assert.equal(out.status, 200, JSON.stringify(out.data));
  const ownerOf = async (type: string, recordId: string): Promise<unknown> => (await owner("records.get", { type, recordId })).data.record?.fields?.owner;
  const left: string[] = [];
  for (const id of ids) if ((await ownerOf("zz_plain", id)) !== ada.id) left.push(id);
  assert.equal(left.length, 0, "records that still name the person who left");
  assert.equal(await ownerOf("zz_once", taken), noah.id, "the taken one stays as it is");
});
