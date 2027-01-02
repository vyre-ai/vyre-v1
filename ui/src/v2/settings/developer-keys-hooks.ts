// Webhooks on the Settings page: add, change, turn off, delete, send a test, see what was sent, send it again, make a new signing secret.
// The signing secret is drawn only until the person says it is saved (or opens something else). It is kept nowhere else.
import type { LiveMap } from "../provider/types.ts";
import { esc as E } from "./esc.ts";
import { held } from "./held.ts";
import type { Maps, Part } from "./own-parts.ts";

interface Hook { id: string; name: string; url: string; eventTypes: string[]; filter?: unknown; active: boolean; secretHint: string; lastDeliveryAt?: number; failureStreak: number }
interface Delivery { id: string; eventType: string; state: string; attempts: number; httpStatus?: number; lastError?: string; at: number }
interface Form { id: string; name: string; url: string; types: string[]; find: string }

const obj = (x: unknown): Record<string, unknown> => (x && typeof x === "object" ? (x as Record<string, unknown>) : {});
const why = (e: unknown): string => String(obj(e)["message"] ?? "").trim();
const STATE: Record<string, string> = { pending: "waiting to be sent", retrying: "trying again", delivered: "delivered", failed: "failed", gave_up: "gave up" };
const said = (d: Delivery): string => `${STATE[d.state] ?? d.state}${d.lastError ? `: ${d.lastError}` : ""}`;

const passing = (cap: string): LiveMap => ({ cap, input: (i) => obj(i) });

export const mapsHooks: Maps = {
  get: { "devk.hooks": passing("webhooks.list"), "devk.sent": passing("webhooks.deliveries"), "devk.events": passing("events.types") },
  act: {
    "devk.add": { cap: "webhooks.create" },
    "devk.change": { cap: "webhooks.update" },
    "devk.delete": { cap: "webhooks.delete" },
    "devk.test": { cap: "webhooks.test" },
    "devk.again": { cap: "webhooks.replay_delivery" },
    "devk.rotate": { cap: "webhooks.rotate_secret" },
  },
};

/** What the webhooks half shares with the part: one thing at a time, and the "press again" mark. */
export interface Shared { sure: string; run(failed: string, go: () => Promise<string>): Promise<boolean> }

