// A Codex or Grok sign-in as the engine may see it. The secret part of each token stays at this turn's network edge (sandbox/src/egress-secrets.ts), which puts it back only on the way to the provider.
// The file keeps the readable claims the CLI needs (account, expiry); what is in the folder is no sign-in anywhere else, for this person or for whoever else reads it.

import { placeholderFor } from "../../sandbox/src/egress-secrets.ts";
import { CredentialFilesError, parseCredentialFiles } from "./credential-files.ts";

const HELD = "vyre-holds-this";
const PROVIDERS = [
  { file: ".codex/auth.json", name: "codex", hosts: ["chatgpt.com"], paths: ["/backend-api/codex", "/backend-api/wham", "/backend-api/ps"] },
  { file: ".grok/auth.json", name: "grok", hosts: ["cli-chat-proxy.grok.com", "api.x.ai"] },
] as const;
const API_KEY_HOSTS = ["api.openai.com"];
const JWT = /^(eyJ[A-Za-z0-9_-]*[.][A-Za-z0-9_-]+[.])([A-Za-z0-9_-]+)$/;
const SHORTEST = 16;
export interface HeldSignin {
  /** Starts "signin:": a use with no Vault item of its own, the Vault records the sign-in when it fills it. */
  itemId: string;
  value: string;
  hosts: readonly string[];
  /** The only addresses on those hosts that get the real pass: what the CLI itself calls, not the rest of the account. Absent: any. */
  paths?: readonly string[];
  placeholder: string;
}

/** The files to write, and what the edge must hold for them. A file map with no Codex or Grok sign-in in it comes back as it was, with nothing to hold. */
export function standInSignin(json: string): { files: string; held: HeldSignin[] } {
  const files = parseCredentialFiles(json);
  const held: HeldSignin[] = [];
  for (const p of PROVIDERS) {
    const text = files[p.file];
    if (text === undefined) continue;
    const before = held.length;
    const hold = (token: string, hosts: readonly string[], paths?: readonly string[]): string => {
      const jwt = JWT.exec(token);
      const [shown, value] = jwt && jwt[2]!.length >= SHORTEST ? [jwt[1]!, jwt[2]!] : ["", token];
      const placeholder = placeholderFor(value);
      if (!held.some((h) => h.placeholder === placeholder))
        held.push({ itemId: `signin:${p.name}`, value, hosts, ...(paths ? { paths } : {}), placeholder });
      return `${shown}${placeholder}`;
    };
    const walk = (v: unknown, key: string): unknown => {
      if (Array.isArray(v)) return v.map((x) => walk(x, key));
      if (v !== null && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x, k)]));
      if (typeof v !== "string" || v === "") return v;
      if (key === "refresh_token") return HELD;
      if (key === "access_token" || key === "key") return hold(v, p.hosts, "paths" in p ? p.paths : undefined);
      if (key === "OPENAI_API_KEY") return hold(v, API_KEY_HOSTS);
      // any other signed token (the id token) is shown without its signature
      return v.replace(JWT, `$1${HELD}`);
    };
    let out: unknown;
    try {
      out = walk(JSON.parse(text), "");
    } catch {
      throw new CredentialFilesError("The saved sign-in is not readable. Sign in again.");
    }
    // a sign-in whose token is not where it is expected is not written as it is
    if (held.length === before) throw new CredentialFilesError("The saved sign-in is not readable. Sign in again.");
    files[p.file] = JSON.stringify(out);
  }
  return { files: JSON.stringify(files), held };
}
