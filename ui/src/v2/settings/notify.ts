// Notifications on a real company: what reaches you and where, the email nudge, quiet hours, who covers you while away, and what is muted.
// The Away switch itself is drawn by ntPanel (parts-pages.ts), above this part.
import type { Dyn } from "./dyn.ts";
import { esc as E } from "./esc.ts";

type Channel = "desktop" | "phone" | "email";
interface Kind { key: string; level: string; title: string; mine?: { channels?: Channel[] } }
interface Quiet { on: boolean; from: string; to: string; needs: boolean }
interface Target { kind: "person" | "agent" | "channel" | "record" | "thread"; id: string }
interface Row { key: string; value: unknown }
interface Named { id: string; name: string }
type Part = "kinds" | "rows" | "quiet" | "away" | "muted";

const CHANNELS: readonly [Channel, string][] = [["desktop", "Desktop"], ["phone", "Phone"], ["email", "Email"]];
/** A kind's own title is the text of the notice, with blanks in it, so each kind has a name here. */
const LABELS: Readonly<Record<string, string>> = {
  "approval.requested": "Needs you", "unblock.requested": "Someone is blocked on you", "answer.requested": "Needs your answer",
  "approval.backstop": "Still waiting on you", dm: "Direct messages", mention: "Mentions", "call.incoming": "Incoming calls",
  "agent.blocked": "An agent is blocked", "agent.task_finished": "Agent finished a task", "incident.owned": "Incidents you own",
  "task.assigned": "Tasks given to you", "task.turn": "A task that now waits for you", "task.returned": "A task sent back to you",
  "task.finished": "Tasks finished", "task.due": "Tasks due", "task.reminder": "Reminders you asked for",
  "task.unseen": "Tasks nobody has seen", "task.waiting": "A task still waiting on you", "reply.followed": "Replies to you",
  "reply.thread": "Replies in a chat", "digest.away": "While you were away", "run.failed": "Routines that failed",
  "access.requested": "Requests for access", "access.decided": "Answers to your access requests", "item.shared": "Things shared with you",
  "sync.attention": "A device needs attention", "health.degraded": "Something is down", "hook.asked": "A rule stopped something",
  "member.joined": "People who joined", "member.join_requested": "People asking to join", "limit.hit": "A limit was reached",
  "rule.broken": "A Watchdog rule was broken", "machine.alert": "Machine alerts", "license.reminder": "Time to enter the license code",
  "numbers.review": "Meanings waiting for a yes", "ci.paused": "Builds paused", "space.deletion_scheduled": "Space deletion scheduled",
  "space.deletion_cancelled": "Space deletion cancelled", "setup.used": "Setup access was used", "vault.key_expiring": "A key about to expire",
};
/** Sent to owners and admins only. */
const ADMIN = new Set(["space.deletion_scheduled", "space.deletion_cancelled", "ci.paused", "member.join_requested", "limit.hit", "machine.alert", "license.reminder", "numbers.review", "hook.asked"]);
/** Nothing sends these yet, so a switch for one would change nothing. */
const UNSENT = new Set(["conflict.needs_you", "mention.thread", "problem.report"]);
const SWITCHES: readonly [string, string, string][] = [
  ["notifications.email_backstop", "Email me if an approval waits", "One email once it has waited 4 hours."],
  ["notifications.routines_all", "Tell me when routines succeed", "Failures always reach you."],
];
const MUTED: Readonly<Record<Target["kind"], [string, string]>> = {
  person: ["Person", "A person"], agent: ["Agent", "An agent"], channel: ["Channel", "A channel"], record: ["Record", "A record"], thread: ["Chat", "A chat"],
};
const QUIET = "notifications.quiet_hours", HAND = "notifications.hand_needs_you_to";
const HALF_HOURS = Array.from({ length: 48 }, (_, i) => `${String(Math.floor(i / 2)).padStart(2, "0")}:${i % 2 ? "30" : "00"}`);

