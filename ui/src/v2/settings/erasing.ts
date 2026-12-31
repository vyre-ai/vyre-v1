// Erase a person, and start fresh, on the Storage and backup page of a real company (were Console > Erase person and Start fresh).
// Both delete for good: each is read first, and the press that deletes is only there under what it will delete.
import type { Dyn } from "./dyn.ts";
import { esc as E } from "./esc.ts";
import { held } from "./held.ts";

interface Group { kind: string; count: number; onHold: number; samples: { type: string; id: string; title: string }[] }
interface Finding { findingId: string; groups: Group[]; expiresAt: number }
interface Past { findingId: string; by: string; at: number; kinds: string[]; tombstones: number }
interface Fresh {
  space: string;
  agents: { go: number; assistants: number; inTrash: number };
  chat: { chats: number; channels: number; messages: number };
  memory: { stay: number; go: number };
  computers: { folders: number; people: number };
  filesGo: number;
  files: { fileId: string; from?: string; to?: string }[];
  last?: { startedAt: number; doneAt?: number; agentsLeft: number; chatsLeft: number };
}

const AGAIN_MS = 3000;
const why = (e: unknown): string => String((e as { message?: unknown } | null)?.message ?? "").trim();
const count = (n: number, one: string, many = `${one}s`): string => `${Number(n).toLocaleString("en-US")} ${n === 1 ? one : many}`;
const WORD: Record<string, string> = { records: "Records", files: "Files", chats: "Chats", inbox: "Inbox", mail: "Email", calls: "Calls", memory: "Memory", runs: "Agent work" };
const word = (k: string): string => WORD[k] ?? E(k);
const GOING = /queued|running|pending|waiting/;

