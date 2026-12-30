// Claude Code signs in by itself on a team server that has a folder for what it keeps (VYRE_SIGNINS_DIR, ticket 732). On a person`s own computer, and on a server without the folder, nothing changes.
import { claudeProgram, signinsDir } from "../../../lib/claude-signin.ts";
import { createClaudeCliSignin } from "./claude-cli-signin.ts";
import type { ClaudeCliSignin } from "./claude-cli-signin.ts";

export function claudeCliDep(spaceKind: string | undefined, env: Record<string, string | undefined> = process.env): { claudeCli?: ClaudeCliSignin } {
  const root = spaceKind === "personal" ? null : signinsDir(env);
  return root ? { claudeCli: createClaudeCliSignin({ root, program: claudeProgram }) } : {};
}
