// Sampling of AI answers, on the Audit log page: how many answers a person looks at and in which kinds of data, and the sampled ones, each marked fine or flagged.
// The server lists only answers in chats the reader is in. No agent is named: a sampled answer may come from a person's own.
import { why } from "../why.ts";
import type { LiveMap } from "../provider/types.ts";
import { esc as E } from "./esc.ts";
import { may, type Me } from "./may.ts";
import type { Maps, Own, OwnDef, Part } from "./own-parts.ts";

type State = "waiting" | "flagged" | "ok";
interface Item { turnId: string; sampledAt: number; state: State }
interface Turn { turn: { model: string; state: string }; steps: { title: string; ok: boolean }[]; denials: unknown[] }
interface Sampling { percent: number; labels: string[] }

const KEY = "engine.review_sampling";
const DEFAULT: Sampling = { percent: 5, labels: ["confidential", "restricted"] };
const LABELS: [string, string][] = [["public", "Public"], ["internal", "Internal"], ["confidential", "Confidential"], ["restricted", "Restricted"]];
const STATES: [State, string][] = [["waiting", "Waiting"], ["flagged", "Flagged"], ["ok", "Fine"]];
const passing = (cap: string): LiveMap => ({ cap, input: (i) => (i && typeof i === "object" ? (i as Record<string, unknown>) : {}) });

export const mapsReviewSampling: Maps = {
  get: { "samp.setting": passing("settings.get"), "samp.list": passing("engine.review.list"), "samp.turn": passing("engine.turn.get") },
  act: { "samp.save": { cap: "settings.set_space" }, "samp.mark": { cap: "engine.review.mark" } },
};

const named = (keys: Iterable<string>): string => {
  const on = new Set(keys);
  return LABELS.filter(([k]) => on.has(k)).map(([, label]) => label).join(", ") || "no kind of data";
};

