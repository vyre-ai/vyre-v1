// The one beginning of an empty Home, on the computer and on the phone: what Vyre does for you, and three things to press.
// Pure markup. Each press is data-b "start" (their own words go to their Assistant), "agent" or "goal" (both start the sentence in the box, the Assistant takes it from there) or "files".
// Once there is an agent but still no project, the agents are named here and the next step is a goal.
const STARTS: Record<string, string> = { agent: "Make an agent that ", goal: "Set a goal to " };
/* in front of words the person already wrote: "Make an agent to answer every reply", never "that Answer" */
const FRONTS: Record<string, string> = { agent: "Make an agent to ", goal: "Set a goal to " };

/** What the box holds after "agent" or "goal" is pressed: the other beginning is swapped, and words the person wrote stay, behind it. */
export function startInBox(way: string, now: string): string {
  const front = FRONTS[way];
  if (!front) return now;
  const own = [...Object.values(FRONTS), ...Object.values(STARTS)].reduce((t, s) => (t.startsWith(s.trim()) ? t.slice(s.trim().length) : t), now.trim()).trim();
  if (!own) return STARTS[way]!;
  /* "Answer" goes on in small letters; "Larkin" and "I" keep their capitals */
  return front + (/^[A-Z][a-z]/.test(own) ? own[0]!.toLowerCase() + own.slice(1) : own);
}

/** An agent the company has made: what Home says of it, and the face the screen draws. */
export interface Made {
  id: string;
  name: string;
  status: string;
  /** false when somebody else made it */
  mine?: boolean;
  /** the person own assistant: named only when no made agent is theirs, never listed */
  assistant?: boolean;
  face: string;
}

/** A person who has no agent of their own yet: their Assistant by name, and what they said they do, in their own words. */
export interface Hello {
  name: string;
  said: string;
}

/** What the one press sends: their words, and the question. */
export const askOf = (h: Hello): string => `${h.said.replace(/[.\s]+$/, "")}. Where should we start?`;

const esc = (s: string): string => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const doing = (a: Made, noAi: boolean): string => (noAi ? `${a.name} is asleep. It needs an AI account.` : a.status === "working" ? `${a.name} is working.` : a.status === "paused" ? `${a.name} is paused.` : `${a.name} is ready. Tell ${a.name} what to do.`);
const SHOWN = 3;

export function beginHtml(attr: "data-act" | "data-a", all: readonly Made[] = [], noAi = false, hello?: Hello): string {
  const press = (k: string, t: string): string => `<button type="button" ${attr}="begin" data-b="${k}">${t}</button>`;
  const agent = press("agent", "Make an agent that\u2026");
  const goal = press("goal", "Set a goal");
  const files = press("files", "Bring in your files");
  /* nothing to ask before there is an AI account to answer, and once they made agents those are named instead */
  const made = all.filter((a) => !a.assistant);
  /* a shared agent somebody else made is not theirs: then their own assistant is the one named */
  const theirs = made.filter((a) => a.mine !== false);
  const own = theirs.length || !made.length ? theirs : all.filter((a) => a.assistant);
  const met = !made.length && !noAi ? hello : undefined;
  const head = met
    ? `${esc(met.name)} is ready. <span>You said: \u201c${esc(met.said)}\u201d</span>`
    : !own.length
    ? "Tell Vyre what you want done. <span>Your agents do the work, and ask you first when it matters.</span>"
    : `Now give ${own.length === 1 ? esc(own[0]!.name) : "your agents"} a goal. <span>Say what should be true, and by when. You are asked first when it matters.</span>`;
  const who = made.slice(0, SHOWN).map((a) => `<button type="button" class="v2-begin-who" ${attr}="begin" data-b="meet" data-id="${esc(a.id)}">${a.face}<span><b>${esc(a.name)}</b><span>${esc(doing(a, noAi))}</span></span></button>`).join("");
  const more = made.length > SHOWN ? press("team", `All ${made.length} agents`) : "";
  const ways = made.length ? goal + agent + files : agent + goal + files;
  const first = met ? `<div>${press("start", `Ask ${esc(met.name)} where to start`)}</div>` : "";
  return `<section class="v2-begin" aria-label="Start here"><h1>${head}</h1>${first}${who ? `<div class="v2-begin-made">${who}${more}</div>` : ""}<div>${ways}</div></section>`;
}
