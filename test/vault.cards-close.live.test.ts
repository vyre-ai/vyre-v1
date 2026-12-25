// A key asked for in a chat puts a card in front of everyone who may add it. Whoever adds it, every card closes: nobody is left asked for a key that is there.
import assert from "node:assert/strict";
import { test, before, after } from "node:test";
import { company, key, tool } from "./closed-words-kit.ts";
import type { Company } from "./closed-words-kit.ts";
process.env["VYRE_DEV_LICENSE"] = "1";
let c: Company;
before(async () => void (c = await company()), { timeout: 300_000 });
after(() => c?.stop());

interface Asked { id: string; task_ids_json: string }
const asked = (name: string): Asked => c.d.db.all("SELECT * FROM vault_requests_requests WHERE name = ?", name)[0] as Asked;
const states = (r: Asked): string[] => (JSON.parse(r.task_ids_json) as string[]).map((id) => (c.d.db.all("SELECT state FROM tasks_core WHERE id = ?", id)[0] as { state: string }).state);

async function ask(name: string): Promise<Asked> {
  await c.turn(await c.room("usr_adam"), tool("vault_request", { name, fields: ["api_key"], reason: "To read meetings", ...key() }));
  const r = asked(name);
  assert.deepEqual(states(r), ["todo", "todo"], "both who may add it are asked");
  return r;
}
async function settled(r: Asked, state: string): Promise<void> {
  for (let i = 0; i < 100 && states(r).some((s) => s !== state); i++) await c.pump();
  assert.deepEqual(states(r), [state, state]);
}

for (const [who, name] of [["usr_olivia", "Quill"], ["usr_adam", "Fathom"]] as const)
  test(`${who} adds the key: both cards close`, { timeout: 200_000 }, async () => {
    const r = await ask(name);
    const { folder } = await c.as("usr_olivia", "vault.folders.create", { name: `Keys ${name}`, scope: "shared", ...key() });
    await c.as(who, "vault.requests.fulfil", { requestId: r.id, folderId: folder.id, fields: [{ key: "api_key", value: "x77" }], ...key() });
    await settled(r, "done");
    for (const person of ["usr_olivia", "usr_adam"]) assert.doesNotMatch(await c.sees(person, "tasks.needs_you", {}), new RegExp(`${name} key needed`));
  });

test("a key one of them says no to: both cards close", { timeout: 200_000 }, async () => {
  const r = await ask("Otter");
  await c.as("usr_adam", "vault.requests.decline", { requestId: r.id });
  await settled(r, "canceled");
});
