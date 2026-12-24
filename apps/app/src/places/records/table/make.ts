// Making a record from New. A person's type gets a bare record. An agent is a real agent and nothing else (agents.create: its folder, its files, its place in Chats): the Agents view lists
// agents.list, so a row beside it would only go stale. A project gets a real project (projects.create: record, channel and folder). Nothing here draws.
import { newKey } from "../../../../../../ui/src/v2/outbox.ts";
import type { TypeDef } from "./model.ts";

type Call = (cap: string, input: unknown) => Promise<unknown>;
type Kind = Pick<TypeDef, "key"> & { template?: string };

export type MadeKind = "record" | "agent" | "project";

export const madeKind = (def: Kind): MadeKind =>
  def.key === "agent" ? "agent" : def.template === "project" ? "project" : "record";

const idOf = (out: unknown, ...path: string[]): string | undefined => {
  let v: unknown = out;
  for (const k of path) v = v && typeof v === "object" ? (v as Record<string, unknown>)[k] : undefined;
  return typeof v === "string" && v !== "" ? v : undefined;
};

/** A key for one press of Create, so a repeated send makes nothing twice. */
export const pressKey = (type: string): string => `new-${type}-${newKey()}`;

/** The project was made, but closing it to the people added did not go through: it is still open to everybody, and only closing it is left to do. */
export class StillOpen extends Error {
  readonly id: string;
  constructor(id: string) {
    super("Made, but everybody in the company can still open it. Press Create to try again.");
    this.id = id;
  }
}

/** Closes a project, and its files with it, to the people added and admins. */
export async function closeProject(call: Call, recordId: string): Promise<void> {
  try {
    await call("access.audience_set", { resource: { type: "record", id: recordId }, audience: "added" });
  } catch {
    throw new StillOpen(recordId);
  }
}

/** Makes what New asks for and answers the id of the record to open. A refusal from the module passes through, so the bar says why. */
export async function makeRecord(
  call: Call,
  def: Kind & Pick<TypeDef, "titleField">,
  name: string,
  key: string,
  /** A project only: who can open it. Left out, everybody in the company. */
  opens: "space" | "added" | "me" = "space",
): Promise<string | undefined> {
  const kind = madeKind(def);
  if (kind === "project") {
    const id = idOf(await call("projects.create", { type: def.key, title: name, idempotencyKey: key }), "recordId");
    if (id && opens === "added") await closeProject(call, id);
    return id;
  }
  if (kind === "agent") {
    await call("agents.create", { name, idempotencyKey: `${key}:agent` });
    return undefined;
  }
  return idOf(
    await call("records.create", { type: def.key, fields: { [def.titleField]: name }, idempotencyKey: key }),
    "record",
    "id",
  );
}
