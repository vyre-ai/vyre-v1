// What a card says when an agent read something private and what it now wants to do may repeat it. It names who read it and who will be able to read the result, in words a person new to Vyre knows.
import { fewNames } from "./handlers/task-readers.ts";

/** `names`: who will read the result, undefined where nobody worked that out. The person answering is "You" among them and is not listed. */
export function closedNote(who: string, names: readonly string[] | undefined, facts: readonly string[] = []): string {
  const others = fewNames((names ?? []).filter((n) => n !== "You"));
  const list = others.length > 1 ? `${others.slice(0, -1).join(", ")} and ${others.at(-1)}` : others[0];
  const then = list === undefined
    ? "Allow it only if you are fine with everyone who can see it reading it."
    : list === "people we could not check just now"
      ? "We could not check who will see it. Allow it only if you are sure that is fine."
      : `It can be read by ${list}. Allow it only if you are fine with them reading it.`;
  return [`${who} read something private, and this may repeat some of it. ${then}`, ...(facts.length > 0 ? ["It remembered this and may repeat it:", ...facts] : [])].join("\n");
}