function make(c: Part): Own {
  const { ask, act, redraw, fmtAt, L, pw, btn, inp } = c;
  let me: Me | null = null, saved: Sampling | null = null, items: Item[] | null = null, total = 0;
  let state: State = "waiting", open = "", turn: Turn | null = null, said = "", note = "", busy = false;
  let percent: string | null = null, labels: Set<string> | null = null, asking = false;

  const shown = (): boolean => may(me, "ai.incidents") || may(me, "policy.manage");

  async function read(): Promise<void> {
    const soft = (q: string, i?: unknown) => ask(q, i).catch(() => null);
    me = (await soft("settings.whoami")) as Me | null;
    if (!shown()) { redraw(); return; }
    const [got, list] = await Promise.all([soft("samp.setting", { key: KEY }), soft("samp.list", { state, limit: 100 })]);
    saved = got?.row ? ((got.row as { value?: Sampling }).value ?? DEFAULT) : null;
    items = (list?.items as Item[] | undefined) ?? null;
    total = Number(list?.total ?? 0);
    redraw();
  }

  async function run(failed: string, go: () => Promise<void>): Promise<void> {
    if (busy) return;
    busy = true; note = ""; redraw();
    try { await go(); } catch (e) { note = `${failed} ${why(e)}`; asking = false; }
    busy = false;
    await read();
  }

  /** What the form holds: what was typed or pressed, else what is saved. */
  const form = (s: Sampling): { percent: string; labels: Set<string> } => ({ percent: percent ?? String(s.percent), labels: labels ?? new Set(s.labels) });

  function setting(s: Sampling): string {
    if (!may(me, "policy.manage")) return L(`${Number(s.percent)}% of answers are looked at by a person, in: ${named(s.labels)}.`);
    const f = form(s);
    let out = L(`Percent of answers a person looks at: ${inp("samp-percent", "5", f.percent)}`);
    out += L(`In: ${LABELS.map(([k, label]) => pw(label, "samp-label", `data-id="${k}" aria-pressed="${f.labels.has(k)}"`, f.labels.has(k) ? "" : "q")).join(", ")}.`);
    if (asking) return out + L(`${E(f.percent.trim())}% of answers in ${named(f.labels)} will wait for a person to look. ${btn("Save", "samp-save", "", "pri")} ${pw("Cancel", "samp-undo", "", "q")}`);
    return out + L(btn("Change sampling", "samp-ask"));
  }

  function looked(i: Item): string {
    if (!turn) return `<div class="vs-d">${L("This answer could not be read.", "g")}</div>`;
    let out = L(`${E(turn.turn.model)}. ${E(turn.turn.state)}.${turn.denials.length ? ` ${turn.denials.length} refused.` : ""}`);
    out += turn.steps.map((s) => L(`${E(s.title)}${s.ok ? "" : " (failed)"}`, "g")).join("");
    if (i.state === "waiting" && may(me, "ai.incidents")) {
      const id = `data-id="${E(i.turnId)}"`;
      out += L(`${inp("samp-note", "Note, if any", said)} ${btn("It is fine", "samp-fine", id, "pri")} ${pw("Flag it and open an incident", "samp-flag", id, "q")}`);
    }
    return `<div class="vs-d">${out}</div>`;
  }

  function row(i: Item): string {
    const here = open === i.turnId;
    return L(`Answer from ${fmtAt(i.sampledAt)}. ${pw(here ? "Close" : "Look", "samp-open", `data-id="${E(i.turnId)}" aria-expanded="${here}"`, "q")}`) + (here ? looked(i) : "");
  }

  const mark = (id: string, verdict: "ok" | "flagged"): Promise<void> => run("Not marked.", async () => {
    await act("samp.mark", { turnId: id, verdict, ...(said.trim() ? { note: said.trim() } : {}) });
    open = ""; said = ""; turn = null;
  });

  function review(s: Sampling): void {
    const n = form(s).percent.trim();
    if (!/^\d{1,3}$/.test(n) || Number(n) > 100) note = "Give a whole number from 0 to 100.";
    else { asking = true; note = ""; }
    redraw();
  }

  function save(s: Sampling): void {
    const f = form(s);
    const value = { percent: Number(f.percent.trim()), labels: [...f.labels] };
    void run("Not saved.", async () => { await act("samp.save", { key: KEY, value }); percent = null; labels = null; asking = false; note = "Saved."; });
  }

  async function look(id: string): Promise<void> {
    open = open === id ? "" : id; turn = null; said = ""; note = "";
    if (open) turn = await ask("samp.turn", { turnId: id }).then((r) => (r?.what as Turn | undefined) ?? null).catch(() => null);
    redraw();
  }

  return {
    load: read,
    html() {
      if (!shown()) return "";
      const head = `<p class="vs-sub">Sampling of AI answers</p>`;
      const retry = L(`This could not be read. ${pw("Try again", "samp-retry", "", "q")}`, "g");
      if (!saved) return head + retry;
      let out = head + setting(saved) + (note ? L(E(note)) : "");
      // listing needs the incidents permission: without the list the setting still shows
      if (!items) return may(me, "ai.incidents") ? out + retry : out;
      out += L(STATES.map(([k, label]) => pw(label, "samp-state", `data-id="${k}" aria-pressed="${k === state}"`, k === state ? "" : "q")).join(", "));
      out += items.length ? items.map(row).join("") : L("Nothing here from the chats you are in.", "g");
      return out + (total > items.length ? L(`Showing ${items.length} of ${total}.`, "g") : "");
    },
    press(name, id) {
      if (name === "retry") void read();
      else if (name === "label" && saved) { labels = form(saved).labels; if (!labels.delete(id)) labels.add(id); asking = false; note = ""; redraw(); }
      else if (name === "ask" && saved) review(saved);
      else if (name === "undo") { percent = null; labels = null; asking = false; note = ""; redraw(); }
      else if (name === "save" && saved && asking) save(saved);
      else if (name === "state") { state = id as State; open = ""; void read(); }
      else if (name === "open") void look(id);
      else if (name === "fine") void mark(id, "ok");
      else if (name === "flag") void mark(id, "flagged");
    },
    input(key, value) {
      if (key === "percent") { percent = value; asking = false; }
      else if (key === "note") said = value;
    },
  };
}

export const partReviewSampling: OwnDef = { page: "audit", prefix: "samp", make };
