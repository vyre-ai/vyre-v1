// Who made an agent is asked for every row of a list, so the answer is kept for the moment. It may never let a helper do more than its maker.
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { makerReader } from "../src/daemon/makers.ts";

const nextTurn = (): Promise<void> => new Promise((done) => setImmediate(done));

function fixture(table = true) {
  const raw = new DatabaseSync(":memory:");
  const make = (): void => raw.exec("CREATE TABLE agents_agent (id TEXT PRIMARY KEY, madeBy TEXT)");
  if (table) make();
  let asked = 0;
  const db = {
    run: (sql: string, ...a: string[]) => raw.prepare(sql).run(...a),
    all: (sql: string, ...a: string[]) => (asked++, raw.prepare(sql).all(...a)),
  };
  return {
    make,
    add: (id: string, madeBy: string | null) => void raw.prepare("INSERT INTO agents_agent VALUES (?, ?)").run(id, madeBy),
    change: (madeBy: string | null) => void raw.prepare("UPDATE agents_agent SET madeBy = ?").run(madeBy),
    maker: makerReader(() => db as never),
    asked: () => asked,
  };
}

test("the maker of an agent is looked up once for a list of many rows", () => {
  const f = fixture();
  f.add("agt_helper", "agt_maker");
  assert.equal(f.maker("agt_helper"), "agt_maker");
  const once = f.asked();
  for (let i = 0; i < 200; i++) assert.equal(f.maker("agt_helper"), "agt_maker");
  assert.equal(f.asked(), once);
});
test("an agent that is not there yet is asked about again: its maker counts from the first moment", () => {
  const f = fixture(false);
  assert.equal(f.maker("agt_helper"), undefined);
  f.make();
  assert.equal(f.maker("agt_helper"), undefined);
  f.add("agt_helper", "agt_maker");
  assert.equal(f.maker("agt_helper"), "agt_maker");
});
test("a change of maker counts from the next turn of the server", async () => {
  const f = fixture();
  f.add("agt_helper", "agt_maker");
  assert.equal(f.maker("agt_helper"), "agt_maker");
  f.change(null);
  await nextTurn();
  assert.equal(f.maker("agt_helper"), undefined, "a person took it over");
  f.change("agt_maker");
  await nextTurn();
  assert.equal(f.maker("agt_helper"), "agt_maker");
});
