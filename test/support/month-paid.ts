// Who pays in a played month. Nobody in it ever says yes to the shared paid key, so the owner's own chats and goals may run on it in one case only:
// the server was started again, the owner has not signed in since (their plans are locked), and no question about the key is open in that chat.
import type { Month, Turn } from "./month.ts";

export interface Paid {
  /** see which questions about a paid key are open now */
  look: () => void;
  down: () => void;
  signedIn: () => void;
  check: (x: { turns: Turn[]; threads: string[]; own: string[]; say: (l: string) => void; faults: string[] }) => void;
}

export function whoPays(m: Month): Paid {
  const asked = new Map<string, { thread_id: string; at: number }>();
  const locked: Array<{ from: number; until: number }> = [];
  return {
    look() {
      for (const q of m.rows<{ task_id: string; thread_id: string; at: number }>(
        "SELECT task_id, thread_id, at FROM engine_unblock WHERE paid_ref IS NOT NULL",
      ))
        asked.set(q.task_id, q);
    },
    down() {
      if (locked.at(-1)?.until !== Infinity) locked.push({ from: m.now(), until: Infinity });
    },
    signedIn() {
      const last = locked.at(-1);
      if (last) last.until = Math.min(last.until, m.now());
    },
    check({ turns, threads, own, say, faults }) {
      // scheduled work takes the shared key first on purpose: it is not the owner who asks
      const lists = new Set(
        m
          .rows<{
            id: string;
          }>(
            "SELECT q.turn_id AS id FROM engine_routine_turns t JOIN engine_thread_queue q ON q.thread_id = t.thread_id AND q.qseq = t.qseq",
          )
          .map((r) => r.id),
      );
      const mine = turns.filter((t) => t.what !== "full" && threads.includes(t.thread) && !lists.has(t.turn));
      const paid = mine.filter((t) => t.what === "start" && !own.includes(t.ref));
      const open = [...asked.values()].map((q) => ({
        ...q,
        until:
          mine.find((t) => t.thread === q.thread_id && t.what === "end" && own.includes(t.ref) && t.at > q.at)?.at ??
          Infinity,
      }));
      // the line the chat shows at the moment the shared key is chosen because the sign-ins are locked
      const lines = m.rows<{ thread: string; at: number }>(
        "SELECT thread, createdAt AS at FROM chat_message WHERE blocks LIKE '%key_locked%'",
      );
      /** Chosen while they were locked out, and started just after they signed in: the next turn after that line. */
      const chosenBefore = (t: Turn): boolean =>
        lines.some(
          (l) =>
            l.thread === t.thread &&
            l.at <= t.at &&
            locked.some((k) => l.at >= k.from && l.at <= k.until) &&
            !turns.some((x) => x.thread === t.thread && x.what === "start" && x.at > l.at && x.at < t.at),
        );
      let allowed = 0;
      for (const t of paid) {
        const when = new Date(t.at).toISOString().slice(5, 16);
        if (open.some((q) => q.thread_id === t.thread && t.at > q.at && t.at < q.until))
          faults.push(
            `the paid key answered [${t.asked}] in ${t.thread} on ${when}, while the question about it was open`,
          );
        else if (!locked.some((l) => t.at >= l.from && t.at <= l.until) && !chosenBefore(t))
          faults.push(
            `the paid key answered [${t.asked}] in ${t.thread} on ${when}, ${t.at - Math.max(...locked.map((l) => l.until).filter((u) => u <= t.at))} ms after the owner signed in; locked lines in that chat: ${lines
              .filter((l) => l.thread === t.thread)
              .map((l) => l.at - t.at)
              .join(" ")} ms`,
          );
        else {
          allowed++;
          if (!locked.some((l) => t.at >= l.from && t.at <= l.until))
            say(`paid key: chosen before the sign-in, started after it, in ${t.thread} on ${when}`);
        }
      }
      say(
        `paid key: asked ${asked.size} times, ${allowed} turns while the owner was locked out, ${paid.length - allowed} it may not do`,
      );
    },
  };
}
