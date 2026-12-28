// The sample chat where an agent wants to use a service that is not connected yet. Only its own address opens it.
import type { ConnectNeed, Thread, ThreadView } from "./queries.ts";

export function connectChat(id: string): { thread: Thread; view: ThreadView } | null {
  if (id !== "th_connect") return null;
  const thread: Thread = { id, name: "Payments", status: "needs", state: "Waiting for Stripe", faces: ["mira"], moved: "now" };
  const at = { day: "Today", at: "now" };
  return { thread, view: { thread, messages: [{ k: "m", id: "connect-1", ...at, by: "mira", text: "I can add up last month once Stripe is connected." }, { k: "ask", id: "need:vrq_2", ...at, by: "mira", question: "Needs Stripe", what: "", yes: "Connect", no: "Not now", task: "vrq_2", connect: true }] } };
}

/** The sample's card. A key that starts with "bad" is refused, so that state can be seen too. */
export function sampleConnect() {
  let state: ConnectNeed["state"] = "ask";
  return {
    need: (): ConnectNeed => ({ state, title: "Stripe", revision: "1", hosts: ["api.stripe.com"], by: "mira", reason: "To add up last month's payments.", mine: true, own: true, again: state === "later", fields: [{ name: "value", label: "Secret key", optional: false }], keptIn: "Personal", site: "https://dashboard.stripe.com/apikeys" }),
    act(name: string, input: Record<string, unknown>): void {
      const values = (input["values"] ?? []) as { value: string }[];
      if (name === "room.connect.give") state = values.some((v) => v.value.startsWith("bad")) ? "wrong" : "connected";
      else state = name === "room.connect.again" ? "ask" : "later";
    },
  };
}
