// Keys somebody asked this person for, at the top of the Vault: who is asking, for what and why, with a box for each value.
// What is typed stays in this file's state and in the box itself. It is never put into the markup, and it is dropped once it is sent.
import { esc } from "../esc.ts";
import type { SurfaceCtx } from "../surface.ts";
import type { Ask, Done } from "./queries.ts";

export interface Asks {
  list: Ask[];
  /** One line for each request that did not go through, and one for what was just done */
  msg: Record<string, string>;
  done: string;
}

export const label = (key: string) => key.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());

export function askRows(a: Asks, nameOf: (id: string) => string): string {
  const done = a.done ? `<p class="vt-note" role="status">${esc(a.done)}</p>` : "";
  if (!a.list.length) return done;
  const rows = a.list.map((q) => {
    const boxes = q.fields.map((f) => `<div class="vt-new"><input type="password" data-ask="${esc(q.id)}" data-af="${esc(f)}" autocomplete="new-password" aria-label="${esc(label(f))}" placeholder="${esc(label(f))}"></div>`).join("");
    const msg = a.msg[q.id] ? `<p class="vt-note" role="status">${esc(a.msg[q.id]!)}</p>` : "";
    return `<div class="vt-ask"><p><b>${esc(nameOf(q.by))} is asking for ${esc(q.name)}</b><span>${esc(q.reason)}</span></p>${boxes}${msg}<div class="vt-acts"><button class="vt-btn pri sm" data-a="askgive" data-id="${esc(q.id)}">Save</button><button class="vt-btn plain sm" data-a="askno" data-id="${esc(q.id)}">Deny</button></div></div>`;
  }).join("");
  return `${done}<section class="vt-g"><h2>Asked of you <span class="q">${a.list.length}</span></h2><div class="vt-list">${rows}</div></section>`;
}

export interface AskHost {
  ctx: () => SurfaceCtx;
  asks: Asks;
  nameOf: (id: string) => string;
  /** Read the waiting requests (and what they changed) again */
  reload: () => Promise<unknown>;
}

export function asksOf(host: AskHost) {
  const typed = new Map<string, string>();
  const at = (id: string, key: string) => id + " " + key;
  const forget = (q: Ask) => { for (const f of q.fields) typed.delete(at(q.id, f)); };
  return {
    type(id: string, key: string, text: string) { typed.set(at(id, key), text); },
    draft: (id: string, key: string) => typed.get(at(id, key)) ?? "",
    clear() { typed.clear(); },
    async press(a: string, id: string): Promise<boolean> {
      if (a !== "askgive" && a !== "askno") return false;
      const q = host.asks.list.find((x) => x.id === id);
      if (!q) return true;
      host.asks.done = "";
      delete host.asks.msg[id];
      const values = q.fields.map((key) => ({ key, value: typed.get(at(id, key)) ?? "" }));
      if (a === "askgive" && values.some((v) => !v.value)) { host.asks.msg[id] = "Type the value first."; return true; }
      try {
        const r = (await (a === "askgive" ? host.ctx().data.act("vault.ask.give", { id, values }) : host.ctx().data.act("vault.ask.no", { id }))) as Done;
        if (!r.ok) { host.asks.msg[id] = r.msg ?? "That did not work. Try again."; return true; }
        forget(q);
        host.asks.done = a === "askgive" ? `Saved. ${host.nameOf(q.by)} can use ${q.name} now.` : `Denied. ${host.nameOf(q.by)} is told.`;
        await host.reload();
      } catch (e) {
        host.asks.msg[id] = (e as { sentence?: string } | null)?.sentence ?? "That did not work. Try again.";
      }
      return true;
    },
  };
}
