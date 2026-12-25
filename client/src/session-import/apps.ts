// The apps a person's own chats can come from: the name shown, the mark beside it and the name the server keeps.
export type SessionApp = "claude" | "codex" | "cowork" | "grok" | "opencode";

const APPS: Record<SessionApp, { name: string; mark: string; kept: string }> = {
  claude: { name: "Claude Code", mark: "claude", kept: "claude_code" },
  codex: { name: "Codex", mark: "openai", kept: "codex" },
  cowork: { name: "Cowork", mark: "claude", kept: "cowork" },
  grok: { name: "Grok", mark: "grok", kept: "grok" },
  opencode: { name: "OpenCode", mark: "opencode", kept: "opencode" },
};

/** By the app's own id or by the name the server keeps. */
export function sessionApp(id: string): { name: string; mark: string; kept: string } {
  return Object.values(APPS).find((a) => a.kept === id) ?? APPS[id as SessionApp] ?? APPS.claude;
}