/** `c` carries what the page draws with and reads through (settings.ts). */
export function makeErasing(c: Dyn) {
  const { ask, act, redraw, L, pw, btn, inp, nonce, fmtAt, later, gone, now } = c;
  let read = false, loading = false, me = "", owner = "", company = "";
  let past: Past[] | null = null, next = "", names: { id: string; name: string }[] = [];
  const who = { name: "", email: "", phone: "" };
  let finding: Finding | null = null, include = new Set<string>(), reason = "", review: string | null = null, note = "", busy = false;
  let runId = "", state = "", summary = "";
  let fresh: Fresh | null = null, show = false, asking = false, typed = "", started = false, said = "", turn = 0;

  async function load(): Promise<void> {
    if (loading) return;
    loading = true;
    const [whoami, space, list, people] = await Promise.all([ask("settings.whoami"), ask("settings.space-owner"), ask("settings.erasures"), ask("settings.people")]);
    me = String(whoami?.principal?.id ?? ""); owner = String(space?.space?.owner ?? ""); company = String(space?.space?.name ?? "");
    past = list?.erasures ?? null; next = list?.next ?? "";
    names = (people?.principals ?? []).map((p: Dyn) => ({ id: String(p.id), name: String(p.name) }));
    read = true; loading = false;
    redraw();
    if (mine()) await look();
  }
  const mine = (): boolean => !!me && me === owner;

  /** How far starting fresh is, and what it would remove. Asked again only while it runs. */
  async function look(): Promise<void> {
    const at = turn;
    const out = (await ask("settings.fresh-preview")) as Fresh | null;
    if (at !== turn || gone()) return;
    fresh = out ?? fresh;
    redraw();
    if (fresh?.last && fresh.last.doneAt === undefined) { const again = ++turn; later(() => { if (again === turn && !gone()) void look(); }, AGAIN_MS); }
  }

  const box = (...lines: string[]): string => `<div class="vs-d">${lines.filter(Boolean).map((t) => L(t)).join("")}</div>`;
  const forget = (): void => { finding = null; review = null; reason = ""; runId = ""; state = ""; summary = ""; note = ""; };
  const subject = (): Record<string, string> => Object.fromEntries(Object.entries(who).map(([k, v]) => [k, v.trim()]).filter(([, v]) => v));
  const chosen = (): Group[] => finding?.groups.filter((g) => include.has(g.kind)) ?? [];
  const heldAny = (): boolean => chosen().some((g) => g.onHold > 0);

  async function find(): Promise<void> {
    if (busy) return;
    const asked = subject();
    const changed = (): boolean => JSON.stringify(subject()) !== JSON.stringify(asked);
    if (!Object.keys(asked).length) { note = "Give a name, an email address or a phone number."; return redraw(); }
    busy = true; forget(); redraw();
    try {
      const out = (await act("settings.erase-find", { subject: asked })) as Finding;
      // an answer for what the boxes no longer say is thrown away: it must never show under another name
      if (changed()) note = "The details changed while looking. Press Find their data again.";
      else { finding = out; include = new Set(out.groups.filter((g) => g.count > 0).map((g) => g.kind)); }
    } catch (e) { note = changed() ? "" : `Could not look for this person. ${why(e)}`.trim(); }
    busy = false;
    redraw();
  }

  async function watch(id: string): Promise<void> {
    const out = await ask("settings.run", { runId: id });
    if (id !== runId || gone()) return;
    state = String(out?.run?.status ?? state); summary = String(out?.run?.summary ?? "");
    redraw();
    if (!out?.run || GOING.test(state)) later(() => { if (id === runId && !gone()) void watch(id); }, AGAIN_MS);
    else void load();
  }

  async function wipe(): Promise<void> {
    if (busy || !finding || !review) return;
    if (now() >= finding.expiresAt) { forget(); note = "That list is old now. Look for the person again."; return redraw(); }
    const input = { findingId: finding.findingId, include: [...include], ...(heldAny() ? { overrideHold: { reason: reason.trim() } } : {}), idempotencyKey: review };
    busy = true; note = ""; redraw();
    try {
      const out = await act("settings.erase-apply", input);
      const waits = held(out);
      if (waits) note = waits;
      else { runId = String((out as Dyn)?.runId ?? ""); finding = null; review = null; Object.assign(who, { name: "", email: "", phone: "" }); state = "running"; }
    } catch (e) { note = `Nothing was erased. ${why(e)}`.trim(); }
    busy = false;
    redraw();
    if (runId) void watch(runId);
  }

  function found(f: Finding): string {
    const total = chosen().reduce((n, g) => n + g.count, 0);
    if (!f.groups.some((g) => g.count > 0)) return L("Nothing was found about this person.", "g");
    let h = f.groups.filter((g) => g.count > 0).map((g) => L(`${pw(`${include.has(g.kind) ? "Erase" : "Leave"}`, "wp-tick", `data-id="${E(g.kind)}" aria-pressed="${include.has(g.kind)}" aria-label="${word(g.kind)}"`, include.has(g.kind) ? "on" : "q")} ${word(g.kind)}: ${Number(g.count)}${g.onHold ? `, ${Number(g.onHold)} on legal hold` : ""}. ${g.samples.slice(0, 3).map((s) => E(s.title)).join(", ")}`, "g")).join("");
    if (heldAny()) {
      if (!mine()) return h + L("Some of this is on legal hold. Only the owner can erase it anyway.");
      h += L(`Some of this is on legal hold. Why erase it anyway: ${inp("wpreason", "Required", reason)}`);
    }
    if (review) return h + box(`Delete ${count(total, "thing")} about ${E(Object.values(subject()).join(", "))} for good?`, "Restoring a backup will not bring them back.", heldAny() ? "The legal hold is overridden, and that is written in the audit log." : "", `${btn(busy ? "Working" : `Delete ${count(total, "thing")}`, "wp-go", "", "pri")} ${pw("Keep them", "wp-back", "", "q")}`);
    return h + L(`${btn("Review", "wp-review", "", "pri")} ${pw("Cancel", "wp-cancel", "", "q")}`);
  }

  function erase(): string {
    if (!past) return "";
    let h = `<p class="vs-sub">Erase a person</p>`;
    h += L("Everything Vyre holds about one contact: records, files, chats, email, calls and memory.", "g");
    h += L(`${inp("wpname", "Name", who.name)} ${inp("wpemail", "Email", who.email)} ${inp("wpphone", "Phone", who.phone)} ${pw(busy && !finding ? "Looking" : "Find their data", "wp-find", "", "q")}`);
    if (finding) h += found(finding);
    if (runId) h += L(GOING.test(state) ? "Erasing. You can leave this page; it goes on." : state === "failed" ? `The erasing failed. ${E(summary)}` : `Erased. ${E(summary)}`);
    if (note) h += L(E(note));
    for (const p of past) h += L(`Erased ${E(fmtAt(p.at))} by ${E(names.find((n) => n.id === p.by)?.name ?? "someone")}: ${p.kinds.map((k) => word(k).toLowerCase()).join(", ")}. ${count(p.tombstones, "thing")}.`, "g");
    if (next) h += L(pw("Show older erasures", "wp-more", "", "q"));
    return h;
  }

  function goes(p: Fresh): string {
    const agents = [p.agents.assistants ? `${p.agents.assistants} of them Assistants` : "", p.agents.inTrash ? `${p.agents.inTrash} in Trash` : ""].filter(Boolean).join(", ");
    const moved = p.files.filter((x) => x.from !== undefined && x.to !== undefined);
    let h = L(`Goes for good: ${count(p.agents.go, "agent")}${agents ? ` (${agents})` : ""}, ${count(p.chat.chats, "chat")} and ${count(p.chat.channels, "channel")} with ${count(p.chat.messages, "message")}${p.memory.go ? `, ${count(p.memory.go, "thing")} agents remember` : ""}${p.filesGo ? `, ${count(p.filesGo, "file")} Vyre made for its agents` : ""}.`);
    if (p.computers.folders) h += L(`Also ${count(p.computers.folders, "folder")} of ${count(p.computers.people, "person", "people")} on agents' computers. Copy out what you want to keep first.`);
    h += L(`Stays: people, roles, sign-ins, records, files${p.memory.stay ? `, ${count(p.memory.stay, "thing")} people told Vyre` : ""}. A backup is made and checked first.`, "g");
    if (p.files.length) h += L(`${count(p.files.length, "file")} in agents' folders move to a folder of the person who kept them. ${moved.length ? pw(show ? "Hide" : "Show where", "wp-files", "", "q") : ""}`, "g");
    if (show) h += moved.map((x) => L(`${E(x.from!)} moves to ${E(x.to!)}`, "g")).join("");
    return h;
  }

  function startFresh(): string {
    if (!mine() || !fresh) return "";
    let h = `<p class="vs-sub">Start fresh</p>`;
    const last = fresh.last;
    if (last && last.doneAt === undefined) return h + L(`Starting fresh: ${count(last.agentsLeft, "agent")} and ${count(last.chatsLeft, "chat")} still to go. You can close this page; it goes on.`);
    if (last?.doneAt !== undefined) return h + L(`Started fresh ${E(fmtAt(last.doneAt))}. A backup was kept. Reload Vyre to set up your own new agent.`);
    if (started) return h + L("It has started. Open this page again in a few minutes to see that it is done.");
    h += L("Delete everybody's agents and chats, and keep the rest.", "g");
    if (!asking) return h + L(pw("See what would go", "wp-fresh", "", "q")) + (said ? L(E(said)) : "");
    h += goes(fresh);
    h += busy ? L("Making a backup and checking it. This can take a few minutes. Keep this page open.")
      : box(`Delete everybody's agents and chats for good? Type ${E(company)} to confirm: ${inp("wptyped", company, typed)}`, `${btn("Start fresh", "wp-freshgo", "", "pri")} ${pw("Cancel", "wp-freshx", "", "q")}`);
    return said ? h + L(E(said)) : h;
  }

  async function begin(): Promise<void> {
    if (busy || !asking || !fresh) return;
    if (typed.trim() !== company.trim()) { said = `Type ${company} exactly.`; return redraw(); }
    busy = true; said = ""; turn++; redraw();
    try { await act("settings.fresh-run", { space: fresh.space, confirm: true }); started = true; } catch (e) { said = `It did not start. ${why(e)}`.trim(); }
    // also after a failure: an answer lost on the way can still have started it
    await look();
    busy = false; asking = false; typed = "";
    redraw();
  }

  /** The erase and start-fresh parts, or "" when this person may see neither. */
  function html(): string {
    if (!read) { void load(); return ""; }
    return erase() + startFresh();
  }

  /** A press on a thing of these parts (data-a starts "wp-", given without it). */
  function press(name: string, id: string): void {
    if (busy) return;
    if (name === "find") void find();
    else if (name === "tick") { if (include.has(id)) include.delete(id); else include.add(id); review = null; }
    else if (name === "review") {
      note = !chosen().length ? "Choose at least one thing to erase." : heldAny() && !reason.trim() ? "Say why the legal hold is overridden." : "";
      review = note ? null : nonce();
    } else if (name === "back") review = null;
    else if (name === "cancel") forget();
    else if (name === "go") void wipe();
    else if (name === "more") void ask("settings.erasures", { cursor: next }).then((out: Dyn) => { if (!out) return; past = [...(past ?? []), ...out.erasures]; next = out.next ?? ""; redraw(); });
    else if (name === "fresh") { asking = true; typed = ""; said = ""; void look(); }
    else if (name === "freshx") { asking = false; said = ""; }
    else if (name === "files") show = !show;
    else if (name === "freshgo") void begin();
    redraw();
  }

  /** Typed into a field of these parts. A change to who is looked for drops the list that was found. */
  function input(key: string, value: string): void {
    if (key === "wpreason") { reason = value; review = null; }
    else if (key === "wptyped") typed = value;
    else {
      const k = ({ wpname: "name", wpemail: "email", wpphone: "phone" } as const)[key as "wpname"];
      if (!k || who[k] === value) return;
      who[k] = value;
      if (finding) { forget(); redraw(); }
    }
  }

  return { load: () => (read ? load() : Promise.resolve()), html, press, input };
}
