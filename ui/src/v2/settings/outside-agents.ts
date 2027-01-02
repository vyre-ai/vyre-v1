// Agents from other programs (Claude Code, Codex and the like) that join the company, on the Team page: connect one, change what it may do, take it away.
// The connection code is the key to the door. It is shown to nobody: it goes to the clipboard once and is dropped on Done.
import { permissions } from "../../../../generated/permissions.ts";
import type { LiveMap } from "../provider/types.ts";
import type { Dyn } from "./dyn.ts";
import { esc as E } from "./esc.ts";
import { held } from "./held.ts";
import type { Maps, Own, OwnDef, Part } from "./own-parts.ts";
import { principalNames } from "./principal-names.ts";

interface Actor { id: string; name: string; owner: string; by: string; provider: string; roles: string[]; status: "pending" | "active" | "revoked"; engineerMcp: boolean; lastSeenAt?: number }
interface Role { id: string; name: string; assignableToAgents?: boolean }

const PROGRAMS: Record<string, string> = { anthropic: "Anthropic", openai: "OpenAI", google: "Google", other: "Other" };
const program = (key: string): string => PROGRAMS[key] ?? key.charAt(0).toUpperCase() + key.slice(1);
const why = (e: unknown): string => String((e as { message?: unknown } | null)?.message ?? "").trim();
const title = (key: string): string => permissions.find((p) => p.key === key)?.title ?? key;

const list: LiveMap = {
  cap: "access.actors.list",
  input: () => ({ limit: 200 }),
  out: async (a, _i, _also, call): Promise<Actor[] | null> => {
    const first = a as { actors?: Omit<Actor, "by">[]; next?: string } | undefined;
    if (!first?.actors) return null;
    const all = [...first.actors];
    let cursor = first.next;
    for (let n = 0; call && cursor && n < 20; n++) {
      const page = (await call("access.actors.list", { limit: 200, cursor })) as { actors?: Omit<Actor, "by">[]; next?: string };
      all.push(...(page.actors ?? []));
      cursor = page.next;
    }
    const names = await principalNames(call, all.map((x) => x.owner));
    return all.map((x) => ({ ...x, by: names.get(x.owner) ?? "" }));
  },
};

export const mapsOutsideAgents: Maps = {
  get: {
    "outag.list": list,
    "outag.roles": { cap: "access.roles.list", input: () => ({}) },
    "outag.can": { cap: "access.principals.effective", input: (i) => ({ principal: { kind: "actor", id: (i as { id: string }).id } }) },
  },
  act: {
    "outag.add": { cap: "access.actors.create" },
    "outag.change": { cap: "access.actors.update" },
    "outag.engineer": { cap: "access.actors.set_engineer_mcp" },
    "outag.take": { cap: "access.actors.revoke" },
  },
};

interface Form { name: string; provider: string; role: string }
const blank = (): Form => ({ name: "", provider: "anthropic", role: "" });

