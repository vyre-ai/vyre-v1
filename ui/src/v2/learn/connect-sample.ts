// What the sample mode answers for the connector panels: a made-up catalog, account and site. Nothing here leaves the page.
const home = { mine: [], space: [], agents: [], admin: true, canAddSpace: true, policy: { spaceAdders: "admins", allowListOn: false, allowList: [] } };
const reads: Record<string, unknown> = {
  "learn.home": home,
  "learn.registry": { offline: false, entries: [{ id: "sample/crm", name: "sample/crm", title: "Example CRM", description: "Contacts and deals.", allowed: true, remote: { url: "https://crm.example.com/mcp", transport: "http", headers: [] } }] },
  "learn.agents": { agents: [{ agentId: "mira", name: "Mira" }, { agentId: "otto", name: "Otto" }] },
  "learn.mcp.tools": { servers: [] },
  "learn.vault.folders": { folders: [{ id: "f1", name: "Mine", scope: "mine" }] },
  "learn.space": { space: { kind: "company" } },
  "learn.app.accounts": { connections: [{ connectionId: "con_1", connector: "mail", title: "Office mail", owner: { kind: "space" }, state: "active" }] },
  "learn.app.kinds": { connectors: [{ key: "mail", title: "Mail", mode: "api", state: "live", secrets: [{ name: "api_key", description: "From your account page" }] }] },
  "learn.sites": { sites: [{ id: "s1", host: "app.example.com", runsIn: "both", rights: [{ agentId: "mira", right: "read" }] }] },
};
const writes: Record<string, unknown> = {
  "learn.mcp.add_mine": { connection: { connectionId: "mcs_sample" } },
  "learn.mcp.add_space": { connection: { connectionId: "mcs_sample" } },
  "learn.mcp.signin": { authUrl: "https://signin.example.com/" },
  "learn.vault.folder": { folder: { id: "f2" } },
  "learn.vault.put": { item: { name: "Sample_key", handle: "#Sample_key" } },
  "learn.app.connect": { connection: { state: "active" } },
  "learn.app.test": { state: "healthy" },
  "learn.app.reconnect": {},
};
const DONE = ["learn.mcp.update", "learn.mcp.forget", "learn.vault.share", "learn.ask", "learn.app.delete", "learn.site.set", "learn.site.remove", "learn.policy.set"];

export const connectSample: Record<string, () => unknown> = Object.fromEntries(
  [...Object.entries(reads), ...Object.entries(writes), ...DONE.map((n) => [n, { ok: true }] as const)].map(([n, v]) => [n, () => structuredClone(v)]),
);
