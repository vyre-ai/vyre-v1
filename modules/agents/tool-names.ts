// An agent's "may not use" and "only these" match a tool's name or its toolset exactly, so a misspelled one would forbid nothing while the person believes it does. A new name must be one Vyre knows.
import { builtinWord } from "../../agent/src/tools/builtins.ts";
import { plainName } from "../../agent/src/tools/access.ts";
import { isOldName, isToolName } from "../../agent/src/tools/old-names.ts";

/** True when "may not use" still obeys this name, however it is written. A name it does not obey forbids nothing. */
export function obeyed(given: string): boolean {
  if (isToolName(given) || isOldName(given)) return true;
  const plain = plainName(given);
  return isToolName(plain) || isOldName(plain) || builtinWord(plain) !== undefined;
}

/** A key somebody meant as a tool limit and wrote wrong, or in the wrong place. */
export const looksLikeLimit = (key: string): boolean => /tool|den[iy]|allow|alow|forbid/i.test(key);

/** What to say about the first of these names that Vyre does not know, or null when it knows them all. */
export function unknownTool(list: readonly string[]): string | null {
  for (const given of list) {
    if (isToolName(given) || isOldName(given)) continue;
    const plain = plainName(given);
    const meant = isToolName(plain) ? plain : builtinWord(plain);
    return meant === undefined ? `Vyre has no tool called "${given}".` : `Vyre has no tool called "${given}". Did you mean "${meant}"?`;
  }
  return null;
}

/** Limits copied from work onto a new agent, without the names that do nothing. A "may not use" name that is still obeyed is kept in Vyre's spelling. "Only these" emptied this way is `nothingLeft`:
 * an empty list would allow every tool, so it must not be saved. */
export function copiedLimits(tools: { allowed: readonly string[]; denied: readonly string[] }) {
  const leftOut: string[] = [];
  const keep = (list: readonly string[], works: (given: string) => boolean, spelled: (given: string) => string | undefined): string[] =>
    list.flatMap((given) => {
      if (works(given)) return [given];
      const found = spelled(given);
      if (found === undefined) leftOut.push(given);
      return found === undefined ? [] : [found];
    });
  // a 1.0 name under "only these" opens nothing until its owner says yes, so a copy must not carry it; under "may not use" it forbids, so it stays
  const allowed = keep(tools.allowed, isToolName, () => undefined);
  const denied = keep(tools.denied, (given) => isToolName(given) || isOldName(given), (given) => {
    const plain = plainName(given);
    return isToolName(plain) || isOldName(plain) ? plain : builtinWord(plain);
  });
  return { tools: { allowed, denied }, leftOut, nothingLeft: tools.allowed.length > 0 && allowed.length === 0 };
}