export function makeHooks(c: Part, s: Shared) {
  const { ask, act, redraw, nonce, fmtAt, copy, L, pw, btn, inp } = c;
  let hooks: Hook[] | null = null, next = "", open = "", form: Form | null = null, note = "";
  let sent: Delivery[] | null = null, sentNext = "", sentOpen = false, sentFailed = false;
  let events: string[] | null = null;
  let secret: { id: string; value: string } | null = null;
  /** The same new webhook tried again carries the same key, so it is not made twice. */
  let tried: { what: string; key: string } | null = null;

  async function load(more = false): Promise<void> {
    const page = await ask("devk.hooks", more ? { cursor: next, limit: 100 } : { limit: 100 }).catch(() => null);
    if (page?.webhooks) {
      hooks = more ? [...(hooks ?? []), ...page.webhooks] : page.webhooks;
      next = String(page.next ?? "");
    } else if (more) note = "The other webhooks could not be loaded.";
    else hooks = null;
    redraw();
  }

  async function deliveries(more = false): Promise<void> {
    const id = open;
    sentFailed = false;
    const page = await ask("devk.sent", { webhookId: id, limit: 25, ...(more ? { cursor: sentNext } : {}) }).catch(() => null);
    if (open !== id) return;
    if (page?.deliveries) {
      sent = more ? [...(sent ?? []), ...page.deliveries] : page.deliveries;
      sentNext = String(page.next ?? "");
    } else sentFailed = true;
    redraw();
  }

  async function edit(h?: Hook): Promise<void> {
    form = { id: h?.id ?? "", name: h?.name ?? "", url: h?.url ?? "", types: [...(h?.eventTypes ?? [])], find: "" };
    note = ""; redraw();
    if (events) return;
    const got = await ask("devk.events", {}).catch(() => null);
    if (got?.types) events = (got.types as { name: string }[]).map((t) => t.name);
    else note = "The list of events could not be loaded.";
    redraw();
  }

  /** Why the form cannot be saved yet, or "". */
  function missing(f: Form): string {
    if (!f.name.trim()) return "Give it a name first.";
    let u: URL;
    try { u = new URL(f.url.trim()); } catch { return "Add the full address, starting with https://."; }
    if (u.protocol !== "https:" || u.username || u.password) return "The address must start with https:// and hold no name or password.";
    return f.types.length ? "" : "Pick at least one event.";
  }

  async function save(): Promise<void> {
    const f = form;
    if (!f) return;
    note = missing(f);
    if (note) { redraw(); return; }
    const input = { name: f.name.trim(), url: f.url.trim(), eventTypes: f.types };
    await s.run("It was not saved.", async () => {
      let out: unknown;
      if (f.id) out = await act("devk.change", { webhookId: f.id, ...input });
      else {
        const what = JSON.stringify(input);
        if (tried?.what !== what) tried = { what, key: nonce() };
        out = await act("devk.add", { ...input, idempotencyKey: tried.key });
      }
      const wait = held(out);
      form = null; tried = null;
      if (wait) return wait;
      const made = obj(out);
      if (!f.id && typeof made["secret"] === "string") {
        open = String(obj(made["webhook"])["id"] ?? "");
        secret = { id: open, value: made["secret"] };
        sent = null; sentOpen = false;
      }
      return f.id ? "Saved." : "The webhook was added.";
    });
    await load();
  }

  async function on(h: Hook, name: string): Promise<void> {
    const webhookId = h.id;
    if (name === "toggle") {
      await s.run("It was not changed.", async () => held(await act("devk.change", { webhookId, active: !h.active })) ?? (h.active ? "Turned off." : "Turned on."));
    } else if (name === "test") {
      await s.run("The test was not sent.", async () => {
        const out = await act("devk.test", { webhookId, idempotencyKey: nonce() });
        const wait = held(out);
        const d = obj(out)["delivery"] as Delivery | undefined;
        return wait ?? (d ? `Test ${said(d)}.` : "The test was sent.");
      });
      if (sentOpen) await deliveries();
    } else if (name === "rotate") {
      await s.run("The secret was not changed.", async () => {
        const out = await act("devk.rotate", { webhookId });
        const wait = held(out);
        if (wait) return wait;
        const value = obj(out)["secret"];
        if (typeof value !== "string") throw new Error("");
        secret = { id: webhookId, value };
        return "The old secret no longer works.";
      });
    } else if (name === "delete") {
      await s.run("It was not deleted.", async () => {
        const out = await act("devk.delete", { webhookId });
        const wait = held(out);
        if (wait) return wait;
        if (obj(out)["deleted"] === false) throw new Error("");
        open = ""; secret = null;
        return "The webhook was deleted.";
      });
    }
    await load();
  }

  async function again(id: string): Promise<void> {
    await s.run("It was not sent again.", async () => {
      const out = await act("devk.again", { deliveryId: id, idempotencyKey: nonce() });
      const wait = held(out);
      const d = obj(out)["delivery"] as Delivery | undefined;
      return wait ?? (d ? `Sent again: ${said(d)}.` : "Sent again.");
    });
    await deliveries();
  }

  function formHtml(f: Form): string {
    let h = L(`${inp("devk-name", "Name", f.name)} ${inp("devk-url", "https:// address to send to", f.url)}`);
    h += L("Use an address you control. Events can hold shared work from this workspace.", "g");
    h += f.types.length ? L(`Sends: ${f.types.map((t) => `${E(t)} ${pw("Remove", "devk-drop", `data-id="${E(t)}" aria-label="Remove ${E(t)}"`, "q")}`).join(", ")}.`) : L("No events picked yet.", "g");
    if (events) {
      const q = f.find.trim().toLowerCase();
      const all = q ? events : [...new Set(events.map((n) => `${n.split(".")[0]}.*`))];
      const hits = all.filter((n) => n.toLowerCase().includes(q) && !f.types.includes(n));
      h += L(`${inp("devk-find", "Find an event", f.find)} ${btn("Find", "devk-find")}`);
      h += L(hits.slice(0, 30).map((n) => pw(E(n), "devk-pick", `data-id="${E(n)}"`, "q")).join(", ") || "No event matches.", "g");
      if (hits.length > 30) h += L("There are more. Type part of a name to find them.", "g");
    }
    h += L(`${btn("Save webhook", "devk-save", "", "pri")} ${pw("Cancel", "devk-cancel", "", "q")}`);
    return `<div class="vs-d">${h}</div>`;
  }

  function sentHtml(): string {
    if (sentFailed && !sent) return L("What was sent could not be loaded.", "g");
    if (!sent) return L("Reading what was sent.", "g");
    let h = sent.length ? "" : L("Nothing has been sent yet.", "g");
    h += sent.map((d) => {
      const sure = s.sure === `again:${d.id}`;
      return L(`${E(d.eventType)}, ${E(said(d))}. ${E(fmtAt(d.at))}. Tries: ${Number(d.attempts)}${d.httpStatus ? `, answer ${Number(d.httpStatus)}` : ""}. ${pw(sure ? "Press again to send it again" : "Send again", "devk-again", `data-id="${E(d.id)}"`, "q")}`, "g")
        + (sure ? L("The receiver may act on it a second time.", "g") : "");
    }).join("");
    if (sentNext) h += L(pw("Show older deliveries", "devk-oldersent"));
    return h + L(pw("Read deliveries again", "devk-resent", "", "q"));
  }

  function detail(h: Hook): string {
    const id = `data-id="${E(h.id)}"`;
    let x = L(`Sends to ${E(h.url)}`) + L(`Events: ${E(h.eventTypes.join(", "))}.`, "g");
    if (h.filter) x += L("It only sends events that match its conditions.", "g");
    x += L(`Signing secret ends in ${E(h.secretHint)}.`, "g");
    x += L(`${h.lastDeliveryAt ? `Last sent ${E(fmtAt(h.lastDeliveryAt))}.` : "Nothing sent yet."} Failures in a row: ${Number(h.failureStreak)}.`, "g");
    if (secret?.id === h.id) {
      x += L("Copy this signing secret now. It is shown only this once.");
      x += L(`<code class="vs-code" data-secret="webhook-secret">${E(secret.value)}</code>`);
      x += L(`${btn("Copy", "devk-copy", "", "pri")} ${pw("I have saved it", "devk-saved")}`);
    }
    const rot = s.sure === `rotate:${h.id}`, del = s.sure === `delete:${h.id}`;
    x += L([
      pw("Change", "devk-edit", id),
      pw("Send a test", "devk-test", id),
      pw(h.active ? "Turn off" : "Turn on", "devk-toggle", id),
      pw(sentOpen ? "Hide deliveries" : "Show deliveries", "devk-sent", id),
      pw(rot ? "Press again to make a new secret" : "New signing secret", "devk-rotate", id, "q"),
      pw(del ? "Press again to delete" : "Delete", "devk-delete", id, "q"),
    ].join(" "));
    if (rot) x += L("The secret used now stops working. Your receiver needs the new one.", "g");
    if (del) x += L("Deliveries still waiting are dropped. This cannot be undone.", "g");
    if (sentOpen) x += sentHtml();
    return `<div class="vs-d">${x}</div>`;
  }

  return {
    load: () => load(),
    html(): string {
      if (!hooks) return "";
      let h = `<p class="vs-sub">Webhooks</p>`;
      h += L("A webhook tells another service when something happens here.", "g");
      if (note) h += L(E(note));
      h += hooks.length ? hooks.map((k) => L(`${pw(E(k.name), "devk-open", `data-id="${E(k.id)}" aria-expanded="${open === k.id}"`, "q")} ${k.active ? "On" : "Off"}${k.failureStreak ? `, ${Number(k.failureStreak)} failures in a row` : ""}`, "g") + (form?.id === k.id ? formHtml(form) : open === k.id ? detail(k) : "")).join("") : L("No webhooks yet.", "g");
      if (next) h += L(pw("Show more webhooks", "devk-morehooks"));
      return h + (form && !form.id ? formHtml(form) : L(pw("Add a webhook", "devk-new")));
    },
    press(name: string, id: string): void {
      const find = (x: string) => hooks?.find((k) => k.id === x);
      note = "";
      if (name === "open") { open = open === id ? "" : id; form = null; secret = null; sent = null; sentOpen = false; redraw(); }
      else if (name === "new") { secret = null; open = ""; void edit(); }
      else if (name === "edit") { const h = find(id); if (h) void edit(h); }
      else if (name === "cancel") { form = null; redraw(); }
      else if (name === "copy" && secret) void copy(secret.value).then(() => { note = "Copied."; redraw(); }, () => { note = "Copying does not work here. Select the secret and copy it."; redraw(); });
      else if (name === "saved") { secret = null; redraw(); }
      else if (name === "save") void save();
      else if (name === "find") redraw();
      else if (name === "pick" || name === "drop") {
        if (!form) return;
        form.types = name === "pick" ? [...form.types, id] : form.types.filter((t) => t !== id);
        redraw();
      } else if (name === "sent") { sentOpen = !sentOpen; sent = null; redraw(); if (sentOpen) void deliveries(); }
      else if (name === "resent") void deliveries();
      else if (name === "oldersent") void deliveries(true);
      else if (name === "morehooks") void load(true);
      else if (name === "again") void again(id);
      else { const h = find(id); if (h) void on(h, name); }
    },
    input(key: string, value: string): void {
      if (form && (key === "name" || key === "url" || key === "find")) form[key] = value;
    },
  };
}
