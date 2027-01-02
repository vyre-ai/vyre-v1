// The Settings tab of a kept automation: who is told when it fails, when, where, and who else is told if it keeps failing. Every press saves at once.
import { said } from "./one-run.ts";
import { E } from "./words.ts";
import { openShare, whoCanSee } from "../share/index.ts";
import type { Host } from "./host.ts";
import type { Alerts } from "./queries.ts";

export interface AlertState {
  id: string;
  alerts?: Alerts;
  personal?: boolean;
  names?: Record<string, string>;
  /** Everyone who can be added. */
  picks?: Array<{ kind: "person" | "group" | "role"; id: string; name: string }>;
  channels?: Array<{ id: string; name: string }>;
  /** Which list of names is open: who is told, or the next step. */
  adding?: "who" | "step" | undefined;
  /** Hours chosen for the next step. */
  hours?: number;
  busy?: boolean;
  failed?: string;
  note?: string;
  /** What the Share window changed, and whether it can still be taken back. */
  shared?: string;
  undo?: boolean;
  /** Who can see it as the page finds it. */
  seen?: string;
}

const ROW = [2, 3, 5, 10];
const HOURS = [1, 2, 4, 8, 24, 48];
const MAX = 5;
const after = (h: number): string => (h >= 24 ? `${h / 24} day${h === 24 ? "" : "s"}` : `${h} hour${h === 1 ? "" : "s"}`);
const chip = (a: string, k: string, label: string, on: boolean): string =>
  `<button class="rn-w${on ? " on" : ""}" data-a="${a}" data-k="${E(k)}" aria-pressed="${on}">${E(label)}</button>`;
// laid out like a Settings page: a quiet heading, lines with room between them, and underlined words to press
const head = (title: string): string => `<h3 class="rn-ah">${title}</h3>`;
const line = (body: string, quiet = false): string => `<p class="rn-al${quiet ? " g" : ""}">${body}</p>`;
const word = (a: string, k: string, label: string): string => `<button class="rn-w" data-a="${a}"${k ? ` data-k="${k}"` : ""}>${label}</button>`;
const group = (title: string, body: string): string => `<div class="rn-ag"><span class="rn-agk">${title}</span><div class="rn-ags">${body}</div></div>`;

export function alertsHtml(s: AlertState | undefined, canChange: boolean): string {
  if (!s) return line("Reading its settings.", true);
  // sharing does not wait for the failure settings to be read
  const seen = s.shared || s.seen;
  const sharing = `${head("Who can see and change it")}${line(`${seen ? `<span role="status">${E(seen)}</span> ` : ""}${seen && s.undo ? `${word("alundo", "", "Undo")} ` : ""}${word("alshare", "", "Choose people")}`)}`;
  const al = s.alerts;
  if (!al) return `<div class="rn-set">${sharing}${line(E(s.failed ?? "Reading its settings."), true)}</div>`;
  const name = (id: string): string => s.names?.[id] ?? "Someone";
  const remove = (a: string, k: string, who: string): string =>
    canChange ? `<button class="rn-w" data-a="${a}" data-k="${E(k)}" aria-label="Remove ${E(who)}">Remove</button>` : "";
  const pickList = (a: string, taken: (id: string) => boolean): string => {
    const rows = (s.picks ?? []).filter((p) => !taken(p.id));
    return rows.length
      ? `<div class="rn-ags">${rows.map((p) => chip(a, `${p.kind}:${p.id}`, p.kind === "person" ? p.name : `${p.name} (${p.kind})`, false)).join("")}</div>`
      : line("Nobody else to add.", true);
  };
  const who = s.personal
    ? `<span>Only its owner is told. It is a personal automation.</span>`
    : al.who
        .map((w) => `<span class="rn-one">${E(name(w.id))}${al.who.length > 1 ? ` ${remove("alwho", `${w.kind}:${w.id}`, name(w.id))}` : ""}</span>`)
        .join("") +
      (canChange ? word("aladd", "who", "Add someone") : "");
  const whoPick = !s.personal && s.adding === "who" ? pickList("alperson", (id) => al.who.some((w) => w.id === id)) : "";
  const every = al.when.mode === "every";
  const when = chip("alwhen", "every", "Every failure", every) + ROW.map((n) => chip("alwhen", String(n), `${n} in a row`, !every && (al.when.n ?? 2) === n)).join("");
  const where =
    chip("alwhere", "needsYou", "Needs you", al.where.needsYou) +
    chip("alwhere", "dm", "Direct message", al.where.dm) +
    (s.channels ?? []).map((c) => chip("alchan", c.id, `#${c.name}`, al.where.channelId === c.id)).join("");
  const steps = al.escalation
    .map((e, i) => line(`After ${after(e.afterHours)}, ${E(name(e.to.id))} is told as well. ${remove("alstep", String(i), name(e.to.id))}`))
    .join("");
  const adding =
    s.adding !== "step"
      ? ""
      : group("After", HOURS.map((h) => chip("alhours", String(h), after(h), s.hours === h)).join("")) +
        line(s.personal ? "Who is told then? They get its name and how long ago it failed." : "Who is told then?", true) +
        pickList("alto", () => false);
  const more = !canChange || al.escalation.length >= MAX ? "" : word("aladd", "step", "Add a step");
  const kept = steps ? `${steps}${more ? line(more) : ""}` : line(`Nobody else is told. ${more}`);
  return `<div class="rn-set">${sharing}<fieldset class="rn-alerts"${canChange && !s.busy ? "" : " disabled"} style="border:0;padding:0;margin:0;min-width:0">
    ${head("If it fails")}${group("Who is told", who)}${whoPick}${group("When", when)}${group("Where", where)}
    ${head("If it keeps failing")}${kept}${adding}
    ${s.note ? `<p class="rn-l g" role="status">${E(s.note)}</p>` : ""}</fieldset></div>`;
}

