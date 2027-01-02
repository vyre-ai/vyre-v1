// Who may do what, on the Team page of a real company: each role opens in place and says what it allows. A role your company made can be changed, renamed or deleted, a built-in one can be copied.
// A change is looked at before it is saved: the server says who gains and who loses, and Save sends that same look back, so a company that changed meanwhile is not saved over.
import { permissions } from "../../../../generated/permissions.ts";
import type { Dyn } from "./dyn.ts";
import { esc as E } from "./esc.ts";
import { ROLE_MEANS } from "./people-words.ts";
import { heldLine, shownHolders } from "./role-order.ts";

interface Role { id: string; name: string; builtIn: boolean; permissions: string[]; holders: number; agents?: number; clearance?: string; assignableToAgents?: boolean }
interface Change { principal: { id: string }; permission: string }
interface Look { gains: Change[]; losses: Change[]; previewHash: string; permissions: string[] }

const why = (e: unknown): string => String((e as { message?: unknown } | null)?.message ?? "").trim();
const AREA: Record<string, string> = { ai: "AI", comms: "Messages", runs: "Automation runs", space: "The company", server: "The server", vault: "Vault" };
const area = (id: string): string => AREA[id] ?? id.charAt(0).toUpperCase() + id.slice(1);
const title = (key: string): string => permissions.find((p) => p.key === key)?.title ?? key;
const AREAS = [...new Set(permissions.map((p) => p.area))];
const CLEARANCE: Record<string, string> = { public: "Public", internal: "Internal", confidential: "Confidential", restricted: "Restricted" };

