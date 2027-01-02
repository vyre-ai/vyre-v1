// Cloud storage on the Storage page of a real company: what is connected, and "Add cloud storage": pick a service, walk its folders, choose who sees it, add it. The folder stays at the
// service (mounts.add); nothing is moved or deleted. A person who may not see the mounts gets "" and the page has no cloud part.
import type { Dyn } from "./dyn.ts";
import { esc as E } from "./esc.ts";
import { held } from "./held.ts";

const SERVICES = [["google_drive", "Google Drive"], ["onedrive", "OneDrive"], ["sharepoint", "SharePoint"], ["dropbox", "Dropbox"]] as const;
type Kind = (typeof SERVICES)[number][0];
interface Account { connectionId: string; title: string; state: string }
/** Which connection a service is signed in with. */
const CONNECTOR: Record<Kind, string> = { google_drive: "google", onedrive: "microsoft", sharepoint: "microsoft", dropbox: "" };
interface Item { ref: string; name: string; isFolder: boolean; path?: string }
interface Mount { mountId: string; kind: string; provider: string; path?: string }
/** Where it goes in Files: the person's own folder unless they say everyone. */
const PLACES = [["personal", "Only me"], ["shared_knowledge", "Everyone here"]] as const;
const why = (e: unknown): string => String((e as { message?: unknown } | null)?.message ?? "").trim();
const name = (kind: string): string => SERVICES.find(([k]) => k === kind)?.[1] ?? kind;

