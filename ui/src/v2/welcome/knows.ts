// "Here is what I understood": the newest chats are read once on the person's own AI (sessions.learn), and what it says stands here to be corrected or left out. Only what the person says yes to is kept in their Memory.
// A person who had no chats said what they do instead: their own words stand here and nothing is read.
import { esc } from "../esc.ts";
import type { Call, Step } from "./types.ts";

const LINE_MS = 900;
const LINES = 40;

const rec = (v: unknown): Record<string, unknown> => (v && typeof v === "object" ? (v as Record<string, unknown>) : {});
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/** Only a sentence about "I" can be turned round. "We roof houses" or "Marketing for a law firm" stays in the person's own words. */
const aboutI = (said: string): boolean => /^I\b/i.test(said.trim());
/** Said back to the person: "I run my studio" is "You run your studio". Braces mark what can be typed over, so none of theirs may stay. */
export function you(said: string): string {
  const s = said.replace(/[{}]/g, "").trim().replace(/\bI[\u2019\x27]m\b/gi, "you\u2019re").replace(/\bI am\b/gi, "you are").replace(/\bI\b/g, "you").replace(/\bmy\b/gi, "your").replace(/[.!]+$/, "");
  return s.replace(/(^|[.!?]\s+)you/gi, "$1You");
}
/** Kept as the person would say it. In their Memory an agent reads it, and to an agent "you" is the agent. */
export function mine(line: string): string {
  const s = line.replace(/\byou are\b/gi, "I am").replace(/\byou[\u2019\x27]re\b/gi, "I\u2019m").replace(/\byourself\b/gi, "myself").replace(/\byours\b/gi, "mine").replace(/\byour\b/gi, "my")
    .replace(/(^|[.,;:]\s+|\b(?:and|but|or|that|when|what|where|which|how|why|because|if|while|as|things|work|way)\s+)you\b/gi, "$1I").replace(/\byou\b/gi, "me");
  return s ? s[0]!.toUpperCase() + s.slice(1) : "";
}

const fixable = (line: string): string =>
  esc(line).replace(/\{([^{}]+)\}/g, `<span contenteditable="plaintext-only" spellcheck="false" role="textbox" aria-label="Fix this">$1</span>`).replace(/[{}]/g, "");
