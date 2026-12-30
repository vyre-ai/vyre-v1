// Putting a private task into a project opens it to the people of the project, and a person decides that (lead, 22 Dec 2026). An agent's own call waits at the Gate (tasks.files_private in daemon/authority-whens.ts).
// A call in a person's name with an agent behind it (its tools, a mail it answers) is a person's own act for the Gate, so it would go through without a question: it is refused here.
// Asked after access said yes, so whoever may not see the task has already been told it is not there.
import { agentBound } from "../../../lib/redact.ts";
import type { GateSeed, Refusal } from "./agent-read.ts";

const FILES: ReadonlySet<string> = new Set(["tasks.links.add", "tasks.update", "tasks.assign", "tasks.delegate"]);

export function privateFiling(opens: (input: unknown) => boolean): (cap: string, input: unknown, seed: GateSeed) => Refusal | null {
  return (cap, input, seed) => {
    if (!FILES.has(cap) || seed.principal.kind !== "person" || !agentBound(seed) || !opens(input)) return null;
    return {
      code: "permission.no_grant",
      message: cap === "tasks.assign" || cap === "tasks.delegate" ? "Only a person can hand over this private task, because more people can then see the task and its chat." : "Only a person can put this private task there, because more people can then see the task and its chat.",
      details: { reason: "private_task" },
    };
  };
}
