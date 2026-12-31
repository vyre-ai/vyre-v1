// What a question takes as an answer. One rule for every surface that draws it: the chat card, the need-you panel and the phone.
export interface Takes {
  mode: "single" | "multi" | "free";
  /** The person's own words are an answer too: a typed question, or one that allows Other. */
  words: boolean;
}

export function takes(data: unknown): Takes {
  const d = (data && typeof data === "object" ? data : {}) as { mode?: unknown; allowOther?: unknown };
  const mode = d.mode === "single" || d.mode === "multi" ? d.mode : "free";
  return { mode, words: mode === "free" || d.allowOther === true };
}

/** What the person picked and wrote, as tasks.act takes it. Nothing for a press that answers no question. */
export function answerGiven(i: { picks?: unknown; pick?: unknown; text?: unknown }): { answer?: { keys: string[]; text?: string } } {
  const keys = (Array.isArray(i.picks) ? i.picks : [i.pick]).filter((k): k is string => typeof k === "string" && k !== "");
  const text = typeof i.text === "string" ? i.text.trim() : "";
  return keys.length || text ? { answer: { keys, ...(text ? { text } : {}) } } : {};
}
