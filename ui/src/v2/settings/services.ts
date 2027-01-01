// Connected services in Settings: what is connected, connecting another, test, pause, resume, reconnect, remove. The same server calls as the older
// "Connected apps" pages (console/pages/AppsList.tsx and Connections.tsx). No key is typed here: a connection is given the name of a Vault item, never its value.
import type { LiveMaps } from "../provider/types.ts";
import type { Dyn } from "./dyn.ts";
import { esc as E } from "./esc.ts";
import { held } from "./held.ts";
import { refused } from "./refused.ts";

export const servicesMaps: LiveMaps = {
  get: {
    "services.apps": { cap: "connectors.list" },
    "services.list": { cap: "connections.list" },
    "services.vault": { cap: "vault.items.list" },
  },
  act: {
    "services.connect": { cap: "connections.create" },
    "services.test": { cap: "connections.test" },
    "services.pause": { cap: "connections.pause" },
    "services.resume": { cap: "connections.resume" },
    "services.reconnect": { cap: "connections.reconnect" },
    "services.remove": { cap: "connections.delete" },
  },
};

interface App { key: string; title: string; scope: "person" | "space"; secrets: { name: string; description: string }[] }
interface Link { connectionId: string; connector: string; title: string; owner: { kind: string; id: string }; state: string }
interface Item { handle: string; name: string; fieldKeys: string[] }

// these have company pages of their own, as in the older list
const OWN_PAGE: ReadonlySet<string> = new Set(["google", "microsoft", "github", "github_signin"]);
const STATE: Record<string, string> = { pending: "not finished", active: "connected", paused: "paused", needs_reconnect: "needs connecting again", failing: "not working" };
const HEALTH: Record<string, string> = { healthy: "It works.", degraded: "It works, but not well.", down: "It does not answer." };
const RESTORE = "Put the key right in its Vault item, then press Test. It stays unfinished until the service accepts it.";
const BADLINK = "The service did not give a safe sign-in address. Press Reconnect to try again.";
const HANDLE = /^#[A-Za-z0-9_]+(?:\.[A-Za-z0-9_]+)?$/;

/** An https address with no name or password in it, else "". */
function safeUrl(value: string): string {
  if (!URL.canParse(value)) return "";
  const u = new URL(value);
  return u.protocol === "https:" && !u.username && !u.password ? u.href : "";
}

/** Each thing of the Vault that can be picked: the item, and each of its fields. */
const choices = (items: Item[]): { handle: string; label: string }[] =>
  items.flatMap((i) => [
    { handle: i.handle, label: i.name },
    ...i.fieldKeys.filter((k) => /^[A-Za-z0-9_]+$/.test(k)).map((k) => ({ handle: `${i.handle}.${k}`, label: `${i.name}, ${k}` })),
  ]).filter((x) => HANDLE.test(x.handle));

