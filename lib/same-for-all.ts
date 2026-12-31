// Reads bound to the whole Space whose words are the same for everybody in it, or for everybody anywhere: what an agent took from one of these holds no answer back (host/src/seams/answer-found.ts).
// Any other such read counts as private when its words belong to no item access knows, so a new one is safe before anybody has looked at it.
// Read the handler before adding a name: a list "for the caller" (choices, badges, recent things, "what your rules say") is not the same for everybody.

/** Nothing in the answer depends on who asks, but for which of the same lines are shown. */
export const SAME_FOR_ALL: ReadonlySet<string> = new Set([
  "access.labels.list",
  "agents.builtin_skill.get",
  "agents.builtin_skills.list",
  "agents.guide.get",
  "automations.steps.list",
  "automations.templates.list",
  "automations.triggers.list",
  "engine.time_convert",
  "events.types",
  "mcp.tool.describe",
  "mcp.tool.search",
  "mcp.tools.list",
  "mcp.toolsets.list",
  "schema.field_types",
  "schema.view_kinds",
  "search.actions.list",
  "sources.kinds",
  // the company's own profile: everybody in it sees it, and an agent is not given the addresses
  "spaces.get",
  // memory gives a chat only what everyone who reads that chat may know (modules/memory/projections.ts makeAccess)
  "memory.search",
]);

/** How many Vault items of each sort the list holds. Exactly these, all numbers: with anything else beside them the line is looked at like any other. */
const VAULT_TALLY = ["personal", "shared", "space", "starred", "following"];
const vaultTally = (l: Record<string, unknown>): boolean =>
  Object.keys(l).length === VAULT_TALLY.length && VAULT_TALLY.every((k) => typeof l[k] === "number");

/**
 * The card of a person: every member may open it and it says the same to each of them. A guest may not, and is still asked about: the look-up is noted as a read of the Space, which a guest can not see.
 * Exactly these fields, so a new one counts as closed. Not the card of an agent: whose it is and what it is called differ by who looks.
 */
const CARD = new Set(["id", "kind", "name", "status", "roles", "groups", "title", "createdAt"]);
const personCard = (l: Record<string, unknown>): boolean =>
  l["kind"] === "person" && typeof l["id"] === "string" && l["id"].startsWith("usr_") && Object.keys(l).every((k) => CARD.has(k));

/** Lists that mix the two: these lines are the same for everybody or only a tally, the others are somebody's own. */
export const SAME_LINES: Readonly<Record<string, (line: Record<string, unknown>) => boolean>> = {
  "skills.list": (l) => l["tier"] === "builtin" || l["tier"] === "space",
  "skills.load": (l) => l["tier"] === "builtin" || l["tier"] === "space",
  "vault.items.list": vaultTally,
  // not the list: asked who wrote on a goal, it tells about that goal
  "access.principals.get": personCard,
  // who is in and when they work: every colleague sees that. That they muted this person's agents, or that this person asked them too often, is only this person's
  "chat.people_status": (l) => typeof l["handle"] === "string" && !("mutedUntil" in l) && typeof l["wouldGo"] === "string" && !l["wouldGo"].includes("agent messages"),
};

/** Lists whose lines name the thing they are about in a field of their own, and the type that thing must have. The line then counts as that thing, so it is as open or closed as the thing is. */
export const LINE_IS: Readonly<Record<string, { field: string; type: string }>> = {
  "goals.sources": { field: "type", type: "record_type" },
};

/**
 * Answers that mix the two in one object: what is left to look at once the part every member may read is taken out; undefined when nothing can be taken out.
 * A company page is such an answer: its Notes, its links and the company facts about it are the same for every member, and what its words were made from is noted by memory (modules/memory/read-words.ts).
 * Where it is mentioned is shown per reader, so each of those lines counts as the chat or record it stands in.
 * A project page is as open as its project: its Notes and links go out, and the project it names stays in to be judged. Of the facts beside it only a company one is not looked at. A personal or agent page stays private as a whole.
 */
export const LEFT_OF: Readonly<Record<string, (answer: unknown) => unknown>> = {
  // `how` is our own explanation of which way a message goes
  "chat.people_status": (answer) => ({ ...(answer as object), how: undefined }),
  // `reading` is only how many things the index has yet to read, whatever was searched for
  "search.query": (answer) => (typeof (answer as { reading?: unknown } | null)?.reading === "number" ? { ...(answer as object), reading: undefined } : answer),
  "memory.page.get": (answer) => {
    const a = (answer ?? {}) as { page?: { layer?: unknown; title?: unknown; projectId?: unknown }; facts?: Array<{ layer?: unknown }>; backlinks?: Array<{ ref?: unknown }> };
    const { layer, title, projectId } = a.page ?? {};
    if ((layer !== "space" && layer !== "project") || !Array.isArray(a.facts) || !Array.isArray(a.backlinks)) return undefined;
    // with no project that access knows, the title counts as private words
    return { ...(layer === "project" ? { page: { title, projectId } } : {}), facts: a.facts.filter((f) => f.layer !== "space"), backlinks: a.backlinks.map((b) => ({ ...b, id: b.ref })) };
  },
};
