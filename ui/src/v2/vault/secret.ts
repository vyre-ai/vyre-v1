// Show, Copy, Change and Delete on one item. Each is offered only when the server says this person may, and a value is read
// only when they press Show or Copy (each of which the server writes to the item's history). Shown values live in this file's
// state, hide after a minute, and are dropped when the item closes or the page goes.
import { esc } from "../esc.ts";
import type { SurfaceCtx } from "../surface.ts";
import type { Done, May, Use, VItem } from "./queries.ts";

export const HIDE_AFTER_MS = 60_000;
export interface Secret {
  may: May;
  fields: { key: string; secret: boolean }[];
  shown: Record<string, string>;
  changing: string | null;
  asking: boolean;
  msg: string;
  /** The masked ending of a key, for a person who may show it. */
  hint?: string | undefined;
  uses?: Use[] | undefined;
  folderId?: string | undefined;
}
export type Secrets = Record<string, Secret>;

const NONE: May = { reveal: false, change: false, delete: false };
const label = (key: string) => key.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());
const button = (a: string, id: string, k: string, words: string, cls = "vt-btn sm") => `<button class="${cls}" data-a="${a}" data-id="${esc(id)}"${k ? ` data-k="${esc(k)}"` : ""}>${words}</button>`;

/** The lines for an item whose values this person may see or change. Empty when they may do neither: the caller then draws "It is never shown". */
export function secretFacts(s: Secret | undefined, it: VItem): string {
  if (!s || (!s.may.reveal && !s.may.change)) return "";
  return s.fields.map((f) => {
    const shown = s.shown[f.key], changing = s.changing === f.key;
    const value = shown !== undefined ? `<span class="vt-code">${esc(shown)}</span>` : `<span class="vt-code">${esc((f.secret && s.hint) || "••••••••••••")}</span>`;
    const acts = [
      s.may.reveal ? (shown !== undefined ? button("hide", it.id, f.key, "Hide") : button("show", it.id, f.key, "Show")) + button("copy", it.id, f.key, "Copy") : "",
      s.may.change && !changing ? button("change", it.id, f.key, "Change", "vt-btn plain sm") : "",
    ].join("");
    const box = changing ? `<div class="vt-new"><input type="${f.secret ? "password" : "text"}" data-f="${esc(f.key)}" data-id="${esc(it.id)}" autocomplete="new-password" aria-label="New ${esc(f.key)}" placeholder="New ${esc(label(f.key).toLowerCase())}">${button("changesave", it.id, f.key, "Save", "vt-btn pri sm")}${button("changeno", it.id, f.key, "Cancel", "vt-btn plain sm")}</div>` : "";
    return `<div class="vt-fact"><span class="k">${esc(label(f.key))}</span><div class="v">${value}${acts}${box}</div></div>`;
  }).join("") + (s.msg ? `<p class="vt-note" role="status">${esc(s.msg)}</p>` : "");
}

export function deleteFacts(s: Secret | undefined, it: VItem): string {
  if (!s?.may.delete) return "";
  if (!s.asking) return `<div class="vt-acts">${button("delask", it.id, "", "Delete", "vt-btn plain sm")}</div>`;
  return `<div class="vt-fact"><span class="k"></span><div class="v"><span>Delete ${esc(it.name)}? Whatever uses it stops working. It can be restored from Trash.</span>${button("delno", it.id, "", "Keep", "vt-btn plain sm")}${button("delyes", it.id, "", "Delete")}</div></div>`;
}

export interface SecretHost {
  ctx: () => SurfaceCtx;
  secrets: Secrets;
  redraw: () => void;
}

/** The presses above, and what has to be read and forgotten around them. */
export function secretsOf(host: SecretHost) {
  const { secrets } = host;
  const timers = new Map<string, () => void>();
  const drafts = new Map<string, string>();
  const stop = (key: string) => { timers.get(key)?.(); timers.delete(key); };
  const forget = (id: string) => {
    const s = secrets[id];
    if (!s) return;
    for (const k of Object.keys(s.shown)) stop(id + " " + k);
    delete secrets[id];
    drafts.clear();
  };
  const failed = (s: Secret, e: unknown) => { s.msg = (e as { sentence?: string } | null)?.sentence ?? "That did not work. Try again."; };
  const value = async (id: string, field: string, why: "shown" | "copied"): Promise<string> => {
    const r = (await host.ctx().data.act("vault.reveal", { id, field, why })) as Done;
    if (!r.ok || r.value === undefined) throw Object.assign(new Error("refused"), { sentence: r.msg ?? "That value could not be read." });
    return r.value;
  };
  return {
    /** Read what may be done with an item as it opens. A server that cannot say offers nothing. */
    async open(id: string): Promise<void> {
      const x = (await host.ctx().data.get("vault.item", { id }).then((a) => a, () => null)) as Pick<Secret, "may" | "fields" | "hint" | "uses" | "folderId"> | null;
      secrets[id] = { may: x?.may ?? NONE, fields: x?.fields ?? [], shown: {}, changing: null, asking: false, msg: "", hint: x?.hint, uses: x?.uses, folderId: x?.folderId };
    },
    close: forget,
    clear() { for (const id of Object.keys(secrets)) forget(id); },
    type(id: string, field: string, text: string) { drafts.set(id + " " + field, text); },
    draft: (id: string, field: string) => drafts.get(id + " " + field) ?? "",
    async press(a: string, id: string, field: string): Promise<boolean> {
      const s = secrets[id];
      if (!s) return false;
      const key = id + " " + field;
      s.msg = "";
      try {
        switch (a) {
          case "show": {
            if (!s.may.reveal) return true;
            const v = await value(id, field, "shown");
            if (secrets[id] !== s) return true; // the item was closed while the answer was on its way
            s.shown[field] = v;
            stop(key);
            timers.set(key, host.ctx().later(HIDE_AFTER_MS, () => { delete s.shown[field]; timers.delete(key); host.redraw(); }));
            return true;
          }
          case "hide": delete s.shown[field]; stop(key); return true;
          case "copy": {
            const copy = host.ctx().copy;
            if (!s.may.reveal) return true;
            if (!copy) { s.msg = "This window cannot copy. Press Show and copy it by hand."; return true; }
            // the clipboard takes the answer while it is still on its way, so the press still counts for the browser
            await copy(value(id, field, "copied"));
            s.msg = "Copied.";
            return true;
          }
          case "change": s.changing = field; drafts.delete(key); return true;
          case "changeno": s.changing = null; drafts.delete(key); return true;
          case "changesave": {
            const next = drafts.get(key) ?? "";
            if (!next) { s.msg = "Type the new value first."; return true; }
            const r = (await host.ctx().data.act("vault.change", { id, field, value: next, secret: s.fields.find((f) => f.key === field)?.secret !== false })) as Done;
            if (!r.ok) { s.msg = r.msg ?? "That did not save."; return true; }
            drafts.delete(key); stop(key); delete s.shown[field]; s.changing = null; s.msg = "Saved.";
            return true;
          }
          case "delask": s.asking = true; return true;
          case "delno": s.asking = false; return true;
          default: return false;
        }
      } catch (e) {
        failed(s, e);
        return true;
      }
    },
  };
}
