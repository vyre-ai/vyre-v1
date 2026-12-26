// What an agent's answer says was made: "I created the Garden project", "Scout is now a member of Garden". Only plain statements of something finished count. A sentence that can be read another way (a question, a plan, a
// refusal, another product) says nothing here, for a false alarm makes the agent do a thing twice.

export type Claim =
  | { kind: "project" | "agent"; name: string }
  /** `project` null: "it", with no project made in the same answer. */
  | { kind: "member"; name: string; project: string };

/** A name the answer set apart (bold, quotes, code, a link) stands between these. */
const OPEN = "\u27e6";
const SHUT = "\u27e7";
const MOST = 5;
/** A longer line or sentence is no plain statement, and reading it could take long. */
const LONG_LINE = 2000;
const LONG = 300;

export const ELSEWHERE =
  /\b(?:obsidian|cursor|repo|repository|sheet|spreadsheet|desktop|notion|asana|trello|jira|github|gitlab|linear|vercel|netlify|figma|clickup|monday\.com|supabase|firebase|todoist|basecamp|airtable|google|slack|xcode|npm|docker|shopify|wordpress|salesforce|hubspot|zapier)\b/i;
const NOT_SURE =
  /\?|\b(?:not|never|no|nothing|cannot|without|if|once|when|whenever|unless|until|will|would|could|should|can|might|may|must|shall|need|needs|want|wants|going|about to|let me|let's|try|tried|trying|failed|refused|declined|waits?|waiting|pending|approval|approve|draft|proposed|planned|plan to|yesterday|earlier|ago|last|previously|originally|example|e\.g|instead|deleted|removed|renamed|archived|says?|said|template)\b|n['\u2019]t\b|['\u2019]ll\b|['\u2019]d\b/i;

const VERB = "(?:[Cc]reated|[Mm]ade|[Ss]et up|[Aa]dded|[Oo]pened|[Ss]tarted|[Bb]uilt|[Hh]ired)";
const DID = `(?:^|\\b(?:I|[Ww]e)(?:['\\u2019]ve| have)?(?: (?:also|just|now|already|then))* |\\band (?:also |then )?|[:,] )${VERB}`;
const LITTLE = "(?: (?:you|a|an|the|your|our|new|private|shared|empty|and|team))*";
const MARKED = `${OPEN}([^${SHUT}]+)${SHUT}`;
const CAP = "[A-Z0-9][\\w&'\\u2019-]*(?: (?:[A-Z0-9][\\w&'\\u2019-]*|&|of|the)(?![\\w]))*";
/** A name written without marks counts only where it clearly ends. */
const ENDS = "(?=\\s*(?:[.,;:!()]|$)| (?:with|and|for|in|under|as|to|so|from|where)\\b| [-\\u2013\\u2014])";
const NAME = `(?:${MARKED}|(${CAP})${ENDS})`;
const WORD = { project: "[Pp]roject", agent: "(?:[Aa]gent|[Tt]eammate|[Aa]ssistant)" } as const;

const clean = (name: string): string => name.replace(/[.,;:!]+$/, "").trim();

