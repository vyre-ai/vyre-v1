// How long things are kept, and legal holds, on the Storage and backup page of a real company (were Console > Retention and Holds).
// A person the server does not let read a part does not see that part. Anything that can delete or stop deleting asks first.
import type { Dyn } from "./dyn.ts";
import { esc as E } from "./esc.ts";
import { held } from "./held.ts";

interface Kind { key: string; title: string; value: string; default: string; overridden?: boolean; holdable?: boolean; perRecordType?: Record<string, string> }
interface Job { kind: string; state: string; lastRunAt?: number; nextRunAt?: number; lastRemoved?: number; lastSkippedOnHold?: number }
interface Target { kind: string; id: string }
// The server names some kinds with the rule written into the name. The rule is already said beside each, so the screen uses the plain name.
const PLAIN: Record<string, string> = { audit: "Audit entries", file_versions: "File versions", logs: "Logs", events: "Events", backups: "Backups", records: "Records" };
const plainKinds = (list: Kind[]): Kind[] => list.map((k) => ({ ...k, title: PLAIN[k.key] ?? k.title }));
interface Hold { target: Target; title: string; reason: string; by: string; at: number }
type Asking = { what: "set"; value: string } | { what: "reset" } | { what: "run" };

const why = (e: unknown): string => String((e as { message?: unknown } | null)?.message ?? "").trim();
const UNIT: Record<string, [string, string]> = { d: ["day", "days"], w: ["week", "weeks"], m: ["month", "months"], y: ["year", "years"] };
const KIND_WORD: Record<string, string> = { person: "Person", file: "File", folder: "Folder", channel: "Channel", thread: "Chat" };
const span = (t: string): string | null => { const m = /^(\d+)([dwmy])$/.exec(t); return m ? `${m[1]} ${UNIT[m[2]!]![Number(m[1]) === 1 ? 0 : 1]}` : null; };

/** A keep-for value in words: "90d" is "90 days", tiers such as "14d+daily90d" are told in order. */
export function keptFor(raw: string): string {
  const v = raw.trim();
  if (v === "forever") return "forever";
  if (v === "per_policy") return "as long as its own schedule says";
  const tiers = v.split("+");
  const parts = tiers.map((t, i) => {
    const plain = span(t);
    if (plain) return i > 0 ? `then all for ${plain}` : tiers.length > 1 ? `all for ${plain}` : plain;
    const m = /^(daily|weekly|monthly|yearly)(\d+[dwmy])?$/.exec(t);
    return m ? `${i > 0 ? "then " : ""}${m[1]}${m[2] ? ` for ${span(m[2])}` : ""}` : null;
  });
  return parts.includes(null) ? "by a custom rule" : parts.join(", ");
}

