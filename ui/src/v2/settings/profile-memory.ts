// What Vyre knows about you: your facts (public and private), the lessons agents kept, today's learning, and for an admin who pays for memory and the daily limits.
// A read the person may not make answers nothing, and that block is left out.
import type { Maps, Own, OwnDef, Part } from "./own-parts.ts";
import { esc as E } from "./esc.ts";

type In = Record<string, unknown>;
const asIn = (i: unknown): In => (i && typeof i === "object" ? (i as In) : {});

export const mapsProfileMemory: Maps = {
  get: {
    "profmem.about": { cap: "memory.profile.get", input: () => ({}) },
    "profmem.agents": { cap: "agents.list", input: () => ({}) },
    "profmem.today": { cap: "memory.learning.today", input: () => ({}) },
    "profmem.lessons-on": { cap: "settings.get", input: () => ({ key: "memory.lessons" }) },
    "profmem.lessons": {
      cap: "memory.facts.list",
      input: (i) => ({ kind: "lesson", layer: "person", status: ["current"], limit: 100, ...(asIn(i).cursor ? { cursor: String(asIn(i).cursor) } : {}) }),
    },
    "profmem.keys": { cap: "memory.keys.get", input: () => ({}) },
    "profmem.who": { cap: "identity.whoami", input: () => ({}) },
    "profmem.projects": { cap: "projects.list", input: () => ({ limit: 500 }) },
    "profmem.upkeep": { cap: "memory.upkeep.status", input: () => ({}) },
    "profmem.limits": { cap: "settings.list", input: () => ({ scope: "space" }) },
  },
  act: {
    "profmem.add": { cap: "memory.profile.add" },
    "profmem.move": { cap: "memory.profile.move" },
    "profmem.correct": { cap: "memory.fact.correct" },
    "profmem.forget": { cap: "memory.forget" },
    "profmem.restore": { cap: "memory.restore" },
    "profmem.erase": { cap: "memory.erase" },
    "profmem.lessons-set": { cap: "settings.set" },
    "profmem.key-set": { cap: "memory.key.set" },
    "profmem.limit-set": { cap: "settings.set_space" },
  },
};

type Place = "public" | "private";
interface Fact {
  factId: string; text: string; place?: Place; suggested?: boolean; agentId?: string; sourceKind?: string; learnedAt: number;
  lesson?: { how?: string; used?: number; scope?: string };
}
interface Choice { ref: string; title: string; mine: boolean; state: string }
interface Picker { accountRef: string | null; choices: Choice[] }
interface Keys { admin: boolean; space?: Picker; projectKeys?: Record<string, string> }
interface Today { passes: number; capPasses: number; capTokens: number; state: string }
interface Upkeep { spentMicros: number; capMicros: number; capReached: boolean; modelAvailable: boolean }

const PARTS: [Place, string, string, string, string][] = [
  ["public", "Public", "Teammates' chats can use this.", "Nothing public yet. Move a fact here, or add one.", "Add something teammates can know"],
  ["private", "Private", "Only your own chats.", "Nothing private yet.", "Add something only your agents should know"],
];
const HOW: Record<string, string> = { edit: "You edited a draft", refuse: "You said no", reverse: "You undid an action", rewrite: "You rewrote an answer" };
const SCOPE: Record<string, string> = { you: "Only you", proposed: "Proposed to the Space", space: "Shared with the Space" };
const LIMITS: Record<string, [string, number, boolean]> = {
  "memory.learn_daily_passes": ["Model passes a person may use each day", 5000, true],
  "memory.learn_daily_tokens": ["Tokens a person may use for learning each day", 50000000, true],
  "memory.upkeep_monthly_cap": ["Most to spend on upkeep each month, in dollars", Number.MAX_SAFE_INTEGER, false],
};
const why = (e: unknown): string => String((e as { message?: unknown } | null)?.message ?? "").trim();
const dollars = (micros: number): string => `$${(micros / 1e6).toFixed(2)}`;
const sub = (title: string): string => `<p class="vs-sub">${title}</p>`;

