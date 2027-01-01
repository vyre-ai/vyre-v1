// A heart on a message, read out of the message.reacted event. Two modules listen for it (memory keeps what it taught, the engine hands it over), so what counts as a person's heart is said once, here.
export interface HeartEvent {
  seq?: number;
  at?: number;
  actor?: string;
  outsider?: boolean;
  byAgent?: unknown;
  payload: Record<string, unknown>;
}
export interface Heart {
  person: string;
  messageId: string;
  threadId: string;
  removed: boolean;
  /** Given by a member, by their own hand. A guest's heart, and one an agent pressed for its person, teach nothing; taking one back always counts. */
  own: boolean;
}

/** The button in a chat sends the word, a picker or another device the red sign. A person who gave both and takes one back has taken their heart back. */
const HEARTS: ReadonlySet<string> = new Set(["heart", "\u2764"]);

export function heartIn(e: HeartEvent): Heart | null {
  const text = (v: unknown): string => (typeof v === "string" ? v : "");
  const [person, messageId, threadId] = [text(e.actor), text(e.payload["messageId"]), text(e.payload["threadId"])];
  const red = HEARTS.has(text(e.payload["emoji"]).replaceAll("\uFE0F", ""));
  if (!red || !person.startsWith("usr_") || messageId === "" || threadId === "") return null;
  return { person, messageId, threadId, removed: e.payload["removed"] === true, own: e.outsider !== true && !e.byAgent };
}