/** `c` carries what the page draws with and reads through (settings.ts). */
export function makeKeeping(c: Dyn) {
  const { ask, act, redraw, L, pw, btn, inp, fmtAt, nonce } = c;
  let read = false, loading = false;
  let kinds: Kind[] | null = null, jobs: Job[] = [], types: { key: string; title: string }[] = [];
  let holds: Hold[] | null = null, next = "", names: { id: string; name: string }[] = [];
  let open = "", type = "", asking: Asking | null = null, busy = false, note = "", noteAt = "";
  const f = { n: "", unit: "d" };
  const hold = { form: false, q: "", reason: "", found: null as (Target & { title: string })[] | null, pick: null as (Target & { title: string }) | null, review: false, release: "" };
  let turn = 0;

  async function load(): Promise<void> {
    if (loading) return;
    loading = true;
    const [ret, job, shape, list, people] = await Promise.all([ask("settings.retention"), ask("settings.retention-jobs"), ask("settings.record-types"), ask("settings.holds"), ask("settings.people")]);
    kinds = ret?.kinds ? plainKinds(ret.kinds) : null;
    jobs = job?.jobs ?? [];
    types = shape?.types ?? [];
    holds = list?.holds ?? null;
    next = list?.next ?? "";
    names = (people?.principals ?? []).map((p: Dyn) => ({ id: String(p.id), name: String(p.name) }));
    read = true; loading = false;
    redraw();
  }

  /** One thing at a time. A refusal says what did not happen and why, next to what was pressed. */
  async function run(at: string, failed: string, done: string, go: () => Promise<unknown>): Promise<boolean> {
    if (busy) return false;
    busy = true; note = ""; noteAt = at; redraw();
    let ok = false;
    try { const waits = held(await go()); note = waits ?? done; ok = !waits; } catch (e) { note = `${failed} ${why(e)}`.trim(); }
    busy = false;
    await load();
    return ok;
  }

  const box = (...lines: string[]): string => `<div class="vs-d">${lines.filter(Boolean).map((t) => L(t)).join("")}</div>`;
  const said = (at: string): string => (note && noteAt === at ? L(E(note)) : "");
  const row = (key: string): Kind | undefined => kinds?.find((k) => k.key === key);
  const inForce = (k: Kind): string => (type ? k.perRecordType?.[type] ?? k.value : k.value);
  const typeName = (key: string): string => types.find((t) => t.key === key)?.title ?? key;

  function choose(k: Kind): void {
    const m = /^(\d+)([dwmy])$/.exec(inForce(k));
    f.n = m?.[1] ?? ""; f.unit = m?.[2] ?? "d";
  }

  function editor(k: Kind): string {
    const id = `data-id="${E(k.key)}"`;
    const no = pw("Back", "kp-no", "", "q");
    let h = "";
    if (k.key === "records" && types.length) {
      const opts = [{ key: "", title: "All records" }, ...types].map((t) => `<option value="${E(t.key)}"${t.key === type ? " selected" : ""}>${E(t.title)}</option>`).join("");
      h += L(`For <select class="vs-in" data-in="kptype" aria-label="Which records">${opts}</select>`);
    }
    const what = E(type ? typeName(type) : k.title);
    if (asking?.what === "set") return h + box(`${what}: kept ${E(keptFor(inForce(k)))} now, ${E(keptFor(asking.value))} after this.`, asking.value === "forever" ? "" : "Anything older than that is deleted the next time the clean-up runs. Things on legal hold stay.", `${btn(busy ? "Working" : "Apply", "kp-setgo", id, "pri")} ${no}`);
    if (asking?.what === "reset") return h + box(`Go back to the default for ${what}, ${E(keptFor(k.default))}?`, `${btn("Use the default", "kp-resetgo", id, "pri")} ${no}`);
    if (asking?.what === "run") return h + box(`Run the clean-up for ${E(k.title)} now?`, "It deletes what is older than the time above. Things on legal hold stay.", `${btn("Run it now", "kp-rungo", id, "pri")} ${no}`);
    const units = Object.entries(UNIT).map(([u, [, many]]) => pw(many, "kp-unit", `data-id="${u}" aria-pressed="${f.unit === u}"`, f.unit === u ? "on" : "q")).join(", ");
    h += L(`Keep it for ${inp("kpn", "90", f.n)} ${units}`);
    h += L(`${btn("Review", "kp-review", id, "pri")} ${pw("Keep forever", "kp-forever", id, "q")} ${k.overridden || type ? pw("Use the default", "kp-reset", id, "q") : ""} ${pw("Run the clean-up now", "kp-run", id, "q")}`);
    const job = jobs.find((j) => j.kind === k.key);
    if (job) h += L(`${job.state === "running" ? "A clean-up is running." : job.state === "failed" ? "The last clean-up failed." : ""} ${job.lastRunAt ? `Last run ${E(fmtAt(job.lastRunAt))}: ${Number(job.lastRemoved ?? 0)} deleted, ${Number(job.lastSkippedOnHold ?? 0)} kept by a legal hold.` : "It has not run yet."}${job.nextRunAt ? ` Next ${E(fmtAt(job.nextRunAt))}.` : ""}`, "g");
    return h;
  }

  function retention(): string {
    if (!kinds) return "";
    let h = `<p class="vs-sub">How long things are kept</p>`;
    for (const k of kinds) {
      const each = Object.entries(k.perRecordType ?? {}).map(([t, v]) => `${E(typeName(t))} ${E(keptFor(v))}`).join(", ");
      h += L(`${E(k.title)}: ${E(keptFor(k.value))}${each ? `. ${each}` : ""}. ${pw(open === k.key ? "Close" : "Change", "kp-open", `data-id="${E(k.key)}" aria-expanded="${open === k.key}"`, "q")}`, "g");
      if (open === k.key) h += `<div class="vs-d">${editor(k)}${said("keep")}</div>`;
    }
    return h;
  }

  const byName = (id: string): string => names.find((p) => p.id === id)?.name ?? "someone";
  const keyOf = (t: Target): string => `${t.kind}:${t.id}`;

  function holdForm(): string {
    if (hold.review && hold.pick) return box(`Put ${E(hold.pick.title)} on legal hold?`, "It stops expiring and can not be deleted or erased until the hold is released.", `${btn(busy ? "Working" : "Place the hold", "kp-placego", "", "pri")} ${pw("Back", "kp-placeback", "", "q")}`);
    let h = L(`What to keep: ${inp("kpq", "A person, file, folder, channel or chat", hold.q)} ${pw("Find", "kp-find", "", "q")}`);
    if (hold.found) h += hold.found.length ? L(hold.found.slice(0, 8).map((x, i) => pw(`${E(x.title)} (${KIND_WORD[x.kind]?.toLowerCase() ?? E(x.kind)})`, "kp-pick", `data-id="${i}" aria-pressed="${hold.pick === x}"`, hold.pick === x ? "on" : "q")).join(", ")) : L("Nothing found.", "g");
    h += L(`Why: ${inp("kpreason", "For example, the Acme dispute", hold.reason)}`);
    h += L(`${btn("Review", "kp-placereview", "", "pri")} ${pw("Cancel", "kp-placex", "", "q")}`);
    return `<div class="vs-d">${h}</div>`;
  }

  function legalHolds(): string {
    if (!holds) return "";
    let h = `<p class="vs-sub">Legal holds</p>`;
    if (!holds.length) h += L("Nothing is on legal hold.", "g");
    for (const x of holds) {
      const key = E(keyOf(x.target));
      h += L(`${E(x.title)} (${KIND_WORD[x.target.kind]?.toLowerCase() ?? E(x.target.kind)}): ${E(x.reason)}. By ${E(byName(x.by))}, ${E(fmtAt(x.at))}. ${pw("Release", "kp-release", `data-id="${key}"`, "q")}`, "g");
      if (hold.release === keyOf(x.target)) h += box(`Release the hold on ${E(x.title)}?`, "It can then expire or be erased again, by the rules above.", `${btn("Release it", "kp-releasego", `data-id="${key}"`, "pri")} ${pw("Keep the hold", "kp-releaseno", "", "q")}`);
    }
    if (next) h += L(pw("Show more holds", "kp-more", "", "q"));
    h += hold.form ? holdForm() : L(pw("Place a legal hold", "kp-place"));
    return h + said("hold");
  }

  /** The retention and hold parts, or "" when this person may see neither. */
  function html(): string {
    if (!read) { void load(); return L("Reading what is kept.", "g"); }
    return retention() + legalHolds();
  }

  async function find(): Promise<void> {
    const q = hold.q.trim(), mine = ++turn;
    if (!q) return;
    const [hits, folders] = await Promise.all([ask("settings.search", { q }), ask("settings.folder-search", { q })]);
    if (mine !== turn) return;
    const all: (Target & { title: string })[] = [
      ...names.filter((p) => p.name.toLowerCase().includes(q.toLowerCase())).map((p) => ({ kind: "person", id: p.id, title: p.name })),
      ...(folders?.folders ?? []).map((x: Dyn) => ({ kind: "folder", id: String(x.folderId), title: String(x.name) })),
      ...(hits?.hits ?? []).map((x: Dyn) => ({ kind: x.kind === "chat" ? "thread" : String(x.kind), id: String(x.id), title: String(x.title) })),
    ].filter((x) => x.kind in KIND_WORD);
    hold.found = [...new Map(all.map((x) => [keyOf(x), x])).values()];
    hold.pick = null;
    redraw();
  }

  async function moreHolds(): Promise<void> {
    const out = await ask("settings.holds", { cursor: next });
    if (!out) return;
    holds = [...(holds ?? []), ...out.holds];
    next = out.next ?? "";
    redraw();
  }

  const closeForm = (): void => { turn++; Object.assign(hold, { form: false, q: "", reason: "", found: null, pick: null, review: false }); };
  const input0 = (kind: string): Record<string, string> => ({ kind, ...(type ? { recordType: type } : {}) });

  /** A press on a thing of these parts (data-a starts "kp-", given without it). Every "go" needs its question to be up. */
  function press(name: string, id: string): void {
    if (busy) return;
    const k = row(id);
    if (name === "open") { open = open === id ? "" : id; type = ""; asking = null; note = ""; if (k && open) choose(k); }
    else if (name === "unit") f.unit = id;
    else if (name === "no") asking = null;
    else if (name === "review") {
      if (!/^[1-9]\d{0,3}$/.test(f.n.trim())) { note = "Give a whole number, like 90."; noteAt = "keep"; }
      else { note = ""; asking = { what: "set", value: `${f.n.trim()}${f.unit}` }; }
    } else if (name === "forever") { note = ""; asking = { what: "set", value: "forever" }; }
    else if (name === "reset" || name === "run") { note = ""; asking = { what: name }; }
    else if (name === "setgo" && asking?.what === "set" && open === id) {
      const value = asking.value; asking = null;
      void run("keep", "Not changed.", "Changed.", () => act("settings.retention-set", { ...input0(id), value }));
    } else if (name === "resetgo" && asking?.what === "reset" && open === id) {
      asking = null;
      void run("keep", "Not changed.", "Back to the default.", () => act("settings.retention-reset", input0(id)));
    } else if (name === "rungo" && asking?.what === "run" && open === id) {
      asking = null;
      void run("keep", "The clean-up did not start.", "The clean-up has started.", () => act("settings.retention-run", { kind: id, idempotencyKey: nonce() }));
    } else if (name === "place") { hold.form = true; note = ""; }
    else if (name === "placex") closeForm();
    else if (name === "find") void find();
    else if (name === "pick") hold.pick = hold.found?.[Number(id)] ?? null;
    else if (name === "placereview") {
      note = !hold.pick ? "Find what to keep and pick it." : !hold.reason.trim() ? "Say why." : "";
      noteAt = "hold"; hold.review = !note;
    } else if (name === "placeback") hold.review = false;
    else if (name === "placego" && hold.review && hold.pick) {
      const target = { kind: hold.pick.kind, id: hold.pick.id };
      void run("hold", "The hold was not placed.", "The hold is in place.", () => act("settings.hold-place", { target, reason: hold.reason.trim() })).then((ok) => { if (ok) { closeForm(); redraw(); } });
    } else if (name === "release") { hold.release = id; note = ""; }
    else if (name === "releaseno") hold.release = "";
    else if (name === "releasego" && hold.release === id) {
      const at = holds?.find((x) => keyOf(x.target) === id);
      hold.release = "";
      if (at) void run("hold", "The hold was not released.", "Released.", () => act("settings.hold-release", { target: at.target }));
    } else if (name === "more") void moreHolds();
    redraw();
  }

  /** Typed into, or chosen in, a field of these parts. */
  function input(key: string, value: string): void {
    if (key === "kpn") f.n = value;
    else if (key === "kpq") hold.q = value;
    else if (key === "kpreason") hold.reason = value;
    else if (key === "kptype" && value !== type) { type = value; asking = null; const k = row(open); if (k) choose(k); redraw(); }
  }

  return { load: () => (read ? load() : Promise.resolve()), html, press, input };
}