function make(c: Part): Own {
  const { ask, act, redraw, nonce, fmtAt, copy, L, pw, btn, inp } = c;
  let actors: Actor[] | null = null, roles: Role[] = [], manage = false, busy = false, note = "";
  let open = "", can: string[] | null = null, draft: { provider: string; roles: Set<string> } | null = null, sure = false;
  let adding: Form | null = null, key = "";
  let code: { value: string; until: number; name: string; copied: boolean; bare: boolean } | null = null;

  async function load(): Promise<void> {
    const [found, all, who] = await Promise.all([ask("outag.list").catch(() => null), ask("outag.roles").catch(() => null), ask("settings.whoami").catch(() => null)]);
    actors = found ?? null;
    roles = (all?.roles ?? []).filter((r: Role) => r.id !== "rol_owner" && r.id !== "owner" && r.assignableToAgents !== false);
    manage = (who?.permissions ?? []).includes("access.manage");
    redraw();
  }

  /** One thing at a time. What still waits for an approval is said, and a refusal says what did not happen and why. */
  async function run(failed: string, name: string, input: Record<string, unknown>, done: (out: Dyn) => void): Promise<void> {
    if (busy) return;
    busy = true; note = ""; redraw();
    try {
      const out = await act(name, input);
      const waits = held(out);
      if (waits) note = waits;
      else done(out);
    } catch (e) { note = `${failed} ${why(e)}`.trim(); }
    busy = false;
    await load();
  }

  async function show(id: string): Promise<void> {
    open = id; can = null; draft = null; sure = false; note = ""; redraw();
    if (!id) return;
    const out = await ask("outag.can", { id }).catch(() => null);
    if (open === id) { can = out?.permissions ?? null; redraw(); }
  }

  const pick = (label: string, action: string, id: string, on: boolean): string => pw(E(label), action, `data-id="${E(id)}" aria-pressed="${on}"`, on ? "" : "q");
  const roleName = (id: string): string => roles.find((r) => r.id === id)?.name ?? "";

  function state(a: Actor): string {
    const by = a.by ? ` Added by ${a.by}.` : "";
    if (a.status === "revoked") return `${program(a.provider)}. Taken away.`;
    if (a.status === "pending") return `${program(a.provider)}. Has not connected yet.${by}`;
    return `${program(a.provider)}. ${a.lastSeenAt ? `Last seen ${fmtAt(a.lastSeenAt)}.` : "Connected."}${by}`;
  }

  function detail(a: Actor): string {
    const named = a.roles.map(roleName).filter(Boolean);
    let h = L(named.length ? `Role: ${E(named.join(", "))}.` : "No role yet.", "g");
    if (can) h += L(can.length ? `May: ${E(can.map(title).join(", "))}.` : "Nothing beyond that.", "g");
    if (a.status === "revoked" || !manage) return h;
    const now = draft ?? { provider: a.provider, roles: new Set(a.roles) };
    h += L(`Program: ${Object.keys(PROGRAMS).map((k) => pick(PROGRAMS[k]!, "outag-program", k, now.provider === k)).join(" ")}`);
    if (roles.length) h += L(`Roles: ${roles.map((r) => pick(r.name, "outag-role", r.id, now.roles.has(r.id))).join(" ")}`);
    const moved = !!draft && (draft.provider !== a.provider || draft.roles.size !== a.roles.length || a.roles.some((r) => !draft!.roles.has(r)));
    if (moved) h += L(`${btn("Save changes", "outag-save", "", "pri")} ${pw("Cancel", "outag-undo", "", "q")}`);
    h += L(`Engineer tools: ${a.engineerMcp ? "allowed" : "not allowed"}. ${pw(a.engineerMcp ? "Stop allowing them" : "Allow them", "outag-engineer", "", "q")}`);
    if (!sure) return h + L(pw("Take access away", "outag-ask", "", "q"));
    return h + L(`${E(a.name)} loses access at once. What it has open stops working.`) + L(`${btn("Take access away", "outag-take", "", "pri")} ${pw("Cancel", "outag-keep", "", "q")}`);
  }

  function row(a: Actor): string {
    const head = L(`${pw(E(a.name), "outag-open", `data-id="${E(a.id)}" aria-expanded="${open === a.id}"`)} <span class="vs-g">${E(state(a))}</span>`);
    return head + (open === a.id ? `<div class="vs-d">${detail(a)}</div>` : "");
  }

  function form(f: Form): string {
    let h = L(`Name: ${inp("outag-name", "Priya\x27s Claude Code", f.name)}`);
    h += L(`Program: ${Object.keys(PROGRAMS).map((k) => pick(PROGRAMS[k]!, "outag-newprogram", k, f.provider === k)).join(" ")}`);
    if (roles.length) h += L(`Role: ${[{ id: "", name: "None yet" }, ...roles].map((r) => pick(r.name, "outag-newrole", r.id, f.role === r.id)).join(" ")}`);
    return `<div class="vs-d">${h}${L(`${btn("Get the connection code", "outag-create", "", "pri")} ${pw("Cancel", "outag-cancel", "", "q")}`)}</div>`;
  }

  function ready(): string {
    const k = code!;
    let h = L(`The connection code for ${E(k.name)} is ready. It works once, until ${E(fmtAt(k.until))}.`);
    h += L(`${btn(k.copied ? "Copied" : "Copy the code", "outag-copy", "", "pri")} ${pw("Done", "outag-done", "", "q")}`);
    // only where the clipboard is refused: the person has to get it out somehow
    if (k.bare) h += L(`<code class="vs-code">${E(k.value)}</code>`) + L("Copying does not work here. Select the code and copy it.", "g");
    return `<div class="vs-d">${h}${L("Give it to the program now. After Done it cannot be shown again.", "g")}</div>`;
  }

  function create(): void {
    const f = adding;
    if (!f) return;
    const name = f.name.trim();
    if (!name) { note = "Give it a name first."; redraw(); return; }
    // the same press again after a lost answer asks for the same agent, not a second one
    key ||= nonce();
    void run("Nothing was added.", "outag.add", { name, provider: f.provider, ...(f.role ? { roleIds: [f.role] } : {}), idempotencyKey: key }, (out) => {
      code = { value: String(out.oneTimeToken), until: Number(out.expiresAt), name, copied: false, bare: false };
      adding = null; key = "";
    });
  }

  function press(name: string, id: string): void {
    const a = actors?.find((x) => x.id === open);
    if (name === "open") void show(open === id ? "" : id);
    else if (name === "add") { adding = blank(); key = ""; note = ""; redraw(); }
    else if (name === "cancel") { adding = null; note = ""; redraw(); }
    else if (name === "newprogram" && adding) { adding.provider = id; key = ""; redraw(); }
    else if (name === "newrole" && adding) { adding.role = id; key = ""; redraw(); }
    else if (name === "create") create();
    else if (name === "done") { code = null; redraw(); }
    else if (name === "copy" && code) {
      const k = code;
      void copy(k.value).then(() => { k.copied = true; redraw(); }, () => { k.bare = true; redraw(); });
    } else if (a && manage && a.status !== "revoked") change(a, name, id);
  }

  function change(a: Actor, name: string, id: string): void {
    const now = (): { provider: string; roles: Set<string> } => (draft ??= { provider: a.provider, roles: new Set(a.roles) });
    if (name === "program") { now().provider = id; redraw(); }
    else if (name === "role") { const d = now(); if (!d.roles.delete(id)) d.roles.add(id); redraw(); }
    else if (name === "undo") { draft = null; redraw(); }
    else if (name === "ask" || name === "keep") { sure = name === "ask"; redraw(); }
    else if (name === "save" && draft) void run("Nothing was changed.", "outag.change", { actorId: a.id, provider: draft.provider, ...(roles.length ? { roleIds: [...draft.roles] } : {}) }, () => void show(a.id));
    else if (name === "engineer") void run("Nothing was changed.", "outag.engineer", { actorId: a.id, enabled: !a.engineerMcp }, () => void show(a.id));
    else if (name === "take" && sure) void run("It still has access.", "outag.take", { actorId: a.id }, () => { open = ""; sure = false; });
  }

  return {
    load,
    html() {
      if (!actors) return "";
      const shown = [...actors.filter((a) => a.status !== "revoked"), ...actors.filter((a) => a.status === "revoked")];
      const add = code ? ready() : adding ? form(adding) : manage ? L(pw("Connect a program", "outag-add")) : "";
      return `<p class="vs-sub">Agents from other programs</p>${shown.length ? shown.map(row).join("") : L("None yet. Claude Code, Codex and others can join and work with what their role allows.", "g")}${add}${note ? L(E(note)) : ""}`;
    },
    press,
    input(k, value) {
      if (k === "name" && adding) { adding.name = value; key = ""; }
    },
  };
}

export const partOutsideAgents: OwnDef = { page: "members", prefix: "outag", make };