/** `c` carries what the page draws with and reads through (settings.ts). */
export function makeRoles(c: Dyn) {
  const { ask, act, redraw, L, pw, btn, inp, nonce } = c;
  let roles: Role[] | null = null, manage = false, read = false;
  const names = new Map<string, string>();
  let listed: { id: string; roles: string[]; agent: boolean }[] = [];
  const f = { open: "", note: "", busy: false, copy: false, name: "", gone: false, draft: null as Set<string> | null, look: null as Look | null, renaming: false, clear: "" };

  async function load(): Promise<void> {
    const [who, list, people, agents] = await Promise.all([ask("settings.whoami"), ask("settings.roles"), ask("settings.people"), ask("settings.agents")]);
    manage = (who?.permissions ?? []).includes("access.manage");
    roles = list?.roles ?? null;
    type Listed = { id: string; name: string; roles?: string[] };
    const bots: Listed[] = agents?.principals ?? [];
    const all: Listed[] = [...(people?.principals ?? []), ...bots];
    for (const p of all) names.set(p.id, p.name);
    listed = all.map((p) => ({ id: p.id, roles: p.roles ?? [], agent: bots.includes(p) }));
    read = true;
    redraw();
  }

  const role = (): Role | undefined => roles?.find((r) => r.id === f.open);
  const shut = (): void => { Object.assign(f, { copy: false, name: "", gone: false, draft: null, look: null, note: "", renaming: false, clear: "" }); };
  const changed = (r: Role): boolean => !!f.draft && (f.draft.size !== r.permissions.length || r.permissions.some((k) => !f.draft!.has(k)));

  /** One thing at a time; a refusal says what did not happen and why. */
  async function run(failed: string, go: () => Promise<void>): Promise<void> {
    if (f.busy) return;
    f.busy = true; f.note = ""; redraw();
    try { await go(); } catch (e) { f.note = `${failed} ${why(e)}`.trim(); f.look = null; }
    f.busy = false;
    await load();
  }

  /** What the role allows, area by area. With `edit` every permission is a word: press it to move it. */
  function allows(r: Role, edit: boolean): string {
    const has = f.draft ?? new Set(r.permissions);
    const word = (key: string, end = ""): string => (edit ? pw(E(title(key)), "rl-flip", `data-id="${E(key)}" data-end="${end}" aria-pressed="${has.has(key)}"`, has.has(key) ? "" : "q") : E(title(key)));
    // the comma belongs to its word, so a long one that wraps does not leave it alone on the next line
    const list = (keys: string[]): string => keys.map((k, i) => word(k, i === keys.length - 1 ? "." : ",")).join(" ");
    return AREAS.map((a) => {
      const keys = permissions.filter((p) => p.area === a).map((p) => p.key);
      const on = keys.filter((k) => has.has(k)), off = keys.filter((k) => !has.has(k));
      if (!edit) return on.length ? L(`${E(area(a))}: ${on.map((k) => word(k)).join(", ")}.`) : "";
      return L(`${E(area(a))}. ${on.length ? `May: ${list(on)} ` : ""}${off.length ? `<span class="vs-g">May not: ${list(off)}</span>` : ""}`);
    }).join("") || L("Nothing beyond working with what is shared.", "g");
  }

  /** What the server adds by itself to a role your company made, once it allows anything (access/projections.ts withRoleGrants): said, because the list of permissions does not show it. */
  function shared(r: Role): string {
    const has = f.draft ?? new Set(r.permissions);
    if (r.builtIn || !has.size) return "";
    return L(`Whoever has this role can also ${has.has("access.manage") ? "manage" : "change"} what is shared with the whole company.`, "g");
  }

  /** "Ben would be able to: Create agents." for each person or agent the change touches. */
  function effect(list: Change[], says: string): string {
    const by = new Map<string, string[]>();
    for (const x of list) by.set(x.principal.id, [...(by.get(x.principal.id) ?? []), title(x.permission)]);
    return [...by].map(([id, what]) => L(`${E(names.get(id) ?? "Someone")} ${says}: ${E(what.join(", "))}.`)).join("");
  }

  function looked(look: Look): string {
    const said = effect(look.gains, "would be able to") + effect(look.losses, "could no longer");
    return (said || L("Nobody would be able to do anything more or less than today.")) + L(`${btn("Save the change", "rl-save", "", "pri")} ${pw("Cancel", "rl-undo", "", "q")}`);
  }

  function copying(): string {
    return L(`Name the copy: ${inp("rlname", "Finance", f.name)} ${btn("Make it", "rl-make", "", "pri")} ${pw("Cancel", "rl-copyx", "", "q")}`);
  }

  /** Its name, the private data it may read, and whether an agent may hold it. A wider reading waits for a yes. */
  function about(r: Role): string {
    let h = f.renaming
      ? L(`New name: ${inp("rlname", r.name, f.name)} ${btn("Save the name", "rl-name", "", "pri")} ${pw("Cancel", "rl-namex", "", "q")}`)
      : L(pw("Rename this role", "rl-rename", "", "q"));
    const reads = Object.entries(CLEARANCE).map(([k, label]) => pw(label, "rl-clear", `data-id="${k}" aria-pressed="${k === r.clearance}"`, k === r.clearance ? "" : "q"));
    h += L(`Reads private data marked up to: ${reads.join(", ")}.`);
    if (f.clear) h += L(`Whoever has ${E(r.name)} would read data marked up to ${CLEARANCE[f.clear]}. ${btn("Save", "rl-clearyes", "", "pri")} ${pw("Cancel", "rl-clearx", "", "q")}`);
    const bots = r.assignableToAgents !== false;
    return h + L(`${bots ? "People and agents can have this role." : "Only people can have this role."} ${pw(bots ? "Make it for people only" : "Let agents have it", "rl-bots", "", "q")}`);
  }

  /** One saved detail of a role; what was ticked and not yet saved stays. */
  const update = (r: Role, change: Record<string, unknown>): Promise<void> => run("Not saved.", async () => {
    await act("settings.role-update", { roleId: r.id, ...change });
    Object.assign(f, { renaming: false, name: "", clear: "", look: null, note: "Saved." });
  });

  function opened(r: Role): string {
    const edit = manage && !r.builtIn;
    let h = r.builtIn && manage ? L("This role comes with Vyre and cannot be changed.", "g") : "";
    h += allows(r, edit) + shared(r);
    if (edit && f.look) h += looked(f.look);
    else if (edit && changed(r)) h += L(`${btn("Review the change", "rl-look", "", "pri")} ${pw("Undo", "rl-undo", "", "q")}`);
    if (manage) h += f.copy ? copying() : L(pw(r.builtIn ? "Make a copy you can change" : "Copy this role", "rl-copy", "", "q"));
    if (edit && !r.holders) h += f.gone ? L(`Delete ${E(r.name)}? Nobody has it. ${btn("Delete it", "rl-delgo", "", "pri")} ${pw("Keep it", "rl-delx", "", "q")}`) : L(pw("Delete this role", "rl-del", "", "q"));
    if (edit) h += about(r) + L("The history of a role is not here yet.", "g");
    return `<div class="vs-d">${h}${f.note ? L(E(f.note)) : ""}</div>`;
  }

  function row(r: Role): string {
    const open = f.open === r.id;
    const means = ROLE_MEANS[r.name] ?? "A role your company made.";
    const held = heldLine(shownHolders(r, listed));
    return L(`${pw(E(r.name), "rl-open", `data-id="${E(r.id)}" aria-expanded="${open}"`, open ? "on" : "")}: ${E(means)} <span class="vs-g">${held}</span>`, "g") + (open ? opened(r) : "");
  }

  /** The roles part of the page. */
  function html(): string {
    if (!read) return L("Reading the roles.", "g");
    if (!roles) return L("Roles could not be loaded.");
    return roles.map(row).join("");
  }

  /** A press on a thing of this part (data-a starts "rl-", given without it). */
  function press(name: string, id: string): void {
    const r = role();
    if (name === "open") { const next = f.open === id ? "" : id; shut(); f.open = next; }
    else if (!r || f.busy) return;
    else if (name === "flip") { f.draft ??= new Set(r.permissions); if (!f.draft.delete(id)) f.draft.add(id); f.look = null; f.note = ""; }
    else if (name === "undo") { f.draft = null; f.look = null; }
    else if (name === "look") {
      const next = [...f.draft!].sort();
      void run("The change could not be worked out.", async () => { f.look = { ...((await act("settings.role-preview", { roleId: r.id, permissions: next })) as Omit<Look, "permissions">), permissions: next }; });
    } else if (name === "save") {
      const look = f.look!;
      void run("Not saved.", async () => { await act("settings.role-apply", { roleId: r.id, permissions: look.permissions, previewHash: look.previewHash }); shut(); f.note = "Saved."; });
    } else if (name === "copy") Object.assign(f, { copy: true, renaming: false, name: "" });
    else if (name === "copyx") { f.copy = false; f.name = ""; }
    else if (name === "make") {
      const made = f.name.trim();
      if (!made) { f.note = "Give the copy a name first."; }
      else void run("Not copied.", async () => { const out = await act("settings.role-create", { name: made, cloneFrom: r.id, idempotencyKey: nonce() }); shut(); f.open = String(out?.role?.id ?? ""); });
    } else if (name === "rename") Object.assign(f, { renaming: true, copy: false, name: "", note: "" });
    else if (name === "namex") Object.assign(f, { renaming: false, name: "", note: "" });
    else if (name === "name") {
      const next = f.name.trim();
      if (!next) f.note = "Type the new name first.";
      else void update(r, { name: next });
    } else if (name === "clear") f.clear = id === r.clearance ? "" : id;
    else if (name === "clearx") f.clear = "";
    else if (name === "clearyes" && f.clear) void update(r, { clearance: f.clear });
    else if (name === "bots") void update(r, { assignableToAgents: r.assignableToAgents === false });
    else if (name === "del") f.gone = true;
    else if (name === "delx") f.gone = false;
    else if (name === "delgo") void run("Not deleted.", async () => { await act("settings.role-delete", { roleId: r.id }); shut(); f.open = ""; });
    redraw();
  }

  /** Typed into a field of this part. */
  const input = (key: string, value: string): void => { if (key === "rlname") f.name = value; };

  return { load, html, press, input };
}
