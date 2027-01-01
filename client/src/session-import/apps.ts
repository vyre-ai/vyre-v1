// The apps a person's own chats can come from: the name shown, the mark beside it and the name the server keeps.
export type SessionApp = "claude" | "codex" | "cowork" | "grok" | "opencode" | "pi" | "hermes" | "chatgpt" | "claude_ai";

const APPS: Record<SessionApp, { name: string; mark: string; kept: string }> = {
  claude: { name: "Claude Code", mark: "claude", kept: "claude_code" },
  codex: { name: "Codex", mark: "openai", kept: "codex" },
  cowork: { name: "Cowork", mark: "claude", kept: "cowork" },
  grok: { name: "Grok", mark: "grok", kept: "grok" },
  opencode: { name: "OpenCode", mark: "opencode", kept: "opencode" },
  pi: { name: "Pi", mark: "pi", kept: "pi" },
  hermes: { name: "Hermes", mark: "hermes", kept: "hermes" },
  // from the file a person downloads on chatgpt.com or claude.ai (export.ts)
  chatgpt: { name: "ChatGPT", mark: "openai", kept: "chatgpt" },
  claude_ai: { name: "Claude", mark: "claude", kept: "claude_ai" },
};

/** By the app's own id or by the name the server keeps. */
export function sessionApp(id: string): { name: string; mark: string; kept: string } {
  return Object.values(APPS).find((a) => a.kept === id) ?? APPS[id as SessionApp] ?? APPS.claude;
}

/** Where the first Claude account of a computer lives, as a person writes it. */
const USUAL = "~/.claude";
/** The folder of a further account (~/.claude-work); nothing for the usual one, for an app without accounts and for a Mac app that does not say. */
export const further = (account: string | null | undefined): string | undefined => (account && account !== USUAL ? account : undefined);
/** One account of one app. The usual one is the app's own id, as it was before there were more. */
export const accountKey = (app: string, account: string | null | undefined): string => [app, further(account)].filter(Boolean).join(" ");
/** The name a person sees for it. */
export const accountName = (account: string | null | undefined): string => account || USUAL;
