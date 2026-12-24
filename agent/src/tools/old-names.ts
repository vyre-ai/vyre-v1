// Tool names as 1.0 wrote them ("records.query"): its lock never matched them, so a list holding one did nothing. A name is now read as the tool it meant, and written the new way.
import { generatedCatalog } from "./generated-catalog.ts";
import { BUILTIN_WORDS } from "./builtins.ts";

let known: { names: ReadonlySet<string>; byCap: ReadonlyMap<string, { name: string; phrase: string }> } | undefined;
const catalog = () =>
  (known ??= {
    names: new Set([...BUILTIN_WORDS, ...generatedCatalog().catalog.all.flatMap((t) => [t.name, t.toolset])]),
    byCap: new Map(
      generatedCatalog().catalog.all.map((t) => [t.cap, { name: t.name, phrase: `${t.effects === "read" ? "read" : "change"} ${t.toolset}` }]),
    ),
  });

export const isToolName = (name: string): boolean => catalog().names.has(name);
/** Written the 1.0 way: the dotted spelling of a tool Vyre has. */
export const isOldName = (name: string): boolean => !isToolName(name) && catalog().byCap.has(name);
/** The new spelling of a 1.0 name; any other name as it is. */
export const newName = (name: string): string => (isOldName(name) ? catalog().byCap.get(name)!.name : name);
/** Each name once, the 1.0 ones written the new way. `held` names stay as they are: an "only these" list the agent already has is not opened by being saved again. */
export const newNames = (list: readonly string[], held: readonly string[] = []): string[] => [
  ...new Set(list.map((n) => (held.includes(n) ? n : newName(n)))),
];
/** What the 1.0 names in a list were meant to let an agent do, in plain words. */
export const meantToDo = (list: readonly string[]): string[] => [
  ...new Set(list.filter(isOldName).map((n) => catalog().byCap.get(n)!.phrase)),
];
