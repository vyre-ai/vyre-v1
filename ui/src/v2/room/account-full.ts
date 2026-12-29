// An AI account that is full until a time asks what to do, above the box (prototype vyre-run.html "full"): go on now with an account that has room, or leave it to go on by itself.
import type { SurfaceData } from "../surface.ts";
import { chooseBrain } from "./brain.ts";
import type { Composer, Message } from "./queries.ts";
import type { RoomState } from "./view.ts";

type Ask = Extract<Message, { k: "ask" }>;
export interface Full { turn: string; thread: string; /** read once; empty while it is being read or when no other account can take it */ others: { id: string; name: string; room: boolean }[] }

/** The wait that ends the chat, when it is for a full account. Anything said after it has moved on. */
function last(s: RoomState): { turn: string; until: string; name: string; account: string; by: string } | null {
  const m = s.view?.messages.at(-1);
  return m?.k === "line" && m.full ? m.full : null;
}

export function fullAsk(s: RoomState): Ask | null {
  const now = last(s);
  const f = s.acct;
  if (!now || !f || f.turn !== now.turn || !f.others.length || s.retried?.includes(now.turn) || s.kept?.includes(now.turn)) return null;
  const until = now.until.replace(/^at /, "");
  const options = [
    ...f.others.map((o) => ({ key: o.id, label: "Go on with " + o.name, ...(o.room ? { detail: "Has room now" } : {}) })),
    { key: "wait", label: "Go on " + now.until, detail: "By itself, you don't have to come back" },
  ];
  return { k: "ask", id: "full:" + now.turn, day: "", at: "", by: now.by, question: `${now.name ? "Your " + now.name + " account" : "Your AI account"} is full until ${until}`, what: "", yes: "", no: "", q: { block: "", mode: "single", other: false, options } };
}

export function createFull(o: { data: () => SurfaceData; state: RoomState; repaint: () => void; retry: (turn: string) => Promise<void> }): { sync(): void; pick(key: string): Promise<void> } {
  const s = o.state;
  return {
    /** Read, once for each full wait, which other accounts could take it. */
    sync() {
      const now = last(s);
      const thread = s.view?.thread.id;
      const accounts = s.composer?.accounts ?? [];
      if (!now || !thread || s.guest || !accounts.length || (s.acct?.turn === now.turn && s.acct.thread === thread)) return;
      const mine: Full = { turn: now.turn, thread, others: [] };
      s.acct = mine;
      const agent = s.composer?.agent || now.by;
      void Promise.all(
        accounts
          .filter((a) => a.id !== s.account && a.id !== now.account && a.name !== now.name)
          .map(async (a) => {
            const used = (await o.data().get("room.ai.used", { thread, agent, account: a.id }).catch(() => null)) as { pct: number } | null;
            return used && used.pct >= 100 ? null : { id: a.id, name: a.name, room: !!used };
          }),
      ).then((got) => {
        if (s.acct !== mine) return;
        mine.others = got.filter((x) => x !== null).slice(0, 2);
        o.repaint();
      });
    },
    async pick(key) {
      const now = last(s);
      if (!now) return;
      if (key === "wait") {
        s.kept = [...(s.kept ?? []), now.turn];
        return o.repaint();
      }
      const models = (await o.data().get("room.ai.models", { thread: s.view!.thread.id, account: key })) as Composer["models"];
      const model = models[0];
      if (!model) throw new Error("That account has no model to go on with.");
      await chooseBrain(o.data(), s, model.id, key, models, o.repaint);
      await o.retry(now.turn);
    },
  };
}
