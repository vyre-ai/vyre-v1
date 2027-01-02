// What GitHub sends back after "Connect GitHub" (host/src/routes/github-connect.ts): a code and a state, or a refusal, in the address's fragment. It is read once, early, and
// taken out of the address at once, so it is not kept in history or read twice. The code is only ever sent back to the server; it is never drawn or logged.
export type GithubReturn = { denied: true } | { denied: false; code: string; state: string };

let held: GithubReturn | null = null;
// What GitHub sends back after "Create one for us": the front (apps/app/src/v2/front.ts) moves the code and state into the fragment.
let made: { code: string; state: string } | null = null;

interface Page { location?: { hash?: string; pathname?: string; search?: string }; history?: { replaceState(data: unknown, unused: string, url: string): void } }

export function captureGithubReturn(): void {
  const g = globalThis as unknown as Page;
  const q = new URLSearchParams((g.location?.hash ?? "").replace(/^#/, ""));
  const code = q.get("github_connect_code");
  const state = q.get("github_connect_state");
  const denied = q.get("github_connect") === "denied";
  const madeCode = q.get("github_app_code"), madeState = q.get("github_app_state");
  if (madeCode && madeState) made = { code: madeCode, state: madeState };
  else if (!denied && !(code && state)) return;
  if (!madeCode) held = denied ? { denied: true } : { denied: false, code: code!, state: state! };
  g.history?.replaceState(null, "", `${g.location?.pathname ?? ""}${g.location?.search ?? ""}`);
}

export const hasGithubReturn = (): boolean => held !== null || made !== null;

export function takeManifestReturn(): { code: string; state: string } | null {
  const r = made;
  made = null;
  return r;
}

export function takeGithubReturn(): GithubReturn | null {
  const r = held;
  held = null;
  return r;
}
