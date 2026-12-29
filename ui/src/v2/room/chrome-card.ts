// A send, post, payment or delete an agent stopped before, in the person own Chrome: the shared ask card, filled from the chat block, with its yes and its no. What it says is page text, so it is only ever text.
import type { SurfaceCtx } from "../surface.ts";
import type { HoldView } from "./hold.ts";
import type { Message } from "./queries.ts";
import type { CardState } from "./view.ts";

type Ask = Extract<Message, { k: "ask" }>;
type State = "waiting" | "sent" | "dropped" | "expired";
export type Held = { heldId: string; agentId: string; kind: string; site: string; summary: string; state: State; to: string; from: string; subject: string; body: string };

const obj = (x: unknown): Record<string, unknown> => (x && typeof x === "object" ? (x as Record<string, unknown>) : {});
const str = (x: unknown): string => (typeof x === "string" ? x : "");

// the question, what the yes button says, what the no button says
const WORDS: Record<string, [string, string, string]> = {
  send: ["Send this?", "Send", "Don't send"],
  post: ["Post this?", "Post", "Don't post"],
  payment: ["Make this payment?", "Pay", "Don't pay"],
  delete: ["Delete this?", "Delete", "Don't delete"],
};
const wordsOf = (kind: string): [string, string, string] => WORDS[kind] ?? ["Do this?", "Go ahead", "Stop"];
const OVER: Record<Exclude<State, "waiting">, string> = { sent: "Sent.", dropped: "Not sent.", expired: "Not sent. It waited too long." };
const DONE: Record<string, [string, string]> = { post: ["Posted.", "Not posted."], payment: ["Paid.", "Not paid."], delete: ["Deleted.", "Not deleted."] };
const lineOf = (kind: string, state: Exclude<State, "waiting">): string => {
  const w = DONE[kind];
  if (!w) return OVER[state];
  return state === "sent" ? w[0] : state === "dropped" ? w[1] : w[1] + " It waited too long.";
};

export function chromeMessage(block: { type: string; data?: unknown }, base: { id: string; day: string; at: string; ts?: number }, by: string): Ask | null {
  const d = obj(block.data);
  const card = obj(d["card"]);
  const heldId = str(d["heldId"]);
  if (block.type !== "chrome_held" || !/^hld_[0-9a-f]+$/.test(heldId)) return null;
  const state = d["state"] === "sent" || d["state"] === "dropped" || d["state"] === "expired" ? d["state"] : "waiting";
  const kind = str(d["kind"]) || "send";
  const chrome: Held = { heldId, agentId: str(d["agentId"]) || by, kind, site: str(d["site"]), summary: str(d["summary"]), state, to: str(card["to"]), from: str(card["from"]), subject: str(card["subject"]), body: str(card["message"]) };
  const [question, yes, no] = wordsOf(kind);
  return { ...base, k: "ask", id: "chrome:" + heldId, by, question, what: "", yes, no, task: "chrome:" + heldId, chrome };
}

// an answer given here outlives a reread of the chat, whose block may still say it waits
const answered = new Map<string, string>();

export function createChrome(ctx: SurfaceCtx, state: CardState, repaint: () => void) {
  const over = (a: Ask, result: string): void => {
    state.holds[a.task!] = { question: a.question, what: "", to: [], rows: [], closed: true, result } as HoldView;
  };
  return {
    read(a: Ask): void {
      const c = a.chrome!;
      // what the chat says is over wins over what was pressed in this window
      const done = c.state === "waiting" ? answered.get(c.heldId) : lineOf(c.kind, c.state);
      if (done) return over(a, done);
      state.holds[a.task!] = {
        question: a.question,
        yes: a.yes,
        what: c.site ? `In your Chrome, on ${c.site}.` : "In your Chrome.",
        to: c.to ? [c.to] : [],
        ...(c.from ? { copies: [{ label: "From", text: c.from }] } : {}),
        ...(c.subject ? { subject: c.subject } : {}),
        ...(c.body ? { body: c.body } : {}),
        rows: c.to || c.subject || c.body || !c.summary ? [] : [{ label: "What", text: c.summary }],
      };
    },
    async press(thread: string, a: Ask, yes: boolean): Promise<string | null> {
      const c = a.chrome!;
      const named = { thread, agentId: c.agentId, heldId: c.heldId };
      let line = lineOf(c.kind, yes ? "sent" : "dropped");
      if (!yes) await ctx.data.act("room.chrome.drop", { ...named, summary: c.summary });
      else {
        const out = obj(await ctx.data.act("room.chrome.send", named));
        if (out["already"] === true) line = "This was already answered.";
        else if (out["done"] !== true) throw new Error("Chrome did not send it. Look at the tab, then press again.");
      }
      answered.set(c.heldId, line);
      over(a, line);
      repaint();
      return null;
    },
  };
}
