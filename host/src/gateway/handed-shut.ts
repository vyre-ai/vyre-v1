// May everybody who will read these words also open the facts memory handed to the agent that writes them? A fact somebody there may not open counts when it stands in the words. A private one counts for a
// guest also when it does not: a guest is never to learn of it, in whatever words.
import { handedKey, looseKey } from "../seams/answer-names.ts";
import type { WordsVerdict } from "./task-shared.ts";

/** A fact the agent was handed (modules/memory/handed-words.ts). `thing`: whoever may open this may open the fact. `text`: only where the question may show it. */
export interface HandedFact {
  id: string | null;
  thing: { type: string; id: string | null };
  private: boolean;
  stands: boolean;
  text?: string;
}
export interface HandedVerdict {
  verdict: WordsVerdict;
  /** What a yes to this question covers later: only the facts that counted here. */
  keys: string[];
  /** The facts that counted, as the question names them. */
  words: string[];
}

/** The facts, asked of memory. When it can not be asked, or answers with something else, everything counts: one private fact nobody knows, which no earlier yes covers. */
export async function factsOrAll(ask: () => Promise<unknown>, failed: (error: string) => void): Promise<HandedFact[]> {
  try {
    const facts = await ask();
    if (Array.isArray(facts)) return facts as HandedFact[];
    failed("no list of facts came back");
  } catch (e) {
    failed(e instanceof Error ? e.message : String(e));
  }
  return [{ id: null, thing: { type: "*", id: null }, private: true, stands: true }];
}

const PRIVATE = "Something private from your memory";
const worst = (a: WordsVerdict, b: WordsVerdict): WordsVerdict => (a === "shut" || b === "shut" ? "shut" : a === "ask" || b === "ask" ? "ask" : "open");

/** `space`: open to the whole company, so closed to guests alone. `spoken`: said in a huddle, where only a fact that stands in the words counts. */
export async function handedShut(facts: readonly HandedFact[], q: { seen: readonly string[]; space: string; spoken: boolean; judge(thing: HandedFact["thing"]): Promise<WordsVerdict> }): Promise<HandedVerdict> {
  const verdicts = new Map<string, Promise<WordsVerdict>>();
  const out: HandedVerdict = { verdict: "open", keys: [], words: [] };
  for (const f of facts) {
    const loose = !f.stands;
    if (loose && (!f.private || q.spoken)) continue;
    const covered = f.id !== null && (q.seen.includes(handedKey(f.id)) || (loose && q.seen.includes(looseKey(f.id))));
    if (covered) continue;
    const thing = loose ? { type: "space", id: q.space } : f.thing;
    const at = `${thing.type}:${thing.id ?? ""}`;
    const asked = verdicts.get(at) ?? q.judge(thing);
    verdicts.set(at, asked);
    const verdict = await asked;
    if (verdict === "open") continue;
    out.verdict = worst(out.verdict, verdict);
    if (f.id !== null) out.keys.push(loose ? looseKey(f.id) : handedKey(f.id));
    const word = f.text ?? PRIVATE;
    if (!out.words.includes(word)) out.words.push(word);
  }
  return out;
}
