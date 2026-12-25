// Asking an agent about one message: who a message already names, and the post that asks. The old chat and the new room both use it.

/** Somebody a message can name. */
export interface Named {
  id: string;
  name: string;
  kind: "person" | "agent";
}

/** A name as it is compared: one kind of apostrophe, one case. */
const plain = (s: string): string => s.replaceAll("’", "'").toLowerCase();

/** The people and agents @mentioned in the text, by their whole name or its first word, each once, in the order named. At one @ the longest name wins, so "@Ben's Assistant" is the agent and "@Ben's" is Ben. */
export function mentionsIn(text: string, candidates: readonly Named[]): { kind: "person" | "agent"; id: string }[] {
  const said = plain(text);
  const names = candidates.map((c) => {
    const full = plain(c.name.trim());
    const first = full.split(/\s+/)[0] ?? full;
    // "Ben's" alone is Ben's something, not the agent whose name starts with it
    return { c, as: first === full || first.endsWith("'s") ? [full] : [full, first] };
  });
  const found = new Map<string, { kind: "person" | "agent"; id: string }>();
  for (const at of said.matchAll(/(?<![\w])@/g)) {
    const rest = said.slice(at.index + 1);
    const hits = names.flatMap(({ c, as }) => {
      const lengths = as.filter((n) => n !== "" && rest.startsWith(n) && !/^[\p{L}\p{N}_]/u.test(rest.slice(n.length))).map((n) => n.length);
      return lengths.length ? [{ c, length: Math.max(...lengths), whole: Math.max(...lengths) === as[0]!.length }] : [];
    });
    const longest = Math.max(0, ...hits.map((h) => h.length));
    const best = hits.filter((h) => h.length === longest);
    // a whole name wins over the first word of a longer one: "@Juno" is Juno, not also Juno Vale
    const whole = best.filter((h) => h.whole);
    for (const h of whole.length ? whole : best) found.set(h.c.id, { kind: h.c.kind, id: h.c.id });
  }
  return [...found.values()];
}

/** FNV-1a, base 36: a short stable id part. */
function hash(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(36);
}

/** The id of the ask: the same message, agent and presser always make the same id, and chat.post answers a second post with that id with the first one. */
export function askClientId(messageId: string, agentId: string, presserId: string): string {
  return `msg_ask${hash(`${messageId}|${agentId}|${presserId}`)}${hash(`${presserId}|${agentId}|${messageId}`)}`;
}

/** What chat.post takes for it. */
export interface AskPost {
  threadId: string;
  body: string;
  mentions: { kind: "agent"; id: string }[];
  replyTo: string;
  clientId: string;
  idempotencyKey: string;
}

/** The post that asks: the presser's words name the agent and reply to that exact message. */
export function askPost(
  threadId: string,
  messageId: string,
  agent: { id: string; name: string },
  presserId: string,
  key: string,
): AskPost {
  const first = agent.name.trim().split(/\s+/)[0] ?? agent.name;
  return {
    threadId,
    body: `@${first}`,
    mentions: [{ kind: "agent", id: agent.id }],
    replyTo: messageId,
    clientId: askClientId(messageId, agent.id, presserId),
    idempotencyKey: key,
  };
}