export function makeCloud(c: Dyn) {
  const { ask, look, act, redraw, L, pw, btn, nonce } = c;
  let mounts: Mount[] | null = null, read = false, turn = 0, done = "";
  /** null: closed. kind "": choosing a service. */
  let open: { kind: Kind | ""; account: string; accounts: Account[]; trail: Item[]; items: Item[] | null; next: string; note: string; place: string; busy: boolean } | null = null;

  async function load(): Promise<void> {
    const out = await ask("settings.cloud-mounts");
    mounts = Array.isArray(out?.mounts) ? out.mounts.filter((m: Mount) => SERVICES.some(([k]) => k === m.kind)) : null;
    read = true;
    redraw();
  }

  /** A service is chosen: find who is signed in to it. One account goes straight to its folders, more than one is asked. */
  async function pick(kind: Kind): Promise<void> {
    const o = open!;
    Object.assign(o, { kind, account: "", accounts: [], trail: [], items: null, next: "", note: "" });
    const mine = ++turn;
    redraw();
    let accounts: Account[] = [];
    let failed = "";
    try {
      // Dropbox keeps its own sign-ins; the others are connections of the Space.
      if (kind === "dropbox") {
        const out = (await look("settings.cloud-dropbox", {})) as { connections?: { connectionId: string; email?: string; name?: string }[] } | null;
        accounts = (out?.connections ?? []).map((a) => ({ connectionId: a.connectionId, title: a.email || a.name || "Dropbox", state: "active" }));
      } else {
        const out = (await look("settings.cloud-accounts", { connector: CONNECTOR[kind] })) as { connections?: Account[] } | null;
        accounts = (out?.connections ?? []).filter((a) => a.state === "active");
      }
    } catch (e) { failed = `Could not look for a ${name(kind)} sign-in. ${why(e)}`.trim(); }
    if (mine !== turn || open !== o) return;
    o.accounts = accounts;
    if (accounts.length === 1) { o.account = accounts[0]!.connectionId; void list(); return; }
    if (!accounts.length) { o.items = []; o.note = failed || `${name(kind)} is not connected here yet. Connect it first.`; }
    redraw();
  }

  /** List the folder the person is in; an answer for a folder they have left is dropped. */
  async function list(cursor = ""): Promise<void> {
    const o = open;
    if (!o || !o.kind) return;
    const mine = ++turn, at = o.trail[o.trail.length - 1];
    if (!cursor) o.items = null;
    o.note = "";
    redraw();
    try {
      const out = (await look("settings.cloud-browse", { kind: o.kind, connectionId: o.account, ...(at ? { parent: at.ref } : {}), ...(cursor ? { cursor } : {}) })) as { items?: Item[]; next?: string } | null;
      if (mine !== turn || open !== o) return;
      if (!Array.isArray(out?.items)) throw new Error("");
      o.items = [...(cursor ? (o.items ?? []) : []), ...out.items.filter((i) => i.isFolder)];
      o.next = out.next ?? "";
    } catch (e) {
      if (mine !== turn || open !== o) return;
      o.items = [];
      o.next = "";
      o.note = (e as { code?: unknown } | null)?.code === "provider.auth_failed"
        ? `${name(o.kind)} is not connected, or its sign-in ran out. Connect it first.`
        : `Could not open ${name(o.kind)}. ${why(e)}`.trim();
    }
    redraw();
  }

  async function add(): Promise<void> {
    const o = open, at = o?.trail[o.trail.length - 1];
    if (!o || !o.kind || !at || o.busy) return;
    o.busy = true; o.note = ""; redraw();
    try {
      const tree = (await look("settings.cloud-roots", {})) as { roots?: { key: string; folderId?: string }[] } | null;
      const into = tree?.roots?.find((r) => r.key === o.place)?.folderId;
      if (!into) throw new Error("Files has no folder to put it in.");
      const source = { kind: o.kind, connectionId: o.account, ref: at.ref, ...(at.path ? { path: at.path } : {}) };
      const waits = held(await act("settings.cloud-add", { into, source, name: at.name, idempotencyKey: nonce() }));
      if (open === o) open = null;
      done = waits ?? `Added ${at.name}. It is in Files, and its files are coming in.`;
    } catch (e) {
      o.busy = false;
      o.note = `Not added. ${why(e)}`.trim();
    }
    await load();
  }

  function chooser(): string {
    const o = open!, cancel = pw("Cancel", "cl-close", "", "q");
    if (!o.kind) return `<div class="vs-d">${SERVICES.map(([k, n]) => L(pw(n, "cl-kind", `data-id="${k}"`))).join("")}${L(cancel)}</div>`;
    const at = o.trail[o.trail.length - 1];
    let h = L(E([name(o.kind), ...o.trail.map((i) => i.name)].join(" / ")));
    if (!o.account && o.accounts.length > 1) return `<div class="vs-d">${h}${L("Which account?")}${o.accounts.map((a) => L(pw(E(a.title), "cl-account", `data-id="${E(a.connectionId)}"`))).join("")}${L(`${pw("Back", "cl-open", "", "q")} ${cancel}`)}</div>`;
    if (o.items === null) h += L("Loading folders.", "g");
    else h += o.items.map((i) => L(pw(E(i.name), "cl-into", `data-id="${E(i.ref)}"`))).join("");
    if (o.items && !o.items.length && !o.note) h += L("No folders in here.", "g");
    if (o.next) h += L(pw("Show more", "cl-more", "", "q"));
    if (o.note) h += L(E(o.note));
    if (!at) return `<div class="vs-d">${h}${L(`${o.note ? `${pw("Open connections", "part", 'data-part="integrations"')} ` : ""}${pw("Back", "cl-open", "", "q")} ${cancel}`)}</div>`;
    h += L(`Who sees it: ${PLACES.map(([k, n]) => pw(n, "cl-place", `data-id="${k}" aria-pressed="${o.place === k}"`, o.place === k ? "on" : "q")).join(", ")}.`);
    h += L(`Vyre reads this folder and sends your edits back to ${name(o.kind)}. Adding it moves and deletes nothing.`, "g");
    h += L(`${btn(o.busy ? "Adding" : "Add this folder", "cl-add", "", "pri")} ${pw("Back", "cl-up", "", "q")} ${cancel}`);
    return `<div class="vs-d">${h}</div>`;
  }

  /** The part of the page. */
  function html(): string {
    if (!read) { read = true; void load(); return ""; }
    if (mounts === null) return "";
    let h = mounts.length ? mounts.map((m) => L(E(`${m.provider}${m.path ? `: ${m.path}` : ""}, in Files.`))).join("") : L("No cloud storage added yet.", "g");
    if (done) h += L(E(done));
    return h + (open ? chooser() : L(pw("Add cloud storage", "cl-open"), "g"));
  }

  /** A press on a thing of this part (data-a starts "cl-", given without it). */
  function press(what: string, id: string): void {
    if (open?.busy) return;
    if (what === "open") { open = { kind: "", account: "", accounts: [], trail: [], items: null, next: "", note: "", place: "personal", busy: false }; done = ""; turn++; }
    else if (what === "close") { open = null; turn++; }
    else if (!open) return;
    else if (what === "kind") { const k = SERVICES.find(([s]) => s === id)?.[0]; if (k) { void pick(k); return; } }
    else if (what === "account") { if (open.accounts.some((a) => a.connectionId === id)) { open.account = id; open.items = null; void list(); return; } }
    else if (what === "into") { const i = open.items?.find((x) => x.ref === id); if (i) { open.trail.push(i); void list(); return; } }
    else if (what === "up") { open.trail.pop(); void list(); return; }
    else if (what === "more") { void list(open.next); return; }
    else if (what === "place") open.place = PLACES.find(([k]) => k === id)?.[0] ?? open.place;
    else if (what === "add") { void add(); return; }
    redraw();
  }

  return { html, press, load };
}
