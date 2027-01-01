// The capabilities behind the connector panels: one name, one capability, the input as given and the answer as it came.
// Nothing here adds a permission: the server decides each call, and a refusal is shown in its words.
import type { LiveMap, LiveMaps } from "../provider/types.ts";

const as = (cap: string): LiveMap => ({ cap });
const fixed = (cap: string, input: unknown): LiveMap => ({ cap, input: () => input });

export const connectMaps: Required<Pick<LiveMaps, "get" | "act">> = {
  get: {
    "learn.home": fixed("plugins.connections.home", {}),
    "learn.registry": as("plugins.registry.search"),
    "learn.agents": fixed("agents.list", { limit: 100 }),
    "learn.mcp.tools": as("engine.mcp.tools"),
    "learn.vault.folders": as("vault.folders.list"),
    "learn.space": fixed("spaces.get", {}),
    "learn.app.accounts": fixed("connections.list", { whose: "all" }),
    "learn.app.kinds": fixed("connectors.list", { limit: 100 }),
    "learn.sites": fixed("browser.sites.list", {}),
  },
  act: {
    "learn.mcp.add_mine": as("plugins.connection.add_mine"),
    "learn.mcp.add_space": as("plugins.connection.add"),
    "learn.mcp.update": as("plugins.connection.update"),
    "learn.mcp.forget": as("plugins.connection.forget"),
    "learn.mcp.signin": as("engine.mcp.oauth_start"),
    "learn.link.read": as("install.from_link"),
    "learn.link.apply": as("install.apply"),
    "learn.vault.folder": as("vault.folders.create"),
    "learn.vault.put": as("vault.item.put"),
    "learn.vault.share": as("vault.share"),
    "learn.ask": as("vault.request"),
    "learn.app.connect": as("connections.create"),
    "learn.app.test": as("connections.test"),
    "learn.app.reconnect": as("connections.reconnect"),
    "learn.app.delete": as("connections.delete"),
    "learn.site.set": as("browser.sites.set"),
    "learn.site.remove": as("browser.sites.remove"),
    "learn.policy.set": as("plugins.connections.policy_set"),
  },
};
