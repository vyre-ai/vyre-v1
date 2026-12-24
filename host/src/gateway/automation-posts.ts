// A company Automation may post in the channels its steps name while it is on (modules/automations/grants.ts gives it that on a person's press). This takes it back in the commit that ends it, whoever made the call:
// turned off, deleted, its person left, or its steps changed by anyone but a person. A pause by the server itself keeps it, because the Automation goes on by itself afterwards.
import type { EventEnvelope } from "../../../packages/contracts/src/envelope.ts";
import { FOR_AUTOMATION, isHostOwnService, isPersonPress } from "../../../lib/trust.ts";
import { pointer } from "../routes/resource.ts";
import type { HomeEvent } from "./agent-homes.ts";

/** The grants an Automation holds on channels, by id. */
export const postingGrants = (
  all: readonly { row: { id: string; resource_type: string; source?: string | undefined } }[],
  automationId: string,
): string[] => [
  ...new Set(all.filter((g) => g.row.resource_type === "channel" && g.row.source === `${FOR_AUTOMATION}${automationId}`).map((g) => g.row.id)),
];

/** Does this event end what a person's press gave? */
function ends(e: Pick<EventEnvelope, "type" | "payload">, by: { principal: { kind: string; id: string }; origin?: string | undefined }): boolean {
  if (e.type === "automation.deleted") return true;
  if (e.type === "automation.disabled") return pointer(e.payload, "/reason") === undefined; // a pause says why
  if (e.type !== "automation.updated") return false;
  const fields = pointer(e.payload, "/fields");
  if (!Array.isArray(fields)) return false;
  // "status": switched off because its person left (modules/automations/handed-on.ts)
  return fields.includes("status") || (fields.includes("definition") && !isPersonPress(by) && !isHostOwnService(by.principal));
}

export function postingEnded(
  postingOf: (automationId: string) => readonly string[],
  events: readonly Pick<EventEnvelope, "type" | "payload">[],
  by: { principal: { kind: string; id: string }; origin?: string | undefined },
): HomeEvent[] {
  const over = new Set(events.filter((e) => ends(e, by)).map((e) => String(pointer(e.payload, "/automationId"))));
  return [...over].flatMap((id) =>
    postingOf(id).map((grantId): HomeEvent => ({ type: "grant.revoked", entity: "grant", id: grantId, payload: { grantId } })),
  );
}
