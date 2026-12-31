// Connected apps: the accounts Vyre itself signs in to. See them, test, sign in again, disconnect, connect another.
import { act, acts, button, field, get, heading, link, note, text, type Host, type Panel } from "./host.ts";
import { keep } from "./store.ts";

interface Account { connectionId: string; connector: string; title: string; owner: { kind: string }; state: string }
interface Kind { key: string; title: string; mode: string; state: string; secrets: { name: string; description: string }[] }

const STATE: Record<string, string> = { pending: "Waiting to finish", active: "Working", paused: "Paused", needs_reconnect: "Needs you to sign in again", failing: "Not answering" };
const HEALTH: Record<string, string> = { healthy: "It works.", degraded: "It works in part.", down: "It is not working." };
/** Company-wide setups and incoming hooks are set up in the Console, not by connecting an account here */
const BY_HAND = new Set(["webhook_only", "dwd"]);

export function accountsPanel(h: Host): Panel {
  let accounts: Account[] | null = null, kinds: Kind[] = [], canAddSpace = false, failed = false;
  let pick: Kind | null = null, who: "person" | "space" = "person", title = "", url = "", asking = "";
  let typed: Record<string, string> = {};

  async function load(): Promise<void> {
    failed = true;
    accounts = (await get<{ connections: Account[] }>(h, "learn.app.accounts"))?.connections ?? [];
    failed = false;
    kinds = ((await get<{ connectors: Kind[] }>(h, "learn.app.kinds"))?.connectors ?? []).filter((k) => k.state === "live" && !BY_HAND.has(k.mode));
    canAddSpace = !!(await get<{ canAddSpace?: boolean }>(h, "learn.home"))?.canAddSpace;
  }

  async function connect(k: Kind): Promise<void> {
    const values = k.secrets.map((x, i) => ({ key: x.name, value: (typed[`k${i}`] ?? "").trim() })).filter((x) => x.value);
    const secrets = await keep(h, k.key, who === "space", values);
    const r = await act<{ connection: { state: string }; authUrl?: string }>(h, "learn.app.connect", { connector: k.key, title: title.trim() || k.title, ownerKind: who, ...(values.length ? { secrets } : {}) });
    typed = {};
    pick = null;
    url = r.authUrl ?? "";
    await load();
    panel.msg = url ? "Sign in to finish." : `${k.title} is added. ${STATE[r.connection.state] ?? ""}`.trim();
  }

  const row = (c: Account): string => {
    const confirm = asking === c.connectionId ? `<div class="ask2"><p>Disconnect ${text(c.title)}? Vyre stops using this account.</p>${acts(button("x.disconnectyes", "Disconnect", { id: c.connectionId, cls: "pri" }), button("x.keep", "Keep it"))}</div>` : "";
    return `<div class="cr"><div><b>${text(c.title)}</b><span class="dim">${text(c.connector)}. ${c.owner.kind === "space" ? "For the Space" : "For one person"}. ${text(STATE[c.state] ?? c.state)}.</span></div>${acts(button("x.acctest", "Test", { id: c.connectionId }), button("x.reconnect", "Sign in again", { id: c.connectionId }), button("x.disconnect", "Disconnect", { id: c.connectionId }))}</div>${confirm}`;
  };
  const form = (k: Kind): string => {
    const fields = k.secrets.map((x, i) => field(`k${i}`, x.name, typed[`k${i}`] ?? "", { secret: true, hint: x.description })).join("");
    const whoFor = canAddSpace ? acts(button("x.who", "Only you", { id: "person", on: who === "person" }), button("x.who", "Everyone here", { id: "space", on: who === "space" })) : "";
    return `<h2 class="h2">${text(k.title)}</h2>${field("name", "Name for this connection", title || k.title)}${fields}${fields ? '<p class="wh dim">Keys are kept in the Vault.</p>' : ""}${whoFor}${acts(button("x.connect", "Connect", { cls: "pri" }), button("x.keep", "Cancel"))}`;
  };

  const panel: Panel = {
    msg: "",
    load,
    html() {
      if (failed || !accounts) return `${heading("Connected apps")}${note(panel.msg)}`;
      const list = accounts.map(row).join("") || '<p class="wh dim">No app is connected yet.</p>';
      const more = kinds.map((k) => `<div class="cr"><div><b>${text(k.title)}</b></div>${button("x.new", "Connect", { id: k.key })}</div>`).join("");
      return `${heading("Connected apps")}${url ? link(url, "Open the sign-in") : ""}${note(panel.msg)}${pick ? form(pick) : `${list}<section class="sec"><div class="sl"><span>Connect an app</span></div>${more}</section>`}`;
    },
    input(name, value) {
      if (name === "name") title = value;
      else typed[name] = value;
    },
    async press(a, id) {
      panel.msg = "";
      if (a === "x.new") { pick = kinds.find((k) => k.key === id) ?? null; typed = {}; title = ""; url = ""; who = "person"; }
      else if (a === "x.who") who = id === "space" ? "space" : "person";
      else if (a === "x.keep") { pick = null; asking = ""; typed = {}; }
      else if (a === "x.connect" && pick) await connect(pick);
      else if (a === "x.acctest") {
        const r = await act<{ state: string; detail?: string }>(h, "learn.app.test", { connectionId: id });
        panel.msg = r.detail || HEALTH[r.state] || "";
        await load();
      } else if (a === "x.reconnect") {
        url = (await act<{ authUrl?: string }>(h, "learn.app.reconnect", { connectionId: id })).authUrl ?? "";
        if (!url) { await load(); panel.msg = "No sign-in was needed."; }
      } else if (a === "x.disconnect") asking = id ?? "";
      else if (a === "x.disconnectyes" && asking === id && id) {
        await act(h, "learn.app.delete", { connectionId: id });
        asking = "";
        await load();
      }
    },
  };
  return panel;
}