const subject = (key: string): { kind: "person" | "group" | "role"; id: string } => {
  const at = key.indexOf(":");
  return { kind: key.slice(0, at) as "person", id: key.slice(at + 1) };
};

/** The one change a press asks for, or null when it only opens or shuts a list. */
export function changed(s: AlertState, what: string, key: string): Alerts | null {
  const al = s.alerts!;
  if (what === "alwhen") return { ...al, when: key === "every" ? { mode: "every" } : { mode: "after_n", n: Number(key) } };
  if (what === "alwhere") {
    const f = key as "needsYou" | "dm";
    return { ...al, where: { ...al.where, [f]: !al.where[f] } };
  }
  if (what === "alchan") {
    const { channelId, ...rest } = al.where;
    return { ...al, where: channelId === key ? rest : { ...rest, channelId: key } };
  }
  if (what === "alperson") return { ...al, who: [...al.who, subject(key)] };
  if (what === "alwho") return { ...al, who: al.who.filter((w) => `${w.kind}:${w.id}` !== key) };
  if (what === "alstep") return { ...al, escalation: al.escalation.filter((_, i) => i !== Number(key)) };
  if (what === "alto") return { ...al, escalation: [...al.escalation, { to: subject(key), afterHours: s.hours ?? 1 }].sort((a, b) => a.afterHours - b.afterHours) };
  return null;
}

export function makeAlerts(h: Host, automationId: () => string): { load(): Promise<void>; press(what: string, key: string): void; close(): void } {
  const load = async (): Promise<void> => {
    const id = automationId();
    if (h.S.alerts?.id !== id) h.S.alerts = { id };
    const s = h.S.alerts;
    // it does not hold up the failure settings, and a server that will not say leaves the line out
    void whoCanSee(h.ctx().data, { type: "automation", id }).then(
      (said) => {
        s.seen = said;
        if (h.S.alerts === s) h.R();
      },
      () => {},
    );
    const get = (what: "run.people" | "run.groups" | "run.roles" | "run.channels") => h.ctx().data.get(what, {}).catch(() => ({ names: {}, people: [], rows: [] }));
    try {
      const [got, people, groups, roles, channels] = (await Promise.all([
        h.ctx().data.get("run.alerts", { id }),
        get("run.people"),
        get("run.groups"),
        get("run.roles"),
        get("run.channels"),
      ])) as [
        { alerts: Alerts; personal: boolean },
        { names: Record<string, string>; people: Array<{ id: string; name: string }> },
        { rows: Array<{ id: string; name: string }> },
        { rows: Array<{ id: string; name: string }> },
        { rows: Array<{ id: string; name: string }> },
      ];
      s.alerts = got.alerts;
      s.personal = got.personal;
      s.picks = [
        ...(people.people ?? []).map((p) => ({ kind: "person" as const, ...p })),
        ...(groups.rows ?? []).map((p) => ({ kind: "group" as const, ...p })),
        ...(roles.rows ?? []).map((p) => ({ kind: "role" as const, ...p })),
      ];
      s.names = { ...people.names, ...Object.fromEntries(s.picks.map((p) => [p.id, p.name])) };
      s.channels = channels.rows ?? [];
      delete s.failed;
    } catch (e) {
      s.failed = said(e, "Its settings could not be read.");
    }
    if (h.S.alerts === s) h.R();
  };

  const save = async (s: AlertState, next: Alerts): Promise<void> => {
    const was = s.alerts;
    s.alerts = next;
    s.busy = true;
    delete s.adding;
    delete s.note;
    h.R();
    try {
      await h.act("run.setAlerts", { id: s.id, alerts: next });
      s.note = "Saved.";
    } catch (e) {
      s.alerts = was!;
      s.note = said(e, "Nothing was changed.");
    }
    s.busy = false;
    h.R();
  };

  let window_: { close(): void } | null = null;
  let back: (() => Promise<string>) | undefined;
  const share = (s: AlertState): void => {
    window_?.close();
    window_ = openShare({
      host: h.el.parentElement ?? h.el, // beside the page, so a redraw does not take it away
      ctx: h.ctx,
      what: { resource: { type: "automation", id: s.id }, name: h.S.b.loops.find((l) => l.id === s.id)?.tl ?? "this automation" },
      said: (text, undo) => {
        back = undo;
        s.shared = text;
        s.undo = !!undo;
        h.R();
      },
      closed: () => {
        window_ = null;
      },
    });
  };
  const undo = async (s: AlertState): Promise<void> => {
    const run = back;
    back = undefined;
    s.undo = false;
    try {
      s.shared = (await run?.()) ?? "";
    } catch (e) {
      s.shared = said(e, "It could not be taken back.");
    }
    h.R();
  };

  return {
    load,
    close: () => window_?.close(),
    press(what, key) {
      const s = h.S.alerts;
      if (!s) return;
      if (what === "alshare") return share(s);
      if (what === "alundo") return void undo(s);
      if (!s.alerts || s.busy) return;
      if (what === "aladd") {
        s.adding = s.adding === key ? undefined : (key as "who");
        s.hours = [...HOURS].find((x) => x > (s.alerts!.escalation.at(-1)?.afterHours ?? 0)) ?? 48;
        delete s.note;
        return h.R();
      }
      if (what === "alhours") {
        s.hours = Number(key);
        return h.R();
      }
      const next = changed(s, what, key);
      if (next) void save(s, next);
    },
  };
}