/** `c` carries what the page draws with and reads through (settings.ts). `get` rejects where `ask` would answer null: a refusal is told apart from a failure. */
export function makeServices(c: Dyn) {
  const { get, act, redraw, L, pw, btn, inp, nonce } = c;
  let apps: App[] = [], links: Link[] = [], me = "";
  let read = false, barred = false, broken = "", busy = false;
  let note = "", signin = "", removing = "";
  let sheet: null | { app: App | null; title: string; picked: Record<string, { handle: string; label: string }>; open: string; find: string; items: Item[] | null } = null;

  async function pages(name: string, field: string, input: Record<string, unknown>): Promise<Dyn[]> {
    const rows: Dyn[] = [];
    let cursor: string | undefined;
    for (let n = 0; n < 10; n++) {
      const got = await get(name, { ...input, limit: 100, ...(cursor ? { cursor } : {}) });
      rows.push(...(got?.[field] ?? []));
      cursor = got?.next;
      if (!cursor) break;
    }
    return rows;
  }

  async function load(): Promise<void> {
    try {
      const [a, l, who] = await Promise.all([pages("services.apps", "connectors", { state: "live" }), pages("services.list", "connections", { whose: "all" }), get("settings.whoami")]);
      apps = a; links = l; me = String(who?.principal?.id ?? "");
      barred = false; broken = "";
    } catch (e) {
      barred = String((e as { code?: unknown } | null)?.code ?? "").startsWith("permission.");
      broken = barred ? "" : refused("Your connected services could not be read.", e);
    }
    read = true;
    redraw();
  }

  async function run(failed: string, go: () => Promise<void>, again = true): Promise<void> {
    if (busy) return;
    busy = true; note = ""; signin = ""; redraw();
    try { await go(); } catch (e) { note = refused(failed, e); }
    busy = false;
    if (again) await load(); else redraw();
  }

  /** Where the person goes on to sign in, when the service asks for it. */
  function goOn(url: unknown): boolean {
    if (typeof url !== "string" || !url) return false;
    signin = safeUrl(url);
    if (!signin) note = BADLINK;
    return true;
  }

  const appName = (key: string): string => apps.find((a) => a.key === key)?.title ?? key;

  function row(k: Link): string {
    const id = `data-id="${E(k.connectionId)}"`;
    const state = Object.hasOwn(STATE, k.state) ? STATE[k.state] : E(k.state);
    const whose = k.owner.kind === "space" ? "shared with the Space" : k.owner.id === me ? "yours" : "another person's";
    const head = `<b>${E(k.title)}</b>, ${E(appName(k.connector))}, ${whose}: ${state}.`;
    if (removing === k.connectionId) {
      return L(`${head} Remove it? Saved keys stay in the Vault, but this sign-in stops. Automations and syncs that use it may fail. ${pw("Remove it", "cn-removego", id)} ${pw("Keep it", "cn-removex", "", "q")}`);
    }
    // its owner, or anyone for a shared one (the server still decides): the older page's rule
    const may = k.owner.kind === "space" || k.owner.id === me;
    const more = may ? ` ${k.state === "paused" ? pw("Resume", "cn-resume", id) : pw("Pause", "cn-pause", id)} ${pw("Reconnect", "cn-reconnect", id)} ${pw("Remove", "cn-remove", id, "q")}` : "";
    return L(`${head} ${pw("Test", "cn-test", id)}${more}`);
  }

  function secretHtml(s: { name: string; description: string }): string {
    const sh = sheet!;
    const got = sh.picked[s.name];
    // The description is written for people; the name is the key the service is given.
    const head = `<b>${E(s.description || s.name)}</b>`;
    const id = `data-id="${E(s.name)}"`;
    if (sh.open !== s.name) return L(`${head} ${got ? `From ${E(got.label)}. ${pw("Change", "cn-open", id)}` : pw("Choose from the Vault", "cn-open", id)}`);
    const list = sh.items === null ? L("Reading the Vault.", "g")
      : choices(sh.items).map((x) => L(pw(E(x.label), "cn-item", `data-id="${E(x.handle)}"`))).join("") || L("Nothing in the Vault matches. Add the key in the Vault first, then come back.", "g");
    return L(head) + `<div class="vs-d">${L(`${inp("cnfind", "Search the Vault", sh.find)} ${pw("Search", "cn-find")} ${pw("Close", "cn-shut", "", "q")}`)}${list}</div>`;
  }

  function sheetHtml(): string {
    const sh = sheet!;
    const app = sh.app;
    if (!app) {
      const can = apps.filter((a) => !OWN_PAGE.has(a.key)).sort((x, y) => x.title.localeCompare(y.title));
      return L("Which service?") + (can.map((a) => L(pw(E(a.title), "cn-app", `data-id="${E(a.key)}"`))).join("") || L("No service is ready to connect.", "g"))
        + L(pw("Cancel", "cn-close", "", "q"));
    }
    const ready = !!sh.title.trim() && app.secrets.every((s) => sh.picked[s.name]);
    return L(`<b>${E(app.title)}</b>. ${app.scope === "space" ? "Everyone in the Space shares this connection." : "This connection is yours. Others cannot see it."}`)
      + L(`A name for it: ${inp("cnname", app.title, sh.title)}`)
      + (app.secrets.length ? L("Keys stay in the Vault. Pick where each one is kept.", "g") : L("You sign in at the service after you press Connect.", "g"))
      + app.secrets.map(secretHtml).join("")
      + (ready || !app.secrets.length ? "" : L("Choose each item above to connect.", "g"))
      + L(`${btn(busy ? "Connecting" : "Connect", "cn-create", "", "pri")} ${pw("Cancel", "cn-close", "", "q")}`);
  }

  /** The connected services part of the page, or "" when this person may not see it (the page then keeps its older line). */
  function html(): string {
    if (!read) return L("Reading your connected services.", "g");
    if (barred) return "";
    if (broken) return L(`${E(broken)} ${pw("Try again", "cn-again")}`);
    let h = links.map(row).join("") || L("Nothing is connected yet.", "g");
    h += sheet ? `<div class="vs-d">${sheetHtml()}</div>` : L(pw("Connect a service", "cn-add"), "g");
    if (signin) h += L(`<a href="${E(signin)}" target="_blank" rel="noopener noreferrer">Continue at the service</a> to finish. Then press Test: coming back does not mean it worked.`);
    return note ? h + L(E(note)) : h;
  }

  function create(): void {
    const sh = sheet, app = sh?.app;
    if (!sh || !app) return;
    const title = sh.title.trim();
    if (!title) { note = "Give it a name."; return; }
    if (!app.secrets.every((s) => sh.picked[s.name])) { note = "Choose each item from the Vault first."; return; }
    const secrets = Object.fromEntries(app.secrets.map((s) => [s.name, sh.picked[s.name]!.handle]));
    void run("It was not connected.", async () => {
      const got = await act("services.connect", { connector: app.key, title, ownerKind: app.scope, secrets, scopes: [], idempotencyKey: nonce() });
      const waits = held(got);
      sheet = null;
      if (waits) note = waits;
      else if (!goOn(got?.authUrl)) note = got?.connection?.state === "active" ? "Connected. Press Test to check it." : "Added, but not finished yet. Finish the setup at the service, then press Test.";
    });
  }

  function find(): void {
    const sh = sheet;
    if (!sh) return;
    const q = sh.find.trim();
    void run("The Vault could not be read.", async () => {
      const got = await get("services.vault", { ...(q ? { q } : {}), limit: 100 });
      sh.items = got?.items ?? [];
    }, false);
  }

  /** One action on a connection, said in `done` words unless it waits for approval. */
  function on(verb: "pause" | "resume" | "remove", id: string, failed: string, done: string): void {
    void run(failed, async () => {
      note = held(await act(`services.${verb}`, { connectionId: id })) ?? done;
      removing = "";
    });
  }

  /** A press on a thing of this part (data-a starts "cn-", given without it). */
  function press(name: string, id: string): void {
    if (busy) return;
    if (name === "add") { note = ""; signin = ""; sheet = { app: null, title: "", picked: {}, open: "", find: "", items: null }; }
    else if (name === "close") { note = ""; sheet = null; }
    else if (name === "app" && sheet) { const app = apps.find((a) => a.key === id) ?? null; sheet = { ...sheet, app, title: app?.title ?? "", picked: {}, open: "" }; }
    else if (name === "open" && sheet) { sheet.open = id; if (sheet.items === null) find(); }
    else if (name === "shut" && sheet) sheet.open = "";
    else if (name === "find") find();
    else if (name === "item" && sheet?.open) {
      const got = choices(sheet.items ?? []).find((x) => x.handle === id);
      if (got) { sheet.picked[sheet.open] = got; sheet.open = ""; note = ""; }
    }
    else if (name === "create") create();
    else if (name === "again") { read = false; void load(); }
    else if (name === "test") void run("It could not be tested.", async () => {
      const got = await act("services.test", { connectionId: id });
      const said = Object.hasOwn(HEALTH, String(got?.state)) ? HEALTH[String(got?.state)]! : "Tested.";
      note = `${links.find((k) => k.connectionId === id)?.title ?? "Connection"}: ${said}${got?.detail ? ` ${String(got.detail)}` : ""}`;
    });
    else if (name === "pause") on("pause", id, "It was not paused.", "Paused.");
    else if (name === "resume") on("resume", id, "It was not resumed.", "Resumed.");
    else if (name === "reconnect") void run("It was not reconnected.", async () => {
      const got = await act("services.reconnect", { connectionId: id });
      const waits = held(got);
      if (waits) note = waits;
      else if (!goOn(got?.authUrl)) note = RESTORE;
    });
    else if (name === "remove") removing = id;
    else if (name === "removex") removing = "";
    else if (name === "removego") on("remove", id, "It was not removed.", "Removed.");
    redraw();
  }

  /** Typed into a field of this part (data-in starts "cn"). */
  const input = (key: string, value: string): void => {
    if (!sheet) return;
    if (key === "cnname") sheet.title = value;
    else if (key === "cnfind") sheet.find = value;
  };

  return { load, html, press, input };
}
