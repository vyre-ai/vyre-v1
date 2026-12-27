// The facts memory handed to an agent in one chat, held against what that agent is about to write: who may open each fact, and does it stand in those words? Asked by the door for the agent, as the
// person it works for, because only they can open what is private to them. A fact that can not be read or opened counts as standing there.
import { handedIn } from "../../host/src/seams/answer-kept.ts";
import type { HandedFact } from "../../host/src/gateway/handed-shut.ts";
import { folderOf, openedAs } from "./read-words.ts";
import { loadFact } from "./projections.ts";
import type { MemCtx } from "./projections.ts";
import { textIn, wordsOf } from "./stands-in.ts";

const UNKNOWN = { type: "*", id: null };

export async function handedWords(ctx: MemCtx, i: { place: string; agent: string; input: unknown; unread?: boolean }): Promise<HandedFact[]> {
  // `unread`: something goes along that nobody could look into
  const stands = i.unread === true ? () => true : textIn(wordsOf(i.input));
  const folders = new Map<string, string | null>();
  const out: HandedFact[] = [];
  for (const id of handedIn(i.place, i.agent)) {
    const fact = id === null ? null : loadFact(ctx, id);
    if (id === null || fact === null || fact.text === "") {
      out.push({ id, thing: UNKNOWN, private: true, stands: true });
      continue;
    }
    let thing: HandedFact["thing"] = openedAs(ctx.db, { kind: "fact", id }) ?? { type: "space", id: ctx.space };
    const closed = thing.type === "*";
    // what an agent knows is as open as its folder; asked by the agent itself it would count as its own profile, which nobody is asked about
    if (thing.type === "agent") {
      const agentId = thing.id ?? "";
      if (!folders.has(agentId)) folders.set(agentId, await folderOf(ctx, { layer: "agent", owner: agentId, agentId, projectId: null }));
      const folder = folders.get(agentId) ?? null;
      thing = folder === null ? UNKNOWN : { type: "folder", id: folder };
    }
    out.push({ id, thing, private: closed, stands: stands(fact.text), ...(closed ? {} : { text: fact.text }) });
  }
  return out;
}
