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

/** What a job is called, by the words that describe it. The first that fits wins, so the narrower jobs come first. */
const JOBS: ReadonlyArray<readonly [RegExp, string]> = [
  [/book-?keep|transaction|reconcil|ledger|invoic|expense/, "Bookkeeper"],
  [/youtube|video|podcast/, "Producer"],
  [/website|web ?site|web page/, "Webmaster"],
  [/develop|\bcode\b|engineer|\bbugs?\b/, "Developer"],
  [/support|customers?\b|tickets?\b|help ?desk/, "Support"],
  [/\bsales\b|prospect|\bleads\b/, "Sales"],
  [/marketing|social media|campaign|\bseo\b/, "Marketer"],
  [/design|\blogo|\bbrand/, "Designer"],
  [/research|investigat/, "Researcher"],
  [/recruit|hiring|candidate/, "Recruiter"],
  [/legal|contract|lawyer/, "Paralegal"],
  [/write|writing|\bblog|\bcontent\b|\bcopy\b/, "Writer"],
  [/calendar|schedul|meetings?\b/, "Scheduler"],
  [/report|\bdata\b|analy/, "Analyst"],
];
const SPARE = ["Nova", "Juniper", "Maple", "Lark", "Kestrel"];

/** A short name to offer for a new teammate, from what was said about the job: the job's word, else a given name. Never one already in use. */
export function suggestName(about: string, taken: readonly string[]): string {
  const held = new Set(taken.map((n) => n.trim().toLowerCase()));
  const job = JOBS.find(([re]) => re.test(about.toLowerCase()))?.[1];
  const tries = job ? [job, `${job} 2`, `${job} 3`] : [];
  return [...tries, ...SPARE].find((n) => !held.has(n.toLowerCase())) ?? "";
}

/** Is this name a description that was cut into a name ("Use for recording transactions, reconciling accounts and kee")? */
export function looksLikeDescription(name: string, about: string): boolean {
  const n = name.trim().toLowerCase();
  return n.length > 20 && n.includes(" ") && about.trim().toLowerCase().startsWith(n);
}
