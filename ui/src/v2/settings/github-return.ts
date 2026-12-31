// What GitHub sends back after "Connect GitHub" (host/src/routes/github-connect.ts): a code and a state, or a refusal, in the address's fragment. It is read once, early, and
// taken out of the address at once, so it is not kept in history or read twice. The code is only ever sent back to the server; it is never drawn or logged.
export type GithubReturn = { denied: true } | { denied: false; code: string; state: string };

let held: GithubReturn | null = null;

interface Page { location?: { hash?: string; pathname?: string; search?: string }; history?: { replaceState(data: unknown, unused: string, url: string): void } }

export function captureGithubReturn(): void {
  const g = globalThis as unknown as Page;
  const q = new URLSearchParams((g.location?.hash ?? "").replace(/^#/, ""));
  const code = q.get("github_connect_code");
  const state = q.get("github_connect_state");
  const denied = q.get("github_connect") === "denied";
  if (!denied && !(code && state)) return;
  held = denied ? { denied: true } : { denied: false, code: code!, state: state! };
  g.history?.replaceState(null, "", `${g.location?.pathname ?? ""}${g.location?.search ?? ""}`);
}

export const hasGithubReturn = (): boolean => held !== null;

export function takeGithubReturn(): GithubReturn | null {
  const r = held;
  held = null;
  return r;
}
