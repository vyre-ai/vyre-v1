// A change made through an outside tool server, in words for the request that waits and the line that stays after the answer. Read by the Gate and by the screens, so the two say the same.
import { appName, hubById } from "./mcp-hubs.ts";
import { visibleWords } from "./visible-text.ts";

const text = (v: unknown): string => (typeof v === "string" ? v : "");

/** "send message in Slack" for a hub tool (the hub names the app in the tool), the tool's own words for any other server. Null when no tool is named. */
export function outsideTool(input: Record<string, unknown>): { phrase: string; hub?: string } | null {
  const tool = text(input["tool"]);
  if (!tool) return null;
  const hub = hubById(text(input["server"]));
  const words = (hub ? tool.replace(/^[A-Za-z0-9]+[_-]/, "") : tool).replace(/[_-]+/g, " ").trim().toLowerCase();
  return { phrase: hub ? `${words} in ${appName(hub.appOf(tool))}` : words, ...(hub ? { hub: hub.name } : {}) };
}

/** What the call does, without who asks. A tool that is no hub app is named with its server, and in quotes: neither name is Vyre's own. */
export function outsideAsked(cap: string, input: Record<string, unknown>): string | null {
  const outside = cap === "engine.mcp.call" ? outsideTool(input) : null;
  if (!outside) return null;
  if (outside.hub) return visibleWords(outside.phrase);
  const server = visibleWords(text(input["server"])).trim();
  return `use the tool "${visibleWords(outside.phrase)}"${server ? ` from ${server}` : ""}`;
}
