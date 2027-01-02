// Teams on the Team page of a real company: a team opens in place and shows who is in it; press a name to move it in or out. A team is named, renamed and given managers here, and deleted after a yes.
import type { Dyn } from "./dyn.ts";
import { esc as E } from "./esc.ts";
import { taken } from "./refused.ts";

interface Ref { kind: string; id: string }
interface Team { id: string; name: string; builtIn: boolean; members: Ref[]; managers?: Ref[] }
interface Who extends Ref { name: string; status?: string }

const why = (e: unknown): string => String((e as { message?: unknown } | null)?.message ?? "").trim();

/** `c` carries what the page draws with and reads through (settings.ts). */
export function makeTeams(c: Dyn) {
  const { ask, act, redraw, L, pw, btn, inp, nonce } = c;
  let teams: Team[] | null = null, all: Who[] = [], manage = false, read = false;
  const f = { open: "", note: "", busy: false, adding: false, name: "", gone: false, renaming: false, leading: false };

  async function load(): Promise<void> {
    const [who, list, people, agents] = await Promise.all([ask("settings.whoami"), ask("settings.teams"), ask("settings.people"), ask("settings.agents")]);
    manage = (who?.permissions ?? []).includes("access.manage");
    teams = list?.groups ?? null;
    all = [...(people?.principals ?? []), ...(agents?.principals ?? [])];
    read = true;
    redraw();
  }

  /** One thing at a time; a refusal says what did not happen and why. */
  async function run(failed: string, go: () => Promise<void>): Promise<void> {
    if (f.busy) return;
    f.busy = true; f.note = ""; redraw();
    try { await go(); } catch (e) { f.note = taken(`${failed} ${why(e)}`.trim(), e); }
    f.busy = false;
    await load();
  }

  const nameOf = (id: string): string => all.find((w) => w.id === id)?.name ?? "Someone";

  /** Its name and who manages it. Only a person can manage a team. */
  function about(t: Team): string {
    const led = t.managers ?? [];
    let h = L(`Managers: ${led.length ? led.map((m) => E(nameOf(m.id))).join(", ") : "nobody"}. ${pw(f.leading ? "Done" : "Choose managers", "tg-leading", "", "q")}`);
    if (f.leading) {
      const people = all.filter((w) => w.kind === "person" && w.status !== "removed");
      h += L(people.map((w) => { const on = led.some((m) => m.id === w.id); return pw(E(w.name), "tg-lead", `data-id="${E(w.id)}" aria-pressed="${on}"`, on ? "" : "q"); }).join(", "));
    }
    return h + (f.renaming
      ? L(`New name: ${inp("tgname", t.name, f.name)} ${btn("Save the name", "tg-name", "", "pri")} ${pw("Cancel", "tg-namex", "", "q")}`)
      : L(pw("Rename this team", "tg-rename", "", "q")));
  }

  /** One saved detail of a team. */
  const update = (t: Team, change: Record<string, unknown>): Promise<void> => run("Not saved.", async () => {
    await act("settings.team-update", { groupId: t.id, ...change });
    Object.assign(f, { renaming: false, name: "" });
  });

  function opened(t: Team): string {
    const move = manage && !t.builtIn;
    const word = (id: string, on: boolean): string => (move ? pw(E(nameOf(id)), "tg-move", `data-id="${E(id)}" aria-pressed="${on}"`, on ? "" : "q") : E(nameOf(id)));
    const inside = t.members.map((m) => word(m.id, true));
    const out = all.filter((w) => w.status !== "removed" && !t.members.some((m) => m.id === w.id)).map((w) => word(w.id, false));
    let h = L(`In ${E(t.name)}: ${inside.length ? inside.join(", ") : "nobody"}.`);
    if (move) {
      h += L(`Not in it: ${out.length ? out.join(", ") : "nobody"}.`);
      h += L("Whatever is shared with a team, everyone in it can reach. Press a name to move it.", "g");
      h += about(t);
      h += f.gone ? L(`Delete ${E(t.name)}? What was shared with this team stops being shared with it. ${btn("Delete it", "tg-delgo", "", "pri")} ${pw("Keep it", "tg-delx", "", "q")}`) : L(pw("Delete this team", "tg-del", "", "q"));
    }
    return `<div class="vs-d">${h}${f.note ? L(E(f.note)) : ""}</div>`;
  }

  function row(t: Team): string {
    const open = f.open === t.id;
    const n = t.members.length;
    return L(`${pw(E(t.name), "tg-open", `data-id="${E(t.id)}" aria-expanded="${open}"`, open ? "on" : "")} <span class="vs-g">${n ? `${n} in it.` : "Nobody in it."}</span>`, "g") + (open ? opened(t) : "");
  }

  /** The teams part of the page. */
  function html(): string {
    if (!read) return L("Reading the teams.", "g");
    if (!teams) return L("Teams could not be loaded.");
    let h = teams.length ? teams.map(row).join("") : L("There are no teams yet.", "g");
    if (manage) h += f.adding ? L(`Name it: ${inp("tgname", "Finance", f.name)} ${btn("Make it", "tg-make", "", "pri")} ${pw("Cancel", "tg-addx", "", "q")}`) : L(pw("Make a team", "tg-add", "", "q"));
    return h + (!f.open && f.note ? L(E(f.note)) : "");
  }

  /** A press on a thing of this part (data-a starts "tg-", given without it). */
  function press(name: string, id: string): void {
    const t = teams?.find((x) => x.id === f.open);
    if (f.busy) return;
    if (name === "open") Object.assign(f, { open: f.open === id ? "" : id, gone: false, note: "", renaming: false, leading: false, adding: false, name: "" });
    else if (name === "add") Object.assign(f, { adding: true, renaming: false, name: "" });
    else if (name === "addx") Object.assign(f, { adding: false, name: "", note: "" });
    else if (name === "make") {
      const made = f.name.trim();
      if (!made) f.note = "Give the team a name first.";
      else void run("Not made.", async () => { const out = await act("settings.team-create", { name: made, idempotencyKey: nonce() }); Object.assign(f, { adding: false, name: "", gone: false, open: String(out?.group?.id ?? "") }); });
    } else if (!t) return;
    else if (name === "move") {
      const who = all.find((w) => w.id === id);
      if (!who) return;
      const on = t.members.some((m) => m.id === id);
      void run("Not moved.", async () => { await act(on ? "settings.team-remove" : "settings.team-add", { groupId: t.id, member: { kind: who.kind, id } }); });
    } else if (name === "rename") Object.assign(f, { renaming: true, adding: false, name: "", note: "" });
    else if (name === "namex") Object.assign(f, { renaming: false, name: "", note: "" });
    else if (name === "name") {
      const next = f.name.trim();
      if (!next) f.note = "Type the new name first.";
      else void update(t, { name: next });
    } else if (name === "leading") f.leading = !f.leading;
    else if (name === "lead") {
      const led = (t.managers ?? []).map((m) => ({ kind: m.kind, id: m.id }));
      void update(t, { managers: led.some((m) => m.id === id) ? led.filter((m) => m.id !== id) : [...led, { kind: "person", id }] });
    } else if (name === "del") f.gone = true;
    else if (name === "delx") f.gone = false;
    else if (name === "delgo") void run("Not deleted.", async () => { await act("settings.team-delete", { groupId: t.id }); Object.assign(f, { open: "", gone: false }); });
    redraw();
  }

  /** Typed into a field of this part. */
  const input = (key: string, value: string): void => { if (key === "tgname") f.name = value; };

  return { load, html, press, input };
}