const named = (names: readonly string[]): string => (names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)!}` : (names[0] ?? ""));
const words = (el: Element): string => (el.textContent ?? "").replace(/\s+/g, " ").trim();

interface Known {
  about: string[];
  work: { name: string; chats: string[] }[];
  read: number;
}
async function learn(call: Call): Promise<Known> {
  const k = rec(await call("sessions.learn", {}));
  return { about: list(k["about"]).map(str).filter(Boolean), work: list(k["work"]).map((w) => ({ name: str(rec(w)["name"]), chats: list(rec(w)["chats"]).map((x) => str(rec(x)["conversationId"])) })).filter((w) => w.name), read: Number(k["read"]) || 0 };
}

/** `chatsIn` settles when the newest chats are in: read before that, the answer would be about the first few only. */
export const knowsStep = (chatsIn: () => Promise<unknown>): Step => ({
  key: "knows",
  open(c) {
    const told = c.facts.apps?.length ? "" : (c.facts.about ?? "").trim();
    const own = !!told && !aboutI(told);
    const off = new Set<string>(), tried = new Set<string>(c.facts.saving), kept = new Set<string>();
    let known: Known["work"] = [];
    let busy = false;
    const under = (html: string): void => {
      c.under.innerHTML = html; // standard-ok: every caller escapes what is not ours
    };
    const q = <T extends HTMLElement>(s: string): T | null => c.under.querySelector<T>(s);

    function show(k: Known): void {
      known = k.work;
      c.who("awake", told ? undefined : "pop");
      if (told) c.head("Got it.", "I\u2019ll learn the rest as we work.");
      else c.head("Here is what I understood.", "Fix what is wrong.");
      const work = k.work.map(({ name: n }) => `<button type="button" aria-pressed="true" title="Leave out" data-w="${esc(n)}">${esc(n)}</button>`);
      const lines = [...k.about.map((a) => `<p data-line>${fixable(a)}</p>`), ...(work.length ? [`<p>You are working on ${named(work)}.</p>`] : [])];
      const from = told ? "From what you told me." : k.read === 1 ? "From the first words of your newest chat." : `From the first words of your ${k.read} newest chats.`;
      under(
        `<div class="kn">${lines.join("")}</div><p class="src">${from} Kept in Memory, only you see it.</p><p class="hint" role="alert" hidden></p>` +
          `<div class="act"><button type="button" class="go" data-a="yes">That\u2019s me</button>${c.canBack ? `<button type="button" class="lk" data-a="back">Go back</button>` : ""}</div>`,
      );
      c.under.querySelectorAll<HTMLElement>(".kn p").forEach((p, i) => p.style.setProperty("--i", String(i)));
    }

    function failed(why = ""): void {
      c.who("awake");
      c.head("I could not read them just now.");
      under(`<p class="kn-why" role="alert">${why ? `${esc(why)}<br>` : ""}<button type="button" class="lk" data-a="again">Try again</button> &nbsp;or&nbsp; <button type="button" class="lk" data-a="without">go on without</button></p>`);
    }

    /** While it reads, the names of the chats go by. They are only there to look at: without them the page waits all the same. */
    async function passing(call: Call): Promise<void> {
      const names = list(rec(await call("sessions.list", { limit: LINES }).catch(() => null))["sessions"]).map((s) => str(rec(s)["title"])).filter(Boolean);
      const next = (i: number): void => {
        const now = q(".now");
        if (!now || !names.length) return;
        now.innerHTML = `<b>${esc(names[i % names.length])}</b>`; // standard-ok: escaped
        c.after(LINE_MS, () => next(i + 1));
      };
      if (!c.signal.aborted) next(0);
    }

    async function read(): Promise<void> {
      const call = c.call;
      c.who("thinking");
      c.head("Getting to know you.");
      under(`<div class="now" aria-hidden="true"></div><p class="kn-why" role="status">Your own AI account reads the first words of your newest chats. Anything that looks like a key or password is cut out first.</p>`);
      try {
        if (!call) throw new Error("There is no account yet.");
        const came = rec(await chatsIn());
        if (c.signal.aborted) return;
        void passing(call);
        const k = await learn(call);
        if (c.signal.aborted) return;
        if (k.about.length || k.work.length) show(k);
        else if (k.read === 0 && !came["failed"]) c.done(); // there was nothing to read
        else failed();
      } catch (e) {
        if (c.signal.aborted) return;
        const { code, details } = e as { code?: unknown; details?: { reason?: unknown } };
        if (details?.reason === "spend_paused") failed("All AI is paused in this Space.");
        else if (code !== "validation.precondition_failed") failed(); // the page says it, with a way on
        else if (c.facts.awake && details?.reason === "no_account") failed("Your AI account can not be used right now. Look at it in Settings.");
        else c.done(); // no AI account yet, or a company, where old chats never are
      }
    }

    /** Keeps these lines. After a save that failed the person may have changed or wiped one that was kept, or whose answer was lost: that one goes. */
    async function keep(call: Call, lines: readonly string[]): Promise<void> {
      // kept with the person's place before the first line: a reload in the middle must not leave an old line beside a corrected one
      if (!(await c.set({ saving: [...new Set([...tried, ...lines])] }))) throw new Error("The place was not kept.");
      const gone = [...tried].filter((t) => !lines.includes(t));
      if (gone.length) {
        const there = list(rec(await call("memory.profile.get", {}))["private"]).map(rec);
        const factIds = there.filter((f) => gone.includes(str(f["text"]))).map((f) => str(f["factId"]));
        if (factIds.length) await call("memory.forget", { factIds });
        for (const t of gone) if (tried.delete(t)) kept.delete(t);
      }
      for (const text of lines) {
        if (kept.has(text)) continue; // pressed again after one of them was not saved
        tried.add(text);
        await call("memory.profile.add", { text, to: "private" });
        kept.add(text);
      }
    }

    async function yes(): Promise<void> {
      const call = c.call, go = q<HTMLButtonElement>("[data-a=yes]"), hint = q(".hint");
      if (busy || !go || !hint) return;
      busy = true;
      go.disabled = true;
      hint.hidden = true;
      const work = Array.from(c.under.querySelectorAll<HTMLElement>("[data-w]")).map((b) => b.dataset["w"]!).filter((n) => !off.has(n));
      // a part that was wiped out leaves no sentence worth keeping
      const about = Array.from(c.under.querySelectorAll("[data-line]")).filter((p) => Array.from(p.querySelectorAll("[contenteditable]")).every((s) => words(s))).map((p) => (own ? words(p) : mine(words(p))));
      try {
        if (!call) throw new Error("There is no account yet.");
        await keep(call, [...about, ...(work.length ? [`I am working on ${named(work)}.`] : [])]);
        const conversationIds = known.filter((w) => off.has(w.name)).flatMap((w) => w.chats);
        if (conversationIds.length) await call("sessions.settle_work", { conversationIds }); // left out here: Home does not offer it again
        c.done({ work, saving: [] });
      } catch (e) {
        busy = false;
        go.disabled = false;
        hint.textContent = (e as { code?: unknown }).code === "network" ? "Couldn\u2019t reach Vyre. Try again." : "That was not saved. Try again.";
        hint.hidden = false;
      }
    }

    c.under.addEventListener("click", (e) => {
      const b = (e.target as Element).closest<HTMLElement>("button");
      const w = b?.dataset["w"], a = b?.dataset["a"];
      if (!b || busy) return;
      if (w !== undefined) {
        if (!off.delete(w)) off.add(w);
        b.setAttribute("aria-pressed", String(!off.has(w)));
        b.title = off.has(w) ? "Put back" : "Leave out";
      } else if (a === "yes") void yes();
      else if (a === "back") c.back();
      else if (a === "again") void read();
      else if (a === "without") c.later();
    }, { signal: c.signal });
    c.under.addEventListener("keydown", (e) => {
      const t = e.target as HTMLElement;
      if (e.key !== "Enter" || e.isComposing || !t.isContentEditable) return;
      e.preventDefault(); // one line stays one line
      t.blur();
    }, { signal: c.signal });

    if (told) show({ about: [own ? `{${told.replace(/[{}]/g, "")}}${/[.!?]$/.test(told) ? "" : "."}` : `{${you(told)}}.`], work: [], read: 0 });
    else void read();
  },
});
