// Words an agent put into an automation that posts in a person's name. The chat keeps whose name it went out in and which agent wrote it (filledBy); to the engine they are nobody's own words:
// an agent that reads them back must not take them for something the person said or asked.
export const AUTOMATION = "svc_automation";

interface Said {
  author: { id: string };
  filledBy?: string | undefined;
}

/** Whose words a chat message is, as the engine keeps it. */
export function wordsOf(m: Said): { kind: "agent" | "person"; id: string } {
  if (m.author.id.startsWith("agt_")) return { kind: "agent", id: m.author.id };
  return m.filledBy === undefined ? { kind: "person", id: m.author.id } : { kind: "agent", id: AUTOMATION };
}

/** Who a message for an agent outside Vyre is for, and what it is called there: an automation's words are for the person whose automation it is, and the agent is told that this person did not write them. */
export function outsideAsk(ev: { asker: string; job?: string }): { asker: string; title: string } {
  return ev.asker === AUTOMATION
    ? { asker: ev.job ?? ev.asker, title: "A message from an automation, not written by the person" }
    : { asker: ev.asker, title: "A message for you" };
}
