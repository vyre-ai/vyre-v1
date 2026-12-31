// On one connector's page: test it, sign in, remove it. Only the person who may manage it is offered the last two.
import { check } from "./health.ts";
import { act, acts, button, callbackUri, get, link, NO_CALLBACK, note, text, type Host, type Panel } from "./host.ts";

interface Row { key: string; name: string; title?: string; connectionId?: string; agentId?: string; usedBy: string[]; auth?: string; health: string; canManage?: boolean }
interface Home { mine: Row[]; space: Row[]; agents: Row[] }

/** `id` is the row's connection id, or its key. `gone` is called after it is removed. */
export function managePanel(h: Host, id: string, gone: () => Promise<void>): Panel {
  let row: Row | undefined, asking = false, url = "", words = "";

  const panel: Panel = {
    msg: "",
    async load() {
      const home = await get<Home>(h, "learn.home");
      row = [...(home?.mine ?? []), ...(home?.space ?? []), ...(home?.agents ?? [])].find((r) => (r.connectionId || r.key) === id);
    },
    html() {
      if (!row) return "";
      const owns = !!row.connectionId && !!row.canManage;
      const oauth = owns && (row.auth === "oauth" || row.health === "needs_signin");
      const confirm = asking ? `<div class="ask2"><p>Remove ${text(row.title || row.name)}? Its agents can no longer use it. Its key stays in the Vault.</p>${acts(button("x.removeyes", "Remove", { cls: "pri" }), button("x.keep", "Keep it"))}</div>` : "";
      return `<section class="sec"><div class="sl"><span>Connection</span></div>${acts(button("x.test", "Test"), oauth ? button("x.signin", "Sign in") : "", owns ? button("x.remove", "Remove") : "")}${url ? link(url, "Open the sign-in") : ""}${confirm}${note(words)}${note(panel.msg)}</section>`;
    },
    input() {},
    async press(a) {
      panel.msg = "";
      if (!row) return;
      if (a === "x.test") words = (await check(h, row.name, row.usedBy[0] ?? row.agentId, row.auth === "oauth")).words;
      else if (a === "x.signin") {
        const redirectUri = callbackUri();
        if (!redirectUri) panel.msg = NO_CALLBACK;
        else url = (await act<{ authUrl: string }>(h, "learn.mcp.signin", { connectionId: row.connectionId, redirectUri })).authUrl;
      } else if (a === "x.remove") asking = true;
      else if (a === "x.keep") asking = false;
      else if (a === "x.removeyes" && asking) {
        await act(h, "learn.mcp.forget", { connectionId: row.connectionId });
        await gone();
      }
    },
  };
  return panel;
}
