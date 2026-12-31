// The keys a person named in the message they just typed (lib/named-keys.ts): looked up as that person while the message is read, written down for the agents it wakes.
import { keyName, keysNamed } from "../../../lib/named-keys.ts";
import { agentDisplay } from "../agent-names.ts";

type Ask = (cap: string, input: unknown) => Promise<unknown>;
type Db = { all(sql: string, ...args: unknown[]): unknown[]; run(sql: string, ...args: unknown[]): unknown };
export type NamedKey = { id: string; handle: string };
export interface Named {
  give: NamedKey[];
  stop: NamedKey[];
}

export async function readNamed(ask: Ask, body: string): Promise<Named> {
  const { give, stop } = keysNamed(body);
  const found = async (names: string[]): Promise<NamedKey[]> => {
    const out: NamedKey[] = [];
    for (const name of names) {
      const { items } = (await ask("vault.items.list", { q: name, limit: 100 })) as { items: NamedKey[] };
      out.push(...items.filter((k) => keyName(k.handle) === name));
    }
    return out;
  };
  return { give: await found(give), stop: await found(stop) };
}

/** Write down what was named. Returns, for each agent, the keys it did not have from this person in this chat until now. */
export function keepNamed(db: Db, named: Named, at: { thread: string; person: string; agents: readonly string[]; now: number }): { agent: string; keys: NamedKey[] }[] {
  // "stop using it" stops it everywhere this person gave it
  for (const k of named.stop) db.run("DELETE FROM engine_named_key WHERE person = ? AND item = ?", at.person, k.id);
  const fresh: { agent: string; keys: NamedKey[] }[] = [];
  for (const agent of at.agents) {
    const keys = named.give.filter((k) => db.all("SELECT 1 FROM engine_named_key WHERE thread = ? AND agent = ? AND person = ? AND item = ?", at.thread, agent, at.person, k.id).length === 0);
    for (const k of keys) db.run("INSERT OR IGNORE INTO engine_named_key (thread, agent, person, item, at) VALUES (?, ?, ?, ?, ?)", at.thread, agent, at.person, k.id, at.now);
    if (keys.length > 0) fresh.push({ agent, keys });
  }
  return fresh;
}

export const namedLine = (agent: string, keys: readonly NamedKey[]): string => {
  const list = keys.map((k) => k.handle).join(" and ");
  return `${agent} can use ${list} here when you ask, because you named it. To take it back, write "stop using ${list}".`;
};

/** The named keys of a message, or nothing: a Vault that does not answer gives no key and changes nothing else. */
export async function lookNamed(ask: Ask, body: string, by: { person: boolean; event: Record<string, unknown>; relayed: boolean }, failed: (error: string) => void): Promise<Named | undefined> {
  // only what a person typed: not a line Vyre or a tool left in their name, not a button an agent offered, not words from elsewhere
  if (!by.person || by.event["typed"] !== true || by.event["pressed"] === true || by.relayed || !body.includes("#")) return undefined;
  try {
    return await readNamed(ask, body);
  } catch (e) {
    failed(e instanceof Error ? e.message : String(e));
    return undefined;
  }
}

/** Give what was named to the agents this message wakes, and say so in the chat, once for each agent. */
export async function giveNamed(
  db: Db,
  named: Named | undefined,
  at: { thread: string; person: string; woken: readonly string[]; now: number },
  ask: Ask,
  say: (agent: string, seed: string, text: string) => Promise<unknown>,
  failed: (error: string) => void,
): Promise<void> {
  if (!named || (named.give.length === 0 && named.stop.length === 0)) return;
  // only the agents this message wakes: a key named to nobody is given to nobody
  const agents = [...new Set(at.woken)];
  for (const { agent, keys } of keepNamed(db, named, { ...at, agents })) {
    const who = (await agentDisplay(ask, agent)).name;
    try {
      await say(agent, `named-key|${at.thread}|${agent}|${at.person}|${keys.map((k) => k.id).join(",")}`, namedLine(who, keys));
    } catch (e) {
      failed(e instanceof Error ? e.message : String(e));
    }
  }
}
