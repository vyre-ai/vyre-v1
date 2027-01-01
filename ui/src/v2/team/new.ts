// New agent: "Who is joining?", then one page to name them and add them. Ported from the approved prototype; everything shown comes from agents.draft and the team list.
import { faceSeed, newFace, recipeOf } from "../../../../lib/faces.ts";
import { namedIn, suggestName } from "../../../../lib/words/agent-name.ts";
import { esc, setText } from "../esc.ts";
import { COLOURS } from "../faces/shapes.ts";
import { bigFace, face } from "./face.ts";
import type { SurfaceCtx } from "../surface.ts";
import { nameFor } from "./live.ts";
import { keptThing } from "../kept-words.ts";
import { readModels } from "./model.ts";
import { modelLabels } from "./profile.ts";
import type { Draft, Member, Model, NewAgent } from "./queries.ts";
import { HUES } from "./self.ts";

export interface Child {
  say(text: string): boolean;
  hint(): string;
  unmount(): void;
}

const EXAMPLES = ["A developer to support the dev team", "Someone to manage our website", "Someone to run our YouTube channel with marketing", "A bookkeeper"];
const MAX_NAME = 14;

interface Person {
  name: string;
  role: string;
  team: string;
  /** the colour a person picked; "" leaves it to the team or the name */
  colour: string;
  /** the name the face was drawn from when the page opened, so typing another name does not change the face */
  seed: string;
  instructions: string;
  onlyMe: boolean;
  /** the model picked; "" is the usual one */
  model: string;
  drafted: boolean;
  /** the sentence they were described with, for Back */
  said: string;
  similar: Draft["similar"];
  /** one per new agent, sent again on a retry */
  key: string;
}

const cap = (t: string): string => t.charAt(0).toUpperCase() + t.slice(1);
const listed = (a: readonly string[]): string => (a.length < 2 ? (a[0] ?? "") : `${a.slice(0, -1).join(", ")} and ${a[a.length - 1]}`);
const teamKey = (t: string): string => t.trim().toLowerCase();
const TOO_OLD = "Your Space runs an older Vyre that cannot do this yet. Update the Space, then try again.";
export const sentenceOf = (e: unknown): string => {
  // an app newer than its server asks for something the server does not have
  if ((e as { code?: unknown } | null)?.code === "validation.unknown_capability") return TOO_OLD;
  const s = (e as { sentence?: unknown } | null)?.sentence;
  return typeof s === "string" && s ? s : "That did not work. Try again.";
};
const newKey = (now: number): string => `agent.${now.toString(36)}.${Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, "0")).join("")}`;

/** The face the new agent is made with: in the team colour, or one nobody wears yet (as modules/agents/handlers/team.ts faceFor picks it). */
function faceOf(x: Person, members: readonly Member[]): string {
  let colour: string | undefined = x.colour || undefined;
  if (!colour && x.team) {
    const mate = members.find((m) => m.team !== undefined && teamKey(m.team) === teamKey(x.team));
    const worn = new Set(members.filter((m) => m.team !== undefined).map((m) => recipeOf(m.face).colour));
    const taken = new Set(members.map((m) => recipeOf(m.face).colour));
    colour = mate ? recipeOf(mate.face).colour : (HUES.find((h) => !taken.has(h)) ?? HUES.find((h) => !worn.has(h)));
  }
  return faceSeed(newFace(x.seed, members.map((m) => m.face), colour));
}

