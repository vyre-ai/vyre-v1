// The tool names each chat's CLI engine has been given. A CLI engine that resumes a chat remembers them, and when one is gone it reads that as "their server disconnected" and the agent tells the
// person the connection to Vyre dropped. So a name once given stays in that chat's list: with its real definition while the caller may still use it, else as a stub that says it is not available.
// The stub opens nothing: a call by that name is checked like every call.
import type { toolView } from "./server.ts";

export interface ToldNames {
  get(key: string): readonly string[];
  add(key: string, names: readonly string[]): void;
}

export function memoryToldNames(): ToldNames {
  const by = new Map<string, Set<string>>();
  return {
    get: (key) => [...(by.get(key) ?? [])],
    add: (key, names) => {
      const set = by.get(key) ?? new Set<string>();
      for (const n of names) set.add(n);
      by.set(key, set);
    },
  };
}

export type ToolView = ReturnType<typeof toolView>;

const stub = (name: string): ToolView => ({
  name,
  description: "Not available to you in this chat now. Do not call it. The connection to Vyre is fine and your other tools work.",
  inputSchema: { type: "object", properties: {} },
  annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
});

/** `now`, plus every name this chat was given before that is not in it. `known` gives the real definition of a name the caller may still use. */
export function keepNames(told: ToldNames, key: string, now: readonly ToolView[], known: (name: string) => ToolView | undefined): ToolView[] {
  const have = new Set(now.map((t) => t.name));
  const before = told.get(key);
  const seen = new Set(before);
  const added = [...have].filter((n) => !seen.has(n));
  if (added.length > 0) told.add(key, added);
  return [...now, ...before.filter((n) => !have.has(n)).map((n) => known(n) ?? stub(n))];
}
