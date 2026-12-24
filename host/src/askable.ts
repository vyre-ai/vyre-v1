// A question is only asked when the yes can work. Before the door parks a call, the capability own check (a module export) says whether the asker could do it; if only an agent is short of the right and the
// person it acts for has it, the question is parked as that person, and their yes runs it as them. If neither can, nobody is asked and the plain refusal goes back.
import { toVyreError } from "./routes/errors.ts";

/** Runs one side of the check; rejects with the refusal the call itself would give. */
export type Try = () => Promise<unknown> | unknown;

export async function whoIsAsked(traceId: string, asAsker: Try, asPerson: Try | null): Promise<"asker" | "person"> {
  try {
    await asAsker();
    return "asker";
  } catch (e) {
    const { error } = toVyreError(e, traceId);
    if (!error.code.startsWith("permission.") || asPerson === null) throw e;
    await asPerson();
    return "person";
  }
}
