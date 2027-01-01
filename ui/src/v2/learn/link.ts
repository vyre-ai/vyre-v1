// A pasted GitHub link: a skill, a plugin or a server that lives in a repository. The server reads it and says what it is; nothing is installed until Add.
import { acts, button, note, text } from "./host.ts";

export interface LinkPlan {
  planId: string;
  kind: "skill" | "plugin" | "mcp_local" | "mcp_remote" | "site";
  name: string;
  summary: string;
  repo: string;
  needs: { domains: string[]; vaultKeys: string[]; files: string[] };
  problems: string[];
}
export type Agent = { agentId: string; name: string };

/** The GitHub link to read, or "" when what was pasted is something else. A link to a SKILL.md file means its folder. */
export function githubLink(pasted: string): string {
  const t = pasted.trim();
  if (/\s/.test(t)) return "";
  const raw = /^https:\/\/raw\.githubusercontent\.com\/([^/]+)\/([^/]+)\/([^/]+)\/(.*?)SKILL\.md$/i.exec(t);
  const blob = /^https:\/\/github\.com\/([^/]+)\/([^/]+)\/blob\/([^/]+)\/(.*?)SKILL\.md$/i.exec(t);
  const file = raw ?? blob;
  if (file) return `https://github.com/${file[1]}/${file[2]}/tree/${file[3]}/${file[4]}`.replace(/\/$/, "");
  return /^https:\/\/github\.com\/[^/]+\/[^/]+|^github:[^/]+\/[^/]+/i.test(t) ? t : "";
}

/** A plugin or a server in a repository runs in one agent's sandbox, so an agent has to be picked. */
export const needsAgent = (p: LinkPlan): boolean => p.kind === "plugin" || p.kind === "mcp_local";

const KIND = { skill: "Skill", plugin: "Plugin", mcp_local: "MCP server", mcp_remote: "MCP server", site: "Site" };

export function linkView(p: LinkPlan, o: { canAddSpace: boolean; who: "mine" | "space"; agents: Agent[]; agent: string }): string {
  const needs = [
    p.needs.domains.length ? `Reaches ${p.needs.domains.join(", ")}` : "",
    p.needs.vaultKeys.length ? `Uses the keys ${p.needs.vaultKeys.join(", ")}` : "",
    ...p.needs.files,
  ].filter(Boolean);
  const site = p.kind === "site";
  const who = o.canAddSpace ? acts(button("x.who", needsAgent(p) ? "One agent" : "Only you", { id: "mine", on: o.who === "mine" }), button("x.who", "Everyone here", { id: "space", on: o.who === "space" })) : "";
  const pick = needsAgent(p) && o.who === "mine" ? `<p class="wh">Which agent runs it?</p>${acts(...o.agents.map((a) => button("x.agent", a.name, { id: a.agentId, on: o.agent === a.agentId })))}` : "";
  return `<h2 class="h2">${text(p.name)}</h2><p class="gist">${text(`${KIND[p.kind]} from ${p.repo}`)}</p><p class="wh">${text(p.summary)}</p>${needs.map((n) => `<p class="wh dim">${text(n)}</p>`).join("")}${p.problems.map((n) => note(n)).join("")}${
    site ? '<p class="wh">This is a website, not a skill or a server. Add it under Sites.</p>' : who + pick
  }${acts(site ? "" : button("x.go", "Add", { cls: "pri" }), button("x.other", "Choose another"))}`;
}
