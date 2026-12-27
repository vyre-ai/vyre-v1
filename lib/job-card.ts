// A job given to a helper or a teammate, as a chat shows it (verifier, 26 Dec). Its title, result and words may hold things only the person who asked may read, and others read the same chat.
// So the saved message carries a plain line, which is all that search, previews, summaries and copies ever see, and keeps the full words in the card. That person gets them back when served;
// everyone else reads that a job was given, to whom and how it went.
type Block = Record<string, unknown>;

/** What the card keeps for everyone. Anything not named here goes to the person who asked alone. */
const OPEN = ["jobId", "threadId", "helperThreadId", "parentThreadId", "agentId", "name", "status", "state", "path", "crew", "dependsOn", "retryOf", "model", "pick"];

const isJob = (b: Block): boolean =>
  (b["type"] === "helper" || b["type"] === "crew_result") && typeof (b["data"] as Block | undefined)?.["words"] === "string";

/** The message's text and cards for one reader. `mine`: the reader is the person the job was given for. */
export function jobCardFor<B extends Block>(body: string, blocks: B[], mine: boolean): { body: string; blocks: B[] } {
  let words: string | undefined;
  const out = blocks.map((b) => {
    if (!isJob(b)) return b;
    const { words: full, ...rest } = b["data"] as Block;
    words = full as string;
    return { ...b, data: mine ? rest : Object.fromEntries(Object.entries(rest).filter(([k]) => OPEN.includes(k))) };
  });
  return { body: mine && words !== undefined ? words : body, blocks: out };
}
