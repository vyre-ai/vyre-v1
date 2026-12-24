// The model a person chose for one agent (design part 26): theirs alone, and it needs no right to edit the agent. It answers their turns with that agent in any chat that has no model of its own.
import type { Db } from "./projections.ts";

export interface MyModel {
  model: string;
  provider: string | null;
}
const ready = new WeakSet<object>();

function ensure(db: Db): void {
  if (ready.has(db as object)) return;
  db.run(
    "CREATE TABLE IF NOT EXISTS engine_my_model (person TEXT NOT NULL, agent TEXT NOT NULL, model TEXT NOT NULL, provider TEXT, at INTEGER NOT NULL, PRIMARY KEY (person, agent))",
  );
  ready.add(db as object);
}

export function myModel(db: Db, person: string, agent: string): MyModel | null {
  ensure(db);
  const r = db.all("SELECT model, provider FROM engine_my_model WHERE person = ? AND agent = ?", person, agent)[0] as
    | MyModel
    | undefined;
  return r ? { model: r.model, provider: r.provider } : null;
}

/** Keeps the person's choice for this agent; null goes back to what the agent starts with. */
export function setMyModel(db: Db, person: string, agent: string, choice: MyModel | null, now: number): void {
  ensure(db);
  if (choice === null) db.run("DELETE FROM engine_my_model WHERE person = ? AND agent = ?", person, agent);
  else
    db.run(
      "INSERT OR REPLACE INTO engine_my_model (person, agent, model, provider, at) VALUES (?, ?, ?, ?, ?)",
      person,
      agent,
      choice.model,
      choice.provider,
      now,
    );
}
