// Edit on an open item: rename it, add a field, remove a field. Typed words stay in this closure and are put back into the boxes by property, never into the markup.
// Changing the value of a field that is there is secret.ts; this adds and removes. The server decides what is allowed, and its refusal is shown in its own words.
import { esc } from "../esc.ts";
import type { SurfaceCtx } from "../surface.ts";
import type { Secret } from "./secret.ts";
import type { Done, VItem } from "./queries.ts";

export interface Editing { drop: string; msg: string; done: string }
export type Box = "name" | "key" | "value";
const FIELD = /^[A-Za-z][A-Za-z0-9_]*$/;

const button = (a: string, id: string, k: string, words: string, cls = "vt-btn sm") => `<button class="${cls}" data-a="${a}" data-id="${esc(id)}"${k ? ` data-k="${esc(k)}"` : ""}>${esc(words)}</button>`;
const input = (id: string, e: Box, type: string, words: string) => `<input type="${type}" data-e="${e}" data-id="${esc(id)}" aria-label="${esc(words)}" placeholder="${esc(words)}" autocomplete="${type === "password" ? "new-password" : "off"}" autocapitalize="off" spellcheck="false">`;
const fact = (k: string, body: string) => `<div class="vt-fact"><span class="k">${k}</span><div class="v">${body}</div></div>`;

/** The Edit button, or the form it opens. A sign-in kept by a connection has a name to change and no fields to add or take away. */
export function editFacts(e: Editing | undefined, it: VItem, s: Secret | undefined): string {
  if (!s?.may.change) return "";
  if (!e) return `<div class="vt-acts">${button("edit", it.id, "", "Edit", "vt-btn plain sm")}</div>`;
  const fixed = !!(it.sites || it.oauth);
  const name = fact("Name", `<div class="vt-new">${input(it.id, "name", "text", "Name")}${button("rename", it.id, "", "Rename")}</div><span class="vt-sub">Agents and automations that use it keep working.</span>`);
  const drops = fixed || s.fields.length < 2 ? "" : fact("Fields", s.fields.map((f) => (e.drop === f.key
    ? `<div class="vt-new"><span>Remove ${esc(f.key)} from ${esc(it.name)}? Its value is removed and whatever uses it stops working.</span>${button("fieldkeep", it.id, "", "Keep", "vt-btn plain sm")}${button("fieldyes", it.id, "", "Remove")}</div>`
    : `<div class="vt-new"><span class="vt-code">${esc(f.key)}</span>${button("fielddrop", it.id, f.key, "Remove", "vt-btn plain sm")}</div>`)).join(""));
  const add = fixed ? "" : fact("New field", `<div class="vt-new">${input(it.id, "key", "text", "Field name")}${input(it.id, "value", "password", "Value")}${button("fieldadd", it.id, "", "Add field")}</div>`);
  const said = e.msg || e.done;
  return `${name}${drops}${add}${said ? `<p class="vt-note" role="status">${esc(said)}</p>` : ""}<div class="vt-acts">${button("editdone", it.id, "", "Done", "vt-btn plain sm")}</div>`;
}

export interface EditHost {
  ctx(): SurfaceCtx;
  edits: Record<string, Editing>;
  secrets: Record<string, Secret>;
  item(id: string): VItem | undefined;
  /** Read the page and the open item again after a change */
  reload(id: string): Promise<void>;
}

export function editorOf(host: EditHost) {
  const drafts = new Map<string, string>();
  const at = (id: string, b: Box) => drafts.get(`${id} ${b}`) ?? "";
  const forget = (id: string, ...boxes: Box[]) => { for (const b of boxes) drafts.delete(`${id} ${b}`); };
  const close = (id: string) => { delete host.edits[id]; forget(id, "name", "key", "value"); };

  async function send(id: string, e: Editing, action: string, payload: unknown, done: string, used: Box[]): Promise<void> {
    e.msg = ""; e.done = "";
    try {
      const r = (await host.ctx().data.act(action, payload)) as Done;
      if (!r.ok) { e.msg = r.msg || "That did not work. Try again."; return; }
    } catch (x) {
      e.msg = (x as { sentence?: string } | null)?.sentence ?? "That did not work. Try again.";
      return;
    }
    forget(id, ...used);
    e.done = done; e.drop = "";
    await host.reload(id);
    host.ctx().onAction({ type: "edited", id });
  }

  return {
    async press(a: string, id: string, k: string): Promise<boolean> {
      const it = host.item(id), s = host.secrets[id];
      if (!it || !s?.may.change) return false;
      if (a === "edit") {
        if (!host.edits[id]) { host.edits[id] = { drop: "", msg: "", done: "" }; drafts.set(`${id} name`, it.name); }
        return true;
      }
      const e = host.edits[id];
      if (!e) return false;
      const has = (key: string) => s.fields.some((f) => f.key === key);
      switch (a) {
        case "editdone": close(id); return true;
        case "rename": {
          const name = at(id, "name").trim();
          if (!name) e.msg = "Type a name first.";
          else if (name !== it.name) await send(id, e, "vault.rename", { id, name }, "Renamed.", []);
          return true;
        }
        case "fieldadd": {
          const field = at(id, "key").trim(), value = at(id, "value");
          e.done = "";
          if (!FIELD.test(field)) e.msg = "Start the field name with a letter, then letters, numbers or underscores.";
          else if (has(field)) e.msg = `There is already a field called ${field}.`; // adding under a name that is there would write over its value
          else if (!value) e.msg = "Type a value first.";
          else await send(id, e, "vault.field.add", { id, field, value }, `Added ${field}.`, ["key", "value"]);
          return true;
        }
        case "fielddrop": if (has(k) && s.fields.length > 1) { e.drop = k; e.msg = ""; e.done = ""; } return true;
        case "fieldkeep": e.drop = ""; return true;
        case "fieldyes": if (e.drop && s.fields.length > 1) await send(id, e, "vault.field.remove", { id, field: e.drop }, `Removed ${e.drop}.`, []); return true;
        default: return false;
      }
    },
    type(id: string, b: string, value: string) { if (b === "name" || b === "key" || b === "value") drafts.set(`${id} ${b}`, value); },
    draft: (id: string, b: string): string => at(id, b as Box),
    close,
    clear() { for (const id of Object.keys(host.edits)) delete host.edits[id]; drafts.clear(); },
  };
}
