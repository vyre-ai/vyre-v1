// Which environment variable or request header carries an account's key into an engine (spec 4.14, 2.17). The account is named by Vault handle; the value is filled at the last moment
// (fill-launcher.ts, fill-authorizer.ts) and never passes through anything that records, logs or sends it to the model.
import type { ApiId } from "../api/types.ts";
import type { CliId } from "../cli/types.ts";
import type { Where } from "../../../../lib/vault-use/run.ts";
import { SERVER_SIGNIN_ENV, SERVER_SIGNIN_FIELD } from "../../../../lib/claude-signin.ts";

export type CredentialKind = "api_key" | "subscription";

/** The environment name the filled sign-in files travel under, from the fill to the engine launcher, which removes it before the process starts. */
export const CRED_FILES_ENV = "VYRE_CRED_FILES";

interface EnvSlot {
  env: string;
  /** Field of the Vault item when the account ref names the whole item. */ field?: string;
}

// Claude Code reads a `claude setup-token` token from CLAUDE_CODE_OAUTH_TOKEN, or an API key from ANTHROPIC_API_KEY.
// CHECKED in the vendors' docs (30 Oct 2026): `codex exec` reads CODEX_API_KEY and the Grok CLI reads XAI_API_KEY. Whether either accepts it for a real turn still needs a real account (S7 live recording). Their subscription sign-ins are
// credential files (auth.json). The Vault item holds them as one field, `credentials`, a JSON map of path (relative to the engine's home) to file text. The fill puts that map in VYRE_CRED_FILES; the engine's launcher
// (modules/engine/credential-files.ts) takes it out of the environment, writes the files 0600 into the engine's own home for the turn and removes them when the process ends.
const CLI_ENV: Readonly<Record<CliId, Readonly<Partial<Record<CredentialKind, EnvSlot>>>>> = {
  claude_code: {
    subscription: { env: "CLAUDE_CODE_OAUTH_TOKEN", field: "setup_token" },
    api_key: { env: "ANTHROPIC_API_KEY" },
  },
  codex: { subscription: { env: CRED_FILES_ENV, field: "credentials" }, api_key: { env: "CODEX_API_KEY" } },
  grok: { subscription: { env: CRED_FILES_ENV, field: "credentials" }, api_key: { env: "XAI_API_KEY" } },
};

/** The handle to fill: the account ref as is when it names a field (`#Dana_Claude.token`), else the engine's default field of the item. */
function handleOf(ref: string, field: string | undefined): string {
  return ref.includes(".") || field === undefined ? ref : `${ref}.${field}`;
}

export interface CliCredential {
  env: string;
  handle: string;
}

/**
 * Which way a saved Claude account signs in. On the server, the sign-in Claude Code holds there (ticket 732) wins; a setup token wins over the sign-in files of "Use the sign-in on this computer" (owner
 * decision D2), which travel like Codex`s. The server`s folder reaches no other computer, so there a saved token stays in use. `has` says whether the item holds a field (a lookup that never leaves the
 * process). `here` says whether the person's own sign-in is on this machine: without it the mark is asked for last, because most accounts have none and a Vault that is asked for one on every turn
 * notes a refused call each time.
 */
export async function claudeSigninSlot(
  cred: CliCredential,
  ref: string,
  has: (handle: string) => Promise<boolean>,
  where: Where = "host",
  here = true,
): Promise<CliCredential> {
  if (ref.includes(".")) return cred;
  const server = { env: SERVER_SIGNIN_ENV, handle: `${ref}.${SERVER_SIGNIN_FIELD}` };
  if (where === "host" && here && (await has(server.handle))) return server;
  if (await has(cred.handle)) return cred;
  const files = `${ref}.credentials`;
  if (await has(files)) return { env: CRED_FILES_ENV, handle: files };
  // nothing else is saved: a sign-in that was kept on the server and is gone from it is told as that
  return (await has(server.handle)) ? server : cred;
}

/** Null when this engine cannot take this kind of account through its environment. */
export function cliCredential(cli: CliId, kind: CredentialKind, ref: string): CliCredential | null {
  const slot = CLI_ENV[cli][kind];
  return slot ? { env: slot.env, handle: handleOf(ref, slot.field) } : null;
}

const bearer = (h: string): Record<string, string> => ({ authorization: `Bearer ${h}` });

/** Auth header of each provider with the handle where the key goes. The Vault fill replaces the handle; the result goes to the HTTP layer only. */
export const API_AUTH: Readonly<Record<ApiId, (handle: string) => Record<string, string>>> = {
  anthropic: (h) => ({ "x-api-key": h }),
  openai: bearer,
  openrouter: bearer,
  xai: bearer,
  google: (h) => ({ "x-goog-api-key": h }),
  opencode_go: bearer,
  custom: bearer,
  local: () => ({}),
};
