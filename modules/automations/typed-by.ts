// Whose words an Automation's message holds, for the name beside it in the chat. It says nothing about what a step may do: that is agentChoices (authors.ts).
import { olderOf, onThePage, versionWritten, withGone, writerOf, type StepAuthor, type Written } from "./authors.ts";
import type { Db, Definition, Node, RunLink } from "./projections.ts";

const wordsOf = (n: Node): string | undefined => (n.key === "post_message" && typeof n.input["text"] === "string" ? n.input["text"].trim() : undefined);
const sameWords = (a: Node, b: Node): boolean => a.id === b.id && a.key === b.key && wordsOf(a) === wordsOf(b);

/** Whoever put these words into this step first: a later change of the chat it goes to, by a person or by an agent, does not make the words theirs. */
function firstWriter(n: Node, oldestFirst: readonly Written[]): StepAuthor | undefined {
  for (const w of oldestFirst) if (w.definition.nodes.some((x) => sameWords(x, n))) return writerOf(w.authors, n.id);
  return undefined;
}

/**
 * The message steps whose words an agent typed, each with that agent, also after a person said yes to them. Nobody answers these.
 * Only words written since agents were told so (told): in an older job such a line can be the order an agent works on every morning, and it goes on as it did.
 */
export function typedBy(db: Db, link: RunLink, def: Definition): Record<string, string> {
  const says = def.nodes.filter((n) => wordsOf(n) !== undefined);
  if (says.length === 0) return {};
  const now = link.draftDefinition ? onThePage(db, link.automationId, link.version) : versionWritten(db, link.automationId, link.version);
  const pool = [...olderOf(db, link.automationId, "oldest"), ...now.flatMap(withGone)];
  return Object.fromEntries(
    says.flatMap((n) => {
      const w = firstWriter(n, pool);
      return w && !w.person && w.told && w.by.startsWith("agt_") ? [[n.id, w.by]] : [];
    }),
  );
}
