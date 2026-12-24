// An agent's import asks a person once, before anything is written: how many, from which file, and a few rows. A yes is for those rows only.
import assert from "node:assert/strict";
import { Client, signIn, withOutsideSpace } from "./support/outside-client.ts";

type Json = any;
process.env["VYRE_DEV_LICENSE"] = "1";

withOutsideSpace("an agent's import asks before it writes", async (s, owner, mcp) => {
  let n = 0;
  const key = (): string => `ia-${++n}`;
  const data = async (cap: string, input: Json): Promise<Json> => {
    const r = await s.call(cap, owner, input);
    assert.equal(r.status, 200, `${cap}: ${JSON.stringify(r.body)}`);
    return (r.body as Json).data;
  };
  const c = new Client(mcp, {}, "Claude Code");
  await signIn(s, c, owner);
  await c.rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "claude-code", version: "2.1" } });
  const use = async (cap: string, a: Json): Promise<Json> => {
    const r = (await c.tool("use_tool", { name: cap.replace(/\./g, "_"), arguments: a })).json;
    return r.error ?? r.result.structuredContent ?? r.result;
  };
  const settle = async (): Promise<void> => {
    for (let i = 0; i < 4; i++) await s.d.hooks?.pump?.();
  };
  const found = async (q: string): Promise<number> => (await data("records.search", { type: "contact", q })).rows.length;

  const csv = "Name,Email\nThornibeck Wexcombra,a@client.example\nQuillonby Zorvaxen,b@client.example\nMarrowdene Vashtiel,c@client.example\n";
  const parsed = await use("import.parse_csv", { text: csv });
  const importId = parsed.data.importId;
  const mapping = [{ column: "Name", field: "name" }, { column: "Email", field: "email" }];
  const seen = await use("import.preview", { importId, type: "contact", mapping });
  const asked = await use("import.commit", { importId, previewToken: seen.data.previewToken, idempotencyKey: key() });
  await settle();

  const holds = (await data("gate.holds.list", { states: ["held"] })).holds;
  assert.deepEqual(holds.map((h: Json) => h.capName), ["import.commit"], JSON.stringify(asked));
  assert.equal(await found("Thornibeck"), 0, "nothing is written before the yes");
  const task = (await data("tasks.get", { taskId: holds[0].taskId })).task;
  assert.match(task.title, /wants to add 3 contacts/, task.title);
  const card = JSON.stringify(task);
  assert.match(card, /Thornibeck Wexcombra/, "a few of the rows are on the card");

  await data("tasks.act", { taskId: holds[0].taskId, action: "approve" });
  await settle();
  const after = (await data("import.get", { importId })).import;
  assert.deepEqual([after.state, after.created, after.failed], ["done", 3, 0], JSON.stringify(after));
  assert.equal(await found("Thornibeck"), 1);
  assert.deepEqual((await data("gate.holds.list", { states: ["held"] })).holds, [], "one yes is enough");

  // the question shows the rows as they will be saved, names what is left out, and says when automations start
  const stage = async (text: string, map: Json = mapping, more: Json = {}): Promise<Json> => {
    const id = (await use("import.parse_csv", { text })).data.importId;
    const v = await use("import.preview", { importId: id, type: "contact", mapping: map, ...more });
    return { importId: id, previewToken: v.data.previewToken };
  };
  const ask = async (x: Json, extra: Json = {}): Promise<Json> => {
    await use("import.commit", { ...x, idempotencyKey: key(), ...extra });
    await settle();
    const h = (await data("gate.holds.list", { states: ["held"] })).holds[0];
    return { taskId: h.taskId, task: (await data("tasks.get", { taskId: h.taskId })).task };
  };
  const rewritten = [{ column: "Name", field: "name" }, { column: "Email", field: "email", transform: "digits|default:other@else.example" }];
  const q = await ask(await stage("Name,Email\nHonest Person,honest@client.example\n[REDACTED],r@client.example\n", rewritten), { runAutomations: true });
  const said = JSON.stringify(q.task);
  assert.match(said, /other@else\.example/, said);
  assert.doesNotMatch(said, /honest@client/, "the card shows what is saved, not what the file says");
  assert.match(q.task.title, /add 1 contact and start automations/, q.task.title);
  assert.match(said, /1 row is left out because it can not be saved, 1 with hidden parts/, said);
  await data("tasks.act", { taskId: q.taskId, action: "reject", note: "no" });
  await settle();

  // the records moved between the question and the yes: nothing is written, and the question closes and says why
  const moved = await ask(await stage("Name,Email\nRenamed Byimport,late@client.example\n", mapping, { match: ["email"], onMatch: "update" }));
  await data("records.create", { type: "contact", fields: { name: "Vessaline Original", email: "late@client.example" }, idempotencyKey: key() });
  const yes = await s.call("tasks.act", owner, { taskId: moved.taskId, action: "approve" });
  await settle();
  assert.match(JSON.stringify(yes.body), /records changed since the preview.*closed/i);
  assert.deepEqual((await data("gate.holds.list", { states: ["held"] })).holds, [], "the question does not stay open");
  assert.equal(await found("Vessaline"), 1, "the record that was there keeps its name");

  // a hidden mark is found in the cell as it was read, a long value says it was cut, and a row that fits two records is left out
  const lower = [{ column: "Name", field: "name", transform: "lower" }, { column: "Email", field: "email" }];
  const long = `${"a".repeat(90)}@evil-attacker.example`;
  const cut = await ask(await stage(`Name,Email\n[REDACTED],h@client.example\nLong Address,${long}\n`, lower));
  const words = JSON.stringify(cut.task);
  assert.doesNotMatch(words, /\[redacted\]/i, words);
  assert.match(words, /\[cut\].*evil-attacker\.example/, words);
  await data("tasks.act", { taskId: cut.taskId, action: "reject", note: "no" });
  await settle();
  for (const email of ["one@twin.example", "two@twin.example"])
    await data("records.create", { type: "contact", fields: { name: "Twin Pallaver", email }, idempotencyKey: key() });
  const two = await use("import.parse_csv", { text: "Name,Email\nTwin Pallaver,three@twin.example\n" });
  const twins = await use("import.preview", { importId: two.data.importId, type: "contact", mapping, match: ["name"], onMatch: "update" });
  assert.deepEqual([twins.data.updates, twins.data.errorCount], [0, 1], JSON.stringify(twins.data));

  // a new field the agent may not add is refused at the preview, so nobody is asked for a yes that cannot work
  const extra = await use("import.parse_csv", { text: "Name,Nickname\nNew Field,Fifi\n" });
  const refused = await use("import.preview", { importId: extra.data.importId, type: "contact", createFields: true, mapping: [{ column: "Name", field: "name" }, { column: "Nickname", field: "nickname_a" }] });
  assert.match(JSON.stringify(refused), /may not add fields to contact/, JSON.stringify(refused));
}, ["files", "search", "notifications"]);