const label = (k: Kind): string => LABELS[k.key] ?? k.title.replace(/:\s*\{\{\w+\}\}$/, "").replace(/\{\{(\w+)\}\}/g, (_, w: string) => (w === "from" ? "Someone" : "something"));
const channelsOf = (k: Kind): Channel[] => k.mine?.channels ?? (k.level === "interrupt" ? ["desktop", "phone"] : []);
const list = <T>(v: unknown): T[] | null => (Array.isArray(v) ? (v as T[]) : null);

/** `c` carries what the page draws with and reads through (settings.ts). */
export function makeNotify(c: Dyn) {
  const { ask, act, redraw, L, pw } = c;
  let kinds: Kind[] | null = null, rows: Row[] | null = null, mutes: { target: Target }[] | null = null, read = false;
  let space: { kind?: string; role?: string } | null = null, people: Named[] | null = null, meId = "";
  const names = new Map<string, string>();
  let note: { at: Part; text: string } | null = null;

  async function load(): Promise<void> {
    const [k, r, m, s, p, a, t, me] = await Promise.all(["settings.notify-kinds", "settings.notify-rows", "settings.notify-mutes", "settings.notify-space", "settings.people", "settings.agents", "settings.chats", "session.me"].map((q) => ask(q)));
    kinds = list<Kind>(k?.kinds);
    rows = list<Row>(r?.rows);
    mutes = list<{ target: Target }>(m?.mutes);
    space = s ?? null;
    people = list<Named>(p?.principals);
    meId = String(me?.id ?? "");
    for (const x of [...(people ?? []), ...(list<Named>(a?.principals) ?? [])]) names.set(x.id, x.name);
    for (const x of list<{ threadId: string; title?: string }>(t?.threads) ?? []) if (x.title) names.set(x.threadId, x.title);
    read = true;
    redraw();
  }

  /** Shown as done at once; a refusal says why and reads back what the server has. */
  function send(at: Part, name: string, input: unknown): void {
    note = null;
    redraw();
    void Promise.resolve(act(name, input)).catch(async (e: unknown) => {
      note = { at, text: String((e as { message?: unknown } | null)?.message ?? "").trim() || "That did not save." };
      await load();
    });
  }

  const rowOf = (key: string): Row | undefined => rows?.find((r) => r.key === key);
  function set(at: Part, key: string, value: unknown): void {
    const r = rowOf(key);
    if (!r) return;
    r.value = value;
    send(at, "settings.notify-set", { key, value });
  }

  const head = (t: string): string => `<p class="vs-sub">${t}</p>`;
  const said = (at: Part): string => (note?.at === at ? L(E(note.text)) : "");
  const line = (name: string, control: string): string => `<div class="vs-sr"><span>${name}</span>${control}</div>`;
  const sw = (on: boolean, name: string, a: string, attrs = ""): string =>
    line(name, `<button class="vs-sw${on ? " on" : ""}" role="switch" aria-checked="${on}" aria-label="${name}" data-a="${a}" ${attrs}><i></i></button>`);
  const select = (key: string, name: string, options: readonly [string, string][], now: string): string =>
    line(name, `<span><select class="vs-in" data-in="${key}" aria-label="${name}">${options.map(([v, t]) => `<option value="${E(v)}"${v === now ? " selected" : ""}>${E(t)}</option>`).join("")}</select></span>`);

  function kindsPart(): string {
    const h = head("Notify me on");
    if (!kinds) return h + L("This list could not be loaded.", "g") + L(pw("Try again", "nf-again"));
    const admin = ["owner", "admin"].includes(String(space?.role ?? "").toLowerCase());
    const sent = kinds.filter((k) => !UNSENT.has(k.key) && (admin || !ADMIN.has(k.key)));
    return h + L("With none picked, it only adds a dot.", "g") + said("kinds") + `<div class="vs-srl">${sent.map((k) => {
      const now = channelsOf(k), name = E(label(k));
      return line(name, `<span>${CHANNELS.map(([ch, t]) => pw(t, "nf-chan", `data-id="${E(k.key)}:${ch}" aria-pressed="${now.includes(ch)}" aria-label="${name}, ${t}"`, now.includes(ch) ? "on" : "q")).join(" ")}</span>`);
    }).join("")}</div>`;
  }

  function switches(): string {
    const shown = SWITCHES.filter(([key]) => rowOf(key));
    return said("rows") + shown.map(([key, name, help]) => `<div class="vs-srl">${sw(rowOf(key)!.value === true, name, "nf-row", `data-id="${key}"`)}</div>${L(help, "g")}`).join("");
  }

  function quietPart(): string {
    const q = rowOf(QUIET)?.value as Quiet | undefined;
    if (!q) return "";
    const times = (now: string): [string, string][] => (HALF_HOURS.includes(now) ? HALF_HOURS : [...HALF_HOURS, now].sort()).map((t) => [t, t]);
    let h = sw(q.on, "Quiet hours", "nf-quiet");
    if (q.on) h += select("nfFrom", "From", times(q.from), q.from) + select("nfTo", "To", times(q.to), q.to) + sw(q.needs, "Let Needs you through", "nf-needs");
    return head("Quiet hours") + `<div class="vs-srl">${h}</div>` + L("No sounds or alerts between these times. What arrives waits in one summary.", "g") + said("quiet");
  }

  /** Nobody to hand to in a personal space. */
  function awayPart(): string {
    const r = rowOf(HAND);
    if (!r || space?.kind !== "team") return "";
    if (!people) return head("While you are away") + L("People could not be loaded.", "g");
    const now = typeof r.value === "string" ? r.value : "";
    const options: [string, string][] = [["", "Nobody"], ...people.filter((p) => p.id !== meId).map((p): [string, string] => [p.id, p.name])];
    if (!options.some(([v]) => v === now)) options.push([now, "Someone who has left"]);
    return head("While you are away") + `<div class="vs-srl">${select("nfHand", "Send Needs you to", options, now)}</div>` + said("away");
  }

  function mutedPart(): string {
    if (!mutes) return head("Muted") + L("Muted things could not be loaded.", "g");
    if (!mutes.length) return "";
    return head("Muted") + said("muted") + `<div class="vs-srl">${mutes.map(({ target: t }, i) => {
      const [kind, unnamed] = MUTED[t.kind];
      return line(`${E(names.get(t.id) ?? unnamed)}<br><small>${kind}, quiet for now</small>`, pw("Unmute", "nf-unmute", `data-id="${i}"`, "q"));
    }).join("")}</div>`;
  }

  function html(): string {
    if (!read) return L("Reading notifications.", "g");
    if (!kinds && !rows && !mutes) return L("Notifications could not be loaded.") + L(pw("Try again", "nf-again"));
    const rest = rows ? switches() + quietPart() + awayPart() : L("Email and quiet hours could not be loaded.", "g");
    return kindsPart() + rest + mutedPart();
  }

  /** A press on a thing of this part (data-a starts "nf-", given without it). */
  function press(name: string, id: string): void {
    const q = rowOf(QUIET)?.value as Quiet | undefined;
    if (name === "again") { note = null; read = false; redraw(); void load(); }
    else if (name === "chan") {
      const [key, ch] = id.split(":") as [string, Channel];
      const kind = kinds?.find((k) => k.key === key);
      if (!kind) return;
      const was = channelsOf(kind);
      const channels = CHANNELS.map(([x]) => x).filter((x) => (x === ch ? !was.includes(x) : was.includes(x)));
      kind.mine = { channels };
      send("kinds", "settings.notify-level", { kind: key, channels });
    } else if (name === "row") set("rows", id, rowOf(id)?.value !== true);
    else if (name === "quiet" && q) set("quiet", QUIET, { ...q, on: !q.on });
    else if (name === "needs" && q) set("quiet", QUIET, { ...q, needs: !q.needs });
    else if (name === "unmute") {
      const gone = mutes?.[Number(id)];
      if (!gone) return;
      mutes = mutes!.filter((m) => m !== gone);
      send("muted", "settings.notify-unmute", { target: gone.target });
    }
  }

  /** Chosen from a list of this part. */
  function input(key: string, value: string): void {
    const q = rowOf(QUIET)?.value as Quiet | undefined;
    if (key === "nfHand") set("away", HAND, value || null);
    else if (q && (key === "nfFrom" || key === "nfTo")) set("quiet", QUIET, { ...q, [key === "nfFrom" ? "from" : "to"]: value });
  }

  return { load, html, press, input };
}