export function mountNew(box: HTMLElement, ctx: SurfaceCtx, o: { members: readonly Member[]; made(id: string, name: string): void; join(): void; from?: string }): Child {
  const ac = new AbortController();
  let gone = false;
  // where the person was with this new agent, so leaving the page or a reload loses nothing
  const unsent = keptThing<{ step: 1 | 2; x: Person | null; kept: string }>("new-agent");
  const was = unsent.get();
  let step: 1 | 2 = was?.step ?? 1;
  let x: Person | null = was?.x ?? null;
  let busy = false;
  let error = "";
  /** the Space refused the add, so the button offers it again */
  let failed = false;
  /** the sentence being read, or the one a failed draft left behind */
  let kept = was?.kept ?? "";
  let menu: "team" | "share" | "model" | null = null;
  /** the chat this agent is made from, or "" for one described in a sentence */
  const from = o.from ?? "";
  /** read when the list is first opened */
  let models: Model[] | "failed" | undefined;

  const q = <T extends HTMLElement>(sel: string): T | null => box.querySelector<T>(sel);
  const shownName = (p: Person): string => p.name || "New agent";
  /** a job that already starts with the name ("A developer to support the dev team") is said once */
  const jobIsName = (p: Person): boolean => (p.role.trim().toLowerCase().replace(/^(a|an|the) /, "") + " ").startsWith(shownName(p).toLowerCase() + " ");
  const addLabel = (p: Person): string => (failed ? "Try again" : p.name ? `Add ${p.name}` : "Add");
  const alert = (): string => `<p class="err" role="alert"${error ? "" : " hidden"}>${esc(error)}</p>`;

  function showError(text: string): void {
    error = text;
    const at = q(".err");
    if (!at) return;
    setText(at, text);
    at.hidden = !text;
  }

  /** Before the page of an agent made from a chat: the chat is being read, or could not be. */
  function reading(): string {
    const retry = error ? `<button class="b1" data-a="retry">Try again</button>` : "";
    const wait = error ? "" : `<p class="qt" role="status">Reading that chat.</p>`;
    return `<div class="nw0"><span class="slp">${face("new", 104, "resting")}</span><h1 class="say2">Make this an agent.</h1>${alert()}${retry}${wait}</div>`;
  }

  async function readChat(): Promise<void> {
    if (busy) return;
    busy = true;
    error = "";
    draw();
    try {
      const d = await ctx.data.act("team.draft_from", { threadId: from }) as { role?: string; instructions?: string; drafted: boolean };
      if (gone) return;
      const role = d.role ?? "";
      const name = role ? suggestName(role, o.members.map((m) => m.name), role) : "";
      x = { seed: "", name, role, team: "", colour: "", instructions: d.instructions ?? "", onlyMe: true, model: "", drafted: d.drafted, similar: [], said: "", key: newKey(ctx.now()) };
      x.seed = nameFor(x);
      busy = false;
      go(2);
    } catch (e) {
      if (gone) return;
      busy = false;
      error = sentenceOf(e);
      draw('[data-a="retry"]');
    }
  }

  /** What the agent takes over, in a box that keeps its lines. */
  function takeover(p: Person): string {
    const unread = p.drafted ? "Read it over and correct what is wrong." : "No AI could read that chat, so write it here.";
    return `<p class="bt">What it takes over</p><p class="ds">${unread}</p><textarea class="tk" rows="14" maxlength="20000" aria-label="What it takes over" placeholder="How it works, what broke before, your rules.">${esc(p.instructions)}</textarea>`;
  }

  function first(): string {
    // the bar is where they are described; on a phone and beside a chat there is none over this page, so it has a box of its own
    const form = `<form class="nf ph"><input class="need nm3" value="${esc(kept)}" placeholder="A new hire who..." aria-label="Who is joining" enterkeyhint="send" autocomplete="off">${error || busy ? "" : `<button class="b1">Next</button>`}</form>`;
    const asked = (error || busy) && kept ? `<blockquote class="qte">${esc(kept)}</blockquote>` : "";
    const retry = error ? `<button class="b1" data-a="retry">Try again</button>` : "";
    return `<div class="nw0"><span class="slp">${face("new", 104, "resting")}</span><h1 class="say2">Who is joining? <span>Describe them like a new hire.</span></h1>${form}${asked}${alert()}${retry}${busy ? `<p class="qt" role="status">Reading that.</p>` : ""}<p class="bt">For example</p><div class="hnd">${EXAMPLES.map((a) => `<button data-a="idea" data-t="${esc(a)}"><b>${esc(a)}</b></button>`).join("")}</div><p class="qt">Already have one in Claude Code or Codex? <button class="lk" data-a="conn">Bring it here</button></p></div>`;
  }

  function colourLine(p: Person): string {
    const colour = recipeOf(faceOf(p, o.members)).colour;
    const same = o.members.filter((m) => recipeOf(m.face).colour === colour).map((m) => m.name).slice(0, 3);
    const team = p.team ? `the ${p.team} team` : "";
    const mate = p.team !== "" && o.members.some((m) => m.team !== undefined && teamKey(m.team) === teamKey(p.team) && recipeOf(m.face).colour === colour);
    if (mate) return `The colour of ${team}${same.length ? `, like ${listed(same)}` : ""}.`;
    if (same.length) return `Same colour as ${listed(same)}.`;
    return team ? `The next agent on ${team} starts with this colour.` : "Nobody else has this colour yet.";
  }

  function swatches(p: Person): string {
    const worn = recipeOf(faceOf(p, o.members)).colour;
    const dot = (h: string): string => `<button data-a="hue" data-v="${h}" aria-pressed="${h === worn}" title="${cap(h)}" aria-label="${cap(h)}"><i style="background:${COLOURS[h]?.body ?? ""}"></i></button>`;
    return `<div class="pks co">${HUES.map(dot).join("")}</div>`;
  }

  const similar = (p: Person): string => (p.similar.length ? `<p class="similar ds">Someone like this is already here: ${esc(listed(p.similar.map((s) => s.name)))}.</p>` : "");

  const word = (k: "team" | "share" | "model", text: string): string => `<button class="w" data-a="menu" data-k="${k}" aria-haspopup="true" aria-expanded="${menu === k}">${esc(text)}</button>`;
  const choice = (k: string, v: string, title: string, sub: string, on: boolean): string =>
    `<button data-a="pick" data-k="${k}" data-v="${esc(v)}" class="${on ? "on" : ""}" aria-pressed="${on}"><span><b>${esc(title)}</b>${sub ? `<i>${esc(sub)}</i>` : ""}</span></button>`;

  const modelWord = (p: Person): string => {
    const at = models && models !== "failed" ? models.findIndex((m) => m.id === p.model) : -1;
    return at < 0 || !models || models === "failed" ? "the usual model" : modelLabels(models)[at]!;
  };

  function modelRows(p: Person): string {
    const say = (text: string): string => `<p class="who">${text}</p>`;
    const usual = choice("model", "", "The usual model", "", !p.model);
    if (models === "failed") return usual + say("The models could not be read.");
    if (!models) return usual + say("Looking for models.");
    const names = modelLabels(models);
    return usual + models.map((m, i) => choice("model", m.id, names[i]!, "", p.model === m.id)).join("");
  }

  /** The list opens at once and fills when it is read. A read that failed is tried again on the next press. */
  async function listModels(): Promise<void> {
    if (models && models !== "failed") return;
    models = undefined;
    const got = await readModels(ctx.data, "");
    if (gone) return;
    models = got;
    if (menu === "model") draw(".mn button");
  }

  function menuRows(p: Person): string {
    if (menu === "model") return modelRows(p);
    if (menu === "share") return choice("share", "all", "Everyone here", "Each person keeps their own access and private notes", !p.onlyMe) + choice("share", "me", "Only you", "Nobody else sees this agent", p.onlyMe);
    const teams = [...new Set([...o.members.map((m) => m.team ?? ""), p.team].filter(Boolean))];
    return teams.map((t) => choice("team", t, t, "", p.team === t)).join("") + choice("team", "", "No team", "", !p.team);
  }

  /** The one page after the sentence: who they are, the button, then what can be changed. */
  function page(p: Person): string {
    const ed = (k: "role" | "instructions", label: string, cls: string): string =>
      `<span class="ed${cls}" contenteditable="plaintext-only" spellcheck="false" data-e="${k}" role="textbox" aria-label="${label}">${esc(p[k])}</span>`;
    const inst = p.instructions && !from ? `<p class="bt">Instructions</p><div><p>${ed("instructions", "Instructions", "")}</p></div>` : "";
    const field = `<input class="nm2" value="${esc(p.name)}" maxlength="${MAX_NAME}" placeholder="Name" aria-label="Name" spellcheck="false" autocomplete="off" enterkeyhint="done"${busy ? " readonly" : ""}>`;
    const acts = `<div class="acts go"><button class="b1" data-a="add"${busy ? " disabled" : ""}>${esc(addLabel(p))}</button>${from ? "" : `<button class="lk sm" data-a="again">Back</button>`}</div>`;
    const job = from
      ? `<input class="nm3" value="${esc(p.role)}" placeholder="What it does" aria-label="What it does" autocomplete="off">`
      : `<h1 class="say2"><span class="nl"${jobIsName(p) ? " hidden" : ""}><bdi class="who">${esc(shownName(p))}</bdi>, </span>${ed("role", "Role", " ink")}.</h1>`;
    return `<div class="on mk"><aside><span class="big">${bigFace(faceOf(p, o.members), 220, "awake")}</span></aside><div class="pg">${field}${job}${from ? takeover(p) : ""}${alert()}${acts}<p class="bt">Colour</p>${swatches(p)}<p class="colr">${esc(colourLine(p))}</p><div class="set"><p class="bt">Team</p><p>${word("team", p.team || "No team")}</p><p class="bt">Thinks with</p><p>${word("model", modelWord(p))}</p><p class="bt">Shared with</p><div><p>${word("share", p.onlyMe ? "Only you" : "Everyone here")}</p><p class="ds">${p.onlyMe ? "You can share it later" : from ? "One agent for everyone here. They will see what it took over from that chat" : "One agent for everyone here. Private chats and notes stay private"}</p></div>${inst}</div>${similar(p)}</div></div>`;
  }

  const stash = (): void => unsent.set(x || kept ? { step, x, kept } : null);

  function draw(focus?: string): void {
    if (gone) return;
    stash();
    box.innerHTML = step === 1 || !x ? (from ? reading() : first()) : page(x); // standard-ok: face() draws from a hash of the name, and every text in the markup goes through esc()
    const word = menu ? q(`.w[data-k="${menu}"]`) : null;
    if (word && x) {
      const m = box.ownerDocument.createElement("div");
      m.className = "mn";
      m.innerHTML = menuRows(x); // standard-ok: face() draws from a hash of the name, and every text in the markup goes through esc()
      box.append(m);
      const at = word.getBoundingClientRect();
      const base = (m.offsetParent ?? box.ownerDocument.body).getBoundingClientRect();
      m.style.left = `${Math.max(8, Math.min(at.left - base.left - 12, base.width - m.offsetWidth - 8))}px`;
      m.style.top = `${at.bottom - base.top + 8}px`;
    }
    if (focus) q(focus)?.focus();
    // the offered name is selected, so typing another replaces it
    if (focus === ".nm2") q<HTMLInputElement>(".nm2")?.select?.();
  }

  /** The parts of the page that change with each letter of the name, without redrawing the field being typed in. */
  function named(value: string): void {
    if (!x || busy) return;
    x.name = cap(value.trim());
    failed = false;
    showError("");
    const seed = faceOf(x, o.members);
    const big = q(".big");
    if (big) big.innerHTML = bigFace(seed, 220, "awake"); // standard-ok: face() draws from a hash of the name, and every text in the markup goes through esc()
    const who = q(".who");
    if (who) setText(who, shownName(x));
    const lead = q(".nl");
    if (lead) lead.hidden = jobIsName(x);
    const button = q("[data-a=\"add\"]");
    if (button) setText(button, addLabel(x));
    const worn = recipeOf(seed).colour;
    box.querySelectorAll<HTMLElement>(".pks button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset["v"] === worn)));
    const line = q(".colr");
    if (line) setText(line, colourLine(x));
  }

  /** Why this name cannot be used, or "". */
  function refused(name: string): string {
    if (!name) return "Give it a name.";
    if (name.length > MAX_NAME) return `A name can have ${MAX_NAME} letters.`;
    const taken = o.members.find((m) => m.name.toLowerCase() === name.toLowerCase());
    return taken ? `There is already a ${taken.name} here. Pick another name.` : "";
  }

  /** On a computer the description is typed in the shell's one box: ask for the cursor there. A phone has a box on the page and keeps its keyboard down. */
  function typeHere(): void {
    const own = q(".need");
    if (step === 1 && own && !own.offsetParent) ctx.onAction({ type: "type-here" });
  }

  function go(to: 1 | 2): void {
    step = to;
    menu = null;
    error = "";
    failed = false;
    draw(to === 2 ? ".nm2" : undefined);
    typeHere();
  }

  /** To the sentence again, with the words still there to change. On a computer they were typed in the shell's one box, so they go back into it. */
  function back(): void {
    kept = x?.said ?? "";
    go(1);
    const own = q(".need");
    if (kept && own && !own.offsetParent) ctx.onAction({ type: "unsent", text: kept });
  }

  async function need(text: string): Promise<void> {
    const sentence = text.trim();
    if (!sentence || busy) return;
    busy = true;
    error = "";
    kept = sentence;
    draw();
    try {
      const d = (await ctx.data.act("team.draft", { sentence })) as Draft;
      if (gone) return;
      // a name the person wrote wins; a role nobody drafted is the sentence itself, which is never a name
      const name = namedIn(sentence) || suggestName(`${sentence} ${d.role}`, o.members.map((m) => m.name), d.drafted ? d.role : "");
      x = { seed: "", name, role: d.role, team: d.team ?? "", colour: "", instructions: d.instructions ?? "", onlyMe: false, model: "", drafted: d.drafted, similar: d.similar, said: sentence, key: newKey(ctx.now()) };
      x.seed = nameFor(x);
      busy = false;
      kept = "";
      go(2);
    } catch (e) {
      if (gone) return;
      busy = false;
      error = sentenceOf(e);
      draw('[data-a="retry"]');
    }
  }

  async function add(): Promise<void> {
    const p = x;
    if (!p || busy) return;
    const why = refused(p.name) || (p.role.trim() ? "" : "Say what it does.");
    if (why) {
      showError(why);
      q(refused(p.name) ? ".nm2" : ".nm3")?.focus();
      return;
    }
    busy = true;
    menu = null;
    error = "";
    failed = false;
    draw();
    const input: NewAgent = { name: p.name, role: p.role, face: faceOf(p, o.members), ...(p.team ? { team: p.team } : {}), ...(p.instructions ? { instructions: p.instructions } : {}), ...(p.onlyMe ? { onlyMe: true } : {}), ...(p.model ? { model: p.model } : {}), key: p.key };
    try {
      const made = (await ctx.data.act("team.create", input)) as { id: string };
      unsent.set(null);
      if (!gone) o.made(made.id, input.name);
    } catch (e) {
      if (gone) return;
      busy = false;
      failed = true;
      error = sentenceOf(e);
      draw('[data-a="add"]');
    }
  }

  const on = <K extends keyof HTMLElementEventMap>(type: K, fn: (e: HTMLElementEventMap[K]) => void): void => box.addEventListener(type, fn, { signal: ac.signal });

  on("click", (e) => {
    const b = (e.target as Element).closest<HTMLElement>("[data-a]");
    if (!b) {
      if (menu && !(e.target as Element).closest(".mn")) {
        menu = null;
        draw();
      }
      return;
    }
    const a = b.dataset["a"];
    const k = b.dataset["k"];
    if (a === "idea") void need(b.dataset["t"] ?? "");
    else if (a === "retry" && from) void readChat();
    else if (a === "retry") void need(q<HTMLInputElement>(".need")?.value || kept);
    else if (a === "conn") o.join();
    else if (a === "again" && !busy) back();
    else if (a === "add") void add();
    else if (a === "hue" && x && !busy) {
      x.colour = b.dataset["v"] ?? "";
      draw(`.pks button[data-v="${x.colour}"]`);
    }
    else if (a === "menu" && (k === "team" || k === "share" || k === "model") && !busy) {
      menu = menu === k ? null : k;
      if (menu === "model") void listModels();
      draw(menu ? ".mn button" : `.w[data-k="${k}"]`);
    } else if (a === "pick" && x) {
      if (k === "team") {
        x.team = b.dataset["v"] ?? "";
        x.colour = ""; // the new team's colour, as the line under the swatches said
      } else if (k === "model") x.model = b.dataset["v"] ?? "";
      else x.onlyMe = b.dataset["v"] === "me";
      menu = null;
      draw(`.w[data-k="${k}"]`);
    }
  });
  on("submit", (e) => {
    e.preventDefault();
    void need(q<HTMLInputElement>(".need")?.value ?? "");
  });
  on("input", (e) => {
    const t = e.target as HTMLElement;
    if (t.matches(".nm2")) named((t as HTMLInputElement).value);
    else if (t.matches(".need")) kept = (t as HTMLInputElement).value;
    else if (x && t.matches(".tk")) x.instructions = (t as HTMLTextAreaElement).value;
    else if (x && t.matches(".nm3")) x.role = (t as HTMLInputElement).value.trim();
    else if (x && t.matches(".ed")) {
      // an emptied line keeps what it said before; leaving the field puts it back on the screen
      const text = (t.textContent ?? "").trim();
      if (text) x[t.dataset["e"] === "role" ? "role" : "instructions"] = text;
    }
    stash();
  });
  on("focusout", (e) => {
    const t = e.target as HTMLElement;
    if (x && t.matches(".ed")) setText(t, x[t.dataset["e"] === "role" ? "role" : "instructions"]);
  });
  on("keydown", (e) => {
    const t = e.target as HTMLElement;
    if (e.key === "Escape" && menu) {
      const k = menu;
      menu = null;
      e.stopPropagation();
      draw(`.w[data-k="${k}"]`);
    } else if (t.matches(".nm2, .need, .ed")) {
      e.stopPropagation();
      if (e.key !== "Enter" || e.isComposing) return;
      e.preventDefault();
      if (t.matches(".nm2")) void add();
      else if (t.matches(".need")) void need((t as HTMLInputElement).value);
      else t.blur();
    }
  });

  draw();
  if (from) void readChat();
  else typeHere();
  return {
    say(text) {
      if (busy) return true;
      if (step === 1 || !x) {
        void need(text);
        return true;
      }
      const name = cap(text.trim().replace(/^(call (it|them|her|him)|name (it|them))\s+/i, "").replace(/[.!]$/, ""));
      const why = refused(name);
      if (why) showError(why);
      else {
        x.name = name;
        error = "";
        failed = false;
        draw();
      }
      return true;
    },
    hint: () => (step === 1 ? "A new hire who..." : "Or type a name here"),
    unmount() {
      gone = true;
      ac.abort();
      box.replaceChildren();
    },
  };
}
