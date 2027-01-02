// The Websites window's rules: what a website and a version are called, what can be pressed, and how a write that waits or fails is said.
import { why } from "../why.ts";
import type { Domain, EnvEntry, EnvRow, Site, Version } from "./queries.ts";

export type Note = { text: string; bad?: boolean; task?: string };

export const WAITING = "is waiting for a yes before it happens.";

/** A write that waits for a yes answers {status: "held", taskId}. */
export const heldTask = (out: unknown): string | null => {
  const o = out as { status?: unknown; taskId?: unknown } | null;
  return o?.status === "held" && typeof o.taskId === "string" ? o.taskId : null;
};

export const refusal = (e: unknown): Note => ({
  text: why(e, "That did not work. Try again."),
  bad: true,
  ...((e as { code?: string } | null)?.code === "permission.needs_approval" ? { task: "" } : {}),
});

export type Tone = "ok" | "busy" | "bad" | "quiet";

export const running = (v: Pick<Version, "state">): boolean => v.state === "queued" || v.state === "building";

/** A version that did not build does not take a working website down, so it still says Online. */
export function siteState(s: Site): { word: string; tone: Tone } {
  if (s.blocked) return { word: "Taken down", tone: "bad" };
  if (s.state === "building") return { word: "Publishing", tone: "busy" };
  if (s.live) return { word: "Online", tone: "ok" };
  if (s.state === "failed" || s.lastDeploy?.state === "failed") return { word: "Did not publish", tone: "bad" };
  return { word: "Offline", tone: "quiet" };
}

export function versionState(v: Version): { word: string; tone: Tone } {
  if (v.current) return { word: "In use", tone: "ok" };
  if (v.state === "building") return { word: "Publishing", tone: "busy" };
  if (v.state === "queued") return { word: "Waiting to start", tone: "busy" };
  if (v.state === "failed") return { word: "Failed", tone: "bad" };
  if (v.state === "stopped") return { word: "Cancelled", tone: "quiet" };
  return { word: "Earlier", tone: "quiet" };
}

export const versionName = (v: Version): string => v.message || (v.commit ? `Change ${v.commit.slice(0, 7)}` : "Version");

const ACCESS: Record<NonNullable<Site["access"]>, string> = {
  public: "Anyone with the address can open it.",
  password: "Anyone with the password can open it.",
  space: "Only people in this Space can open it.",
  private: "Only you and people you share it with can open it.",
};
export const accessLine = (s: Site): string => (s.access ? ACCESS[s.access] : "");

export function domainState(d: Domain): { word: string; tone: Tone } {
  if (d.certificate === "failed") return { word: "Security certificate failed", tone: "bad" };
  if (!d.dnsOk) return { word: "Waiting for your domain settings", tone: "busy" };
  if (d.certificate === "issued") return { word: "Working", tone: "ok" };
  return { word: "Getting the security certificate", tone: "busy" };
}

/** Which of the buttons under a website's name make sense now. */
export function doable(s: Site, versions: readonly Version[]): { latest: boolean; online: boolean; offline: boolean } {
  if (s.blocked) return { latest: false, online: false, offline: !!s.live };
  const busy = s.state === "building" || versions.some(running);
  return {
    latest: !!s.source && !busy,
    online: !s.live && !busy && (!s.source || versions.some((v) => v.current)),
    offline: !!s.live,
  };
}

/** What a person pasted as a repository, as the product takes it. */
export const repoName = (text: string): string =>
  text
    .trim()
    .replace(/^(https?:\/\/)?(www\.)?github\.com\//i, "")
    .replace(/\.git$/, "")
    .replace(/\/+$/, "");

/** The whole list is written at once, so what is already there goes back unchanged. */
export function envWith(rows: readonly EnvRow[], change: { add?: EnvEntry; drop?: string }): EnvEntry[] {
  const kept = rows
    .filter((r) => r.name !== change.drop && r.name !== change.add?.name)
    .map((r): EnvEntry => ({ name: r.name, scope: r.scope, ...(r.kind === "plain" ? { value: r.value ?? "", confirmPlain: true } : { vaultHandle: r.vaultName }) }));
  const old = rows.find((r) => r.name === change.add?.name);
  return change.add ? [...kept, { ...(old ? { scope: old.scope } : {}), ...change.add }] : kept;
}