function make(c: Part): Own {
  const { L, pw, btn, inp } = c;
  let read = false, manage = false;
  let about: { basics?: { label: string; value: string }[]; public: Fact[]; private: Fact[] } | null = null;
  let lessons: Fact[] | null = null, next = "", on: boolean | null = null;
  let today: Today | null = null, keys: Keys | null = null, upkeep: Upkeep | null = null;
  let projects: { projectId: string; title: string }[] = [], limits = new Map<string, number>();
  const agents = new Map<string, string>();
  const f = {
    edit: "", text: "", add: "" as Place | "", fresh: "", erase: "", pick: null as string | null, limit: "", num: "",
    busy: false, note: "", undo: null as (() => Promise<unknown>) | null,
  };

  async function load(): Promise<void> {
    const [a, bots, t, sw, list, k, who] = await Promise.all([
      c.ask("profmem.about"), c.ask("profmem.agents"), c.ask("profmem.today"), c.ask("profmem.lessons-on"),
      c.ask("profmem.lessons"), c.ask("profmem.keys"), c.ask("profmem.who"),
    ]);
    about = Array.isArray(a?.public) && Array.isArray(a?.private) ? a : null;
    for (const x of bots?.agents ?? []) agents.set(x.agentId, x.name);
    today = typeof t?.capPasses === "number" ? t : null;
    on = sw?.row ? sw.row.value !== false : null;
    lessons = list?.facts ?? null;
    next = list?.next ?? "";
    keys = k ?? null;
    manage = (who?.permissions ?? []).includes("policy.manage");
    if (keys?.admin) {
      const [p, u, s] = await Promise.all([c.ask("profmem.projects"), c.ask("profmem.upkeep"), c.ask("profmem.limits")]);
      projects = p?.projects ?? [];
      upkeep = typeof u?.capMicros === "number" ? u : null;
      limits = new Map((s?.rows ?? []).filter((r: { key: string }) => LIMITS[r.key]).map((r: { key: string; value: unknown }) => [r.key, Number(r.value)]));
    }
    read = true;
    c.redraw();
  }

  /** One thing at a time; a refusal says what did not happen and why. Undo lasts until the next change. */
  async function run(failed: string, done: string, go: () => Promise<(() => Promise<unknown>) | void>): Promise<void> {
    if (f.busy) return;
    f.busy = true; f.note = ""; f.undo = null; c.redraw();
    try { f.undo = (await go()) || null; f.note = done; } catch (e) { f.note = why(e) || failed; }
    f.busy = false;
    await load();
  }

  const find = (id: string): Fact | undefined => [...(about?.public ?? []), ...(about?.private ?? []), ...(lessons ?? [])].find((x) => x.factId === id);
  const restore = (factId: string) => (): Promise<unknown> => c.act("profmem.restore", { factId });
  const move = (factId: string, to: Place, back: Place): void => void run("That was not moved.", to === "public" ? "Now public." : "Now private.", async () => {
    await c.act("profmem.move", { factId, to });
    return () => c.act("profmem.move", { factId, to: back });
  });

  function correct(): void {
    const old = find(f.edit), text = f.text.trim();
    if (!old || !text) { f.note = "Write the new wording first."; return; }
    void run("That did not save.", "Saved. The old wording is kept in history.", async () => {
      const r = await c.act("profmem.correct", { factId: old.factId, text });
      f.edit = "";
      const fresh = r?.fact?.factId;
      return fresh ? () => c.act("profmem.correct", { factId: fresh, text: old.text }) : undefined;
    });
  }

  function add(): void {
    const to = f.add, text = f.fresh.trim();
    if (!to || !text) { f.note = "Write it first."; return; }
    void run("That was not added.", "Added.", async () => { await c.act("profmem.add", { text, to }); f.add = ""; f.fresh = ""; });
  }

  const setKey = (accountRef: string | null, projectId: string): void => {
    const layer = projectId ? "project" : "space";
    const before = (projectId ? keys?.projectKeys?.[projectId] : keys?.space?.accountRef) ?? null;
    const input = (ref: string | null) => ({ layer, accountRef: ref, ...(projectId ? { projectId } : {}) });
    void run("That did not save.", accountRef || projectId ? "Memory account saved." : "Memory upkeep follows rules only.", async () => {
      await c.act("profmem.key-set", input(accountRef));
      f.pick = null;
      return () => c.act("profmem.key-set", input(before));
    });
  };

  function setLimit(): void {
    const key = f.limit, rule = LIMITS[key], n = Number(f.num.trim());
    if (!rule) return;
    if (!f.num.trim() || !Number.isFinite(n) || n < 0 || n > rule[1] || (rule[2] && !Number.isInteger(n))) {
      f.note = rule[1] === Number.MAX_SAFE_INTEGER ? "Write a number, 0 or more." : `Write a whole number from 0 to ${rule[1]}.`;
      return;
    }
    void run("That did not save.", "Saved.", async () => { await c.act("profmem.limit-set", { key, value: n }); f.limit = ""; });
  }

  const source = (x: Fact): string =>
    x.sourceKind === "manual" ? "You added this" : x.agentId ? `Learned by ${agents.get(x.agentId) || "an agent"}` : x.sourceKind === "channel" ? "From a channel" : "From a chat";
  const id = (x: Fact): string => `data-id="${E(x.factId)}"`;
  const editor = (x: Fact): string =>
    f.edit !== x.factId ? "" : `<div class="vs-d">${L(`${inp("mem-text", "New wording", f.text)} ${btn("Save", "mem-save", "", "pri")} ${pw("Cancel", "mem-cancel", "", "q")}`)}</div>`;

  function fact(x: Fact, place: Place): string {
    const asked = x.suggested === true && place === "private";
    const move = asked ? "" : `${pw(place === "public" ? "Make private" : "Make public", "mem-move", id(x), "q")} `;
    let h = L(E(x.text)) + L(`${E(source(x))}, ${E(c.fmtAt(x.learnedAt))}. ${pw("Change", "mem-change", id(x), "q")} ${move}${pw("Forget", "mem-forget", id(x), "q")} ${pw("Erase", "mem-erase", id(x), "q")}`, "g");
    if (asked) h += L(`An agent asks: add to your public profile? ${pw("Add to public", "mem-move", id(x))} ${pw("Keep private", "mem-keep", id(x), "q")}`);
    if (f.erase === x.factId)
      h += `<div class="vs-d">${L("<b>Erase this completely?</b>")}${L("It is removed from history with every earlier version and every place an agent used it. This can't be undone.")}${L(`${btn("Erase completely", "mem-erasego", id(x), "pri")} ${pw("Cancel", "mem-cancel", "", "q")}`)}</div>`;
    return h + editor(x);
  }

  function facts(): string {
    if (!about)
      return today || lessons || keys ? sub("About you") + L(`Your facts could not be read. ${pw("Try again", "mem-again")}`, "g") : "";
    let h = sub("About you") + (about.basics ?? []).map((b) => L(`${E(b.label)}: ${E(b.value)}`)).join("");
    for (const [place, title, hint, empty, ask] of PARTS) {
      h += sub(title) + L(hint, "g") + (about[place].length ? about[place].map((x) => fact(x, place)).join("") : L(empty, "g"));
      h += f.add === place
        ? L(`${inp("mem-new", ask, f.fresh)} ${btn("Add", "mem-addsave", "", "pri")} ${pw("Cancel", "mem-cancel", "", "q")}`)
        : L(pw(ask, "mem-add", `data-id="${place}"`, "q"));
    }
    return h;
  }

  function lesson(x: Fact): string {
    const used = x.lesson?.used ?? 0;
    const meta = [HOW[x.lesson?.how ?? ""] ?? "From a correction", SCOPE[x.lesson?.scope ?? ""] ?? "", `used ${used} ${used === 1 ? "time" : "times"}`, c.fmtAt(x.learnedAt)].filter(Boolean).join(", ");
    return L(E(x.text)) + L(`${E(meta)}. ${pw("Change", "mem-change", id(x), "q")} ${pw("Forget", "mem-unlearn", id(x), "q")}`, "g") + editor(x);
  }

  function lessonBlock(): string {
    if (on === null && !lessons) return "";
    let h = sub("Lessons") + L("When you edit a draft, say no, undo an action or rewrite an answer, the agent keeps a short lesson and uses it next time.", "g");
    if (on !== null) h += L(`Keep lessons: ${pw(on ? "On" : "Off", "mem-lessons", `aria-pressed="${on}"`)}`);
    if (lessons) {
      h += lessons.length ? lessons.map(lesson).join("") : L("No lessons yet.", "g");
      if (next) h += L(pw("Show more", "mem-more", "", "q"));
      h += L("A lesson from a private chat stays private to you. Sharing one with the Space puts it in Proposed first, so someone accepts it. Corrections you make in a shared chat never carry your private facts.", "g");
    }
    return h;
  }

  function learned(): string {
    if (!today) return "";
    const line = today.capPasses === 0 || today.capTokens === 0 ? "Your Space turned model learning off. Vyre keeps simple notes instead."
      : today.state === "rules_only" ? "Today's limit is reached. Simple notes until midnight." : "Model passes, of your daily limit.";
    return sub("Your learning today") + L(`${Number(today.passes)} of ${Number(today.capPasses)}`) + L(line, "g")
      + L("Learning uses the AI account you chat with, on its cheapest model, up to your daily limit.", "g");
  }

  const choiceName = (x: Choice): string => `${x.title} (${x.mine ? "yours" : "shared"})${x.state === "needs_sign_in" ? ", sign in again" : x.state === "ok" ? "" : ", failing"}`;

  /** One account line: what pays now, and the list to choose from when open. */
  function account(label: string, current: string | null, projectId: string): string {
    const choices = keys?.space?.choices ?? [];
    const none = projectId ? "The Space's account" : "None (rules only)";
    const now = choices.find((x) => x.ref === current);
    let h = L(`${E(label)}: ${now ? E(choiceName(now)) : current ? "Another account" : none}. ${pw("Change", "mem-pick", `data-id="${E(projectId)}"`, "q")}`);
    if (f.pick === projectId)
      h += `<div class="vs-d">${choices.map((x) => L(pw(E(choiceName(x)), "mem-use", `data-id="${E(x.ref)}"`))).join("")}${L(pw(none, "mem-use", `data-id=""`))}${L(pw("Cancel", "mem-cancel", "", "q"))}</div>`;
    return h;
  }

  function limit(key: string): string {
    const value = limits.get(key);
    if (value === undefined) return "";
    if (f.limit === key) return L(`${LIMITS[key]![0]}: ${inp("mem-num", "0", f.num)} ${btn("Save", "mem-numsave", "", "pri")} ${pw("Cancel", "mem-cancel", "", "q")}`);
    return L(`${LIMITS[key]![0]}: ${value}.${manage ? ` ${pw("Change", "mem-limit", `data-id="${key}"`, "q")}` : ""}`);
  }

  function admin(): string {
    if (!keys?.admin) return "";
    let h = "";
    if (keys.space) {
      h += sub("Who pays for memory") + L("Upkeep merges duplicates, dates facts and tidies pages. With no account it follows rules only.", "g");
      h += account("Space memory", keys.space.accountRef, "");
      if (projects.length) h += sub("Project memory") + L("A project without its own account uses the Space's.", "g") + projects.map((p) => account(p.title, keys?.projectKeys?.[p.projectId] ?? null, p.projectId)).join("");
    }
    if (upkeep) {
      const u = upkeep;
      const say = !u.modelAvailable ? "No model account is picked, so upkeep follows rules only and costs nothing."
        : u.capReached ? "The cap is reached. Upkeep follows rules only until next month."
        : u.capMicros <= 0 ? "The cap is zero, so upkeep follows rules only." : `${Math.round((u.spentMicros / u.capMicros) * 100)}% of the cap.`;
      h += sub("Upkeep this month") + L(`${dollars(u.spentMicros)} of ${dollars(u.capMicros)}`) + L(say, "g");
    }
    const rows = Object.keys(LIMITS).map(limit).join("");
    return h + (rows ? sub("Limits") + rows : "");
  }

  function html(): string {
    if (!read) return L("Reading what Vyre knows about you.", "g");
    const body = facts() + lessonBlock() + learned() + admin();
    const note = f.busy ? L("Saving.", "g") : f.note ? L(`${E(f.note)}${f.undo ? ` ${pw("Undo", "mem-undo")}` : ""}`, "g") : "";
    return body ? body + note : "";
  }

  const shut = (): void => { Object.assign(f, { edit: "", add: "", erase: "", pick: null, limit: "", note: "", undo: null }); };

  function press(what: string, arg: string): void {
    const x = find(arg);
    if (what === "change" && x) { shut(); f.edit = arg; f.text = x.text; }
    else if (what === "save") correct();
    else if (what === "cancel") shut();
    else if (what === "move" && x) { const from = x.place === "public" ? "public" : "private"; move(arg, from === "public" ? "private" : "public", from); }
    else if (what === "keep" && x) void run("That did not save.", "Kept private.", async () => { await c.act("profmem.move", { factId: arg, to: "private" }); });
    else if ((what === "forget" || what === "unlearn") && x)
      void run("That was not forgotten.", what === "forget" ? "Forgotten. History keeps it." : "Forgotten. The agent stops using it.", async () => { await c.act("profmem.forget", { factIds: [arg] }); return restore(arg); });
    else if (what === "erase" && x) { shut(); f.erase = arg; }
    else if (what === "erasego" && f.erase === arg)
      void run("That was not erased.", "Erased.", async () => { await c.act("profmem.erase", { factIds: [arg], reason: "erased from About you" }); f.erase = ""; });
    else if (what === "add" && (arg === "public" || arg === "private")) { shut(); f.add = arg; f.fresh = ""; }
    else if (what === "addsave") add();
    else if (what === "lessons" && on !== null) {
      const value = !on;
      void run("That did not save.", "Saved.", async () => { await c.act("profmem.lessons-set", { key: "memory.lessons", value }); });
    } else if (what === "more" && next)
      void c.ask("profmem.lessons", { cursor: next }).then((r) => {
        if (r?.facts) { lessons = [...(lessons ?? []), ...r.facts]; next = r.next ?? ""; } else f.note = "The rest could not be read.";
        c.redraw();
      });
    else if (what === "pick") { shut(); f.pick = arg; }
    else if (what === "use" && f.pick !== null) setKey(arg || null, f.pick);
    else if (what === "limit" && LIMITS[arg]) { shut(); f.limit = arg; f.num = String(limits.get(arg) ?? ""); }
    else if (what === "numsave") setLimit();
    else if (what === "again") { read = false; void load(); }
    else if (what === "undo" && f.undo) { const go = f.undo; void run("That was not undone.", "Undone.", async () => { await go(); }); }
    c.redraw();
  }

  return {
    load,
    html,
    press,
    input(key, v) {
      if (key === "text") f.text = v;
      else if (key === "new") f.fresh = v;
      else if (key === "num") f.num = v;
    },
  };
}

export const partProfileMemory: OwnDef = { page: "profile", prefix: "mem", make };