/** The answer without code and quoted lines, its names set apart, in sentences. */
function sentences(reply: string): string[] {
  const set = (all: string, name: string): string =>
    // a whole sentence in bold is a sentence, not a name
    name.length > 80 || /[.!?:]$/.test(name.trim()) || new RegExp(`\\b${VERB}\\b`, "i").test(name) ? ` ${name} ` : `${/^\s/.test(all) ? " " : ""}${OPEN}${name.trim()}${SHUT}`;
  return reply
    .replace(/[\u27e6\u27e7]/g, "")
    .replace(/```[\s\S]*?(?:```|$)/g, "\n")
    .split("\n")
    .filter((l) => l.length <= LONG_LINE && !/^\s*(?:>|\|)/.test(l))
    .map((l) =>
      l
        .replace(/^\s*(?:[-*+\u2022]|\d+[.)]|#{1,6})\s+/, "")
        .replace(/\[([^\]\n]+)\]\([^)\n]*\)/g, "$1")
        .replace(/\*\*["\u201c]?([^*\n]+?)["\u201d]?\*\*/g, set)
        .replace(/`([^`\n]+)`/g, set)
        .replace(/["\u201c]([^"\u201c\u201d\n]+)["\u201d]/g, set)
        .replace(/(?:^|\s)['\u2018]([^'\u2018\u2019\n]+)['\u2019](?=[\s.,;:!)]|$)/g, set),
    )
    .flatMap(split)
    .map((s) => s.replace(/\s+/g, " ").trim())
    .filter((s) => s !== "" && s.length <= LONG);
}

/** One line in sentences; a dot inside a name ends nothing. */
function split(line: string): string[] {
  const out: string[] = [];
  let from = 0;
  let inside = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!;
    if (c === OPEN) inside = true;
    else if (c === SHUT) inside = false;
    else if (!inside && /[.!?]/.test(c) && (i + 1 === line.length || /\s/.test(line[i + 1]!))) {
      out.push(line.slice(from, i + 1));
      from = i + 1;
    }
  }
  out.push(line.slice(from));
  return out;
}

const plain = (s: string): string => s.replace(new RegExp(`${OPEN}[^${SHUT}]*${SHUT}`, "g"), " ");

function made(s: string, kind: "project" | "agent"): string[] {
  const w = WORD[kind];
  const forms = [
    // created a project called "Garden", created the project "Garden"
    new RegExp(`${DID}${LITTLE} ${w}(?:,? (?:called|named|titled)|:)? ${NAME}`, "g"),
    // created the "Garden" project
    new RegExp(`${DID}${LITTLE} ${MARKED} ${w}${ENDS}`, "g"),
    // the "Garden" project is ready
    new RegExp(`(?:^|\\b[Tt]he |\\bnew )${MARKED} ${w} (?:is|has been|was) (?:now )?(?:created|set up|ready|live|made|in place)\\b`, "g"),
    // project created: "Garden"
    new RegExp(`^(?:[Nn]ew )?${w} (?:is )?(?:created|set up|made)\\s*: ${NAME}`, "g"),
  ];
  const open = [new RegExp(`${DID}${LITTLE} (${CAP}) ${w}${ENDS}`, "g"), new RegExp(`(?:^|\\b[Tt]he |\\bnew )(${CAP}) ${w} (?:is|has been|was) (?:now )?(?:created|set up|ready|live|made|in place)\\b`, "g")];
  const names = [...forms, ...open]
    .flatMap((r) => [...s.matchAll(r)])
    .map((m) => m.slice(1).find((g) => g !== undefined) ?? "");
  return names.map((n) => clean(n.replace(/^(?:The|A|An|Your|New) /, "")));
}

/** Who was put on which project. A project is only taken by its name, or as "it" and "the project" when this answer made exactly one. */
function members(s: string, only: string | null): Array<{ name: string; project: string }> {
  const who = `(?:${MARKED}|(${CAP}))`;
  const list = `(${who}(?:(?:, and |, | and )${who})*)`;
  const where = `(?:(?:the )?(?:project )?${MARKED}(?: project)?${ENDS}|(?:the )?(${CAP}) project${ENDS}|(it|the project|the new project)(?=[.,;!)]|$| as\\b| and\\b| with\\b))`;
  const role = "(?: as (?:a |an |the )?(?:project )?(?:lead|member|reviewer|guest))?";
  const did = DID.replace(VERB, "(?:[Aa]dded|[Pp]ut)");
  const forms = [new RegExp(`${did} ${list}${role} (?:to|on) ${where}`, "g"), new RegExp(`(?:^|\\band )${list} (?:is|are|was|were|has been|have been) (?:now )?(?:added to|(?:a |an |the )?(?:member|lead|reviewer|guest)s? (?:of|on)|on) ${where}`, "g")];
  return forms.flatMap((r) =>
    [...s.matchAll(r)].flatMap((m) => {
      const tail = m.slice(-3);
      const project = tail[0] ?? tail[1] ?? (tail[2] !== undefined ? only : null);
      if (project === null) return [];
      return [...m[1]!.matchAll(new RegExp(who, "g"))].map((n) => ({ name: clean(n[1] ?? n[2] ?? ""), project: clean(project) }));
    }),
  );
}

export function claimsIn(reply: string): Claim[] {
  const said = sentences(reply).filter((s) => !NOT_SURE.test(plain(s)) && !ELSEWHERE.test(plain(s)));
  const out: Claim[] = [];
  const seen = new Set<string>();
  const add = (c: Claim): void => {
    const k = JSON.stringify(c).toLowerCase();
    if (c.name === "" || seen.has(k) || out.length >= MOST) return;
    seen.add(k);
    out.push(c);
  };
  for (const s of said) for (const kind of ["project", "agent"] as const) for (const name of made(s, kind)) add({ kind, name });
  const projects = [...new Set(out.filter((c) => c.kind === "project").map((c) => c.name))];
  const only = projects.length === 1 ? projects[0]! : null;
  for (const s of said) for (const m of members(s, only)) add({ kind: "member", ...m });
  return out;
}
