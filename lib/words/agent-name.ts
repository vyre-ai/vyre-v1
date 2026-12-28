// One way to name an agent that works for a person (lead, 12 Nov 2026: "Maya's Assistant", never "Maya Lin (Agent)"). Every place that prints such a name, the server's directory and the
// app's credits alike, comes through here, so the words never drift. A person's Assistant is "<First>’s Assistant", the same name the agents module gives it when it is made (agents/crud
// assistantNames). An outside agent a person connected (Claude Code, Codex) is credited to its person, "Maya Lin (Agent)": it is not their Assistant, and its own name stays private.

/** "Maya’s", "James’": the possessive the agents module names an Assistant with. */
export const possessive = (name: string): string => (/s$/i.test(name) ? `${name}’` : `${name}’s`);

/** A person's Assistant, by its person's name: "Maya Lin" gives "Maya’s Assistant". No name gives "Assistant". */
export function assistantName(personName: string): string {
  const first = personName.trim().split(/\s+/)[0] ?? "";
  return first === "" ? "Assistant" : `${possessive(first.charAt(0).toUpperCase() + first.slice(1))} Assistant`;
}

/** An agent named by the person it works for: their Assistant as "Maya’s Assistant", any other agent of theirs as "Maya Lin (Agent)". */
export function agentOfName(personName: string, kind: "assistant" | "outside"): string {
  return kind === "assistant" ? assistantName(personName) : `${personName} (Agent)`;
}

/** Does this name already say whose agent it is ("Maya’s Assistant", "Maya Lin (Agent)")? Then nothing more is added to it. */
export const namesItsPerson = (name: string): boolean =>
  / \(Agent\)$/.test(name) || /[’']s? Assistant$/.test(name) || name === "Assistant";

/** A line that marks an agent ("Edited by Dex (Agent)"), without marking one twice ("Maya’s Assistant", never "Maya’s Assistant (Agent)"). */
export const markedAgent = (name: string): string => (namesItsPerson(name) ? name : `${name} (Agent)`);

/**
 * An agent that acted for a person, as every credit says it (lead, 12 Nov: one name everywhere). The reader's directory already names it: someone else's Assistant "Maya’s Assistant", their
 * outside agent "Maya Lin (Agent)", the reader's own agents by their own names. Only an agent the directory does not know is named here, from its person.
 */
export function agentForPerson(
  agentId: string,
  personId: string,
  o: { nameOf(id: string): string; known(id: string): boolean; assistant?: boolean },
): string {
  return o.known(agentId)
    ? o.nameOf(agentId)
    : agentOfName(o.nameOf(personId), o.assistant === true ? "assistant" : "outside");
}

/** A name the server gave someone else's agent, which already says whose it is ("Maya’s Assistant", "Maya Lin (Agent)"); a bare "Assistant" is the reader's own word for their own, never this. */
export const creditedName = (name: string): boolean => / \(Agent\)$/.test(name) || /[’']s? Assistant$/.test(name);

/** A name cut to fit, between words, never inside one. Empty when even the first word does not fit: the caller has another name ready. */
export function shortName(raw: string, max: number): string {
  let out = "";
  for (const w of raw.trim().split(/\s+/)) {
    const next = out === "" ? w : `${out} ${w}`;
    if (next.length > max) break;
    out = next;
  }
  return out.replace(/[,;:.\-]+$/, "");
}

/**
 * What a job is called, by the words that describe it. The first that fits wins, so the narrower jobs come first. A word has to name the job itself: nearly any
 * job writes, reports or keeps a contract along the way, and that does not make it a writer, an analyst or a lawyer.
 */
const JOBS: ReadonlyArray<readonly [RegExp, string]> = [
  [/book-?keep|transaction|reconcil|ledger|invoic|expense/, "Bookkeeper"],
  [/youtube|video|podcast/, "Producer"],
  [/website|web ?site|web page/, "Webmaster"],
  [/develop|\bcode\b|engineer|\bbugs?\b/, "Developer"],
  [/marketing|social media|campaign|\bseo\b/, "Marketer"],
  [/design|\blogo|\bbrand/, "Designer"],
  [/landlord|\btenants?\b|\btenanc|\blettings?\b|\brent(al|ed)? (flat|home|house|propert|apartment|unit)|\b(my|our) flats\b/, "Rent helper"],
  [/customers?\b|help ?desk|support (desk|inbox|queue|tickets?|requests?)/, "Support"],
  [/\bsales\b|prospect|\bleads\b/, "Sales"],
  [/research|investigat/, "Researcher"],
  [/recruit|hiring|candidate/, "Recruiter"],
  [/\blegal\b|lawyer|\bcontracts?\b/, "Paralegal"],
  [/\bwriter\b|(copy|ghost|content)-?writ|\bblog|newsletter|\bwrit(e|es|ing) (\w+ ){0,2}(posts?|articles?|copy|content|stories)\b|\bhelps? (me |us )?(with )?((my|our) )?writing\b/, "Writer"],
  [/calendar|schedul|meetings?\b/, "Scheduler"],
  [/\banaly|\bdata\b|\breporting\b|\b(daily|weekly|monthly|quarterly) reports?\b/, "Analyst"],
];
/** A short name to offer for a new teammate: the job's word, else the drafted role when it is short enough to be a name, else nothing. Never one already in use, and never a given name of ours. */
export function suggestName(about: string, taken: readonly string[], role = ""): string {
  const held = new Set(taken.map((n) => n.trim().toLowerCase()));
  const free = (n: string): boolean => !held.has(n.toLowerCase());
  const job = JOBS.find(([re]) => re.test(about.toLowerCase()))?.[1];
  const found = job ? [job, `${job} 2`, `${job} 3`].find(free) : undefined;
  if (found) return found;
  const own = role.trim();
  // a line that says what the agent does ("Waters plants") is not something to call it
  // "Sales rep" and "Press officer" begin with an s too, so a line that ends in a job title is kept
  const does = /^[a-z]+s /i.test(own) && !/ (rep|editor|officer|manager|lead|clerk|chief|head|agent|assistant|writer|helper|coach|planner|buyer|keeper|admin|analyst|adviser|advisor|desk)$/i.test(own);
  return own && !does && own.length <= 14 && free(own) ? own.charAt(0).toUpperCase() + own.slice(1) : "";
}

// "a developer named Rio", "call it Rio", "someone called 'Night Desk'": the words that say a name is coming, then the name.
const NAMING = String.raw`\b(?:[Nn]amed|[Cc]alled|[Nn]ame (?:is|it|them|her|him)|[Cc]all (?:it|them|her|him))\s+`;
const QUOTED = new RegExp(NAMING + String.raw`["“‘']([^"”’']{1,40})["”’']`, "u");
const CAPITALS = new RegExp(NAMING + String.raw`(\p{Lu}[\p{L}\p{N}’'-]*(?:\s+\p{Lu}[\p{L}\p{N}’'-]*)*)`, "u");
// typed without a capital, a word is a name only where no other reading is left: "named rio", never "named ranges in" or "cold called leads"
const SMALL = /\b(?:named|name (?:is|it|them|her|him)|call (?:it|them|her|him)|(?:a|an|someone) (?:\w+ )?called)\s+(\p{Ll}[\p{L}\p{N}’'-]*)(?=\s*(?:$|[.,;:!?]|(?:who|to|that|for|and)\b))/u;

/** The name a person wrote in their description ("a developer named Rio" gives "Rio"), or "". It beats any name we would offer. */
export function namedIn(about: string): string {
  const found = (QUOTED.exec(about) ?? CAPITALS.exec(about) ?? SMALL.exec(about))?.[1]?.trim() ?? "";
  return found.charAt(0).toUpperCase() + found.slice(1);
}

/** Is this name a description that was cut into a name ("Use for recording transactions, reconciling accounts and kee")? */
export function looksLikeDescription(name: string, about: string): boolean {
  const n = name.trim().toLowerCase();
  return n.length > 20 && n.includes(" ") && about.trim().toLowerCase().startsWith(n);
}
