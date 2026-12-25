// The servers this app talks to, and whether an update would run ahead of one of them. An app newer than its server asks for things the server does not know yet, so pages fail and nothing says why:
// the app waits until every Space the person uses in it runs the new version too, and says which one it waits for.
import { isLoopbackUrl } from "../../../../../client/src/gateway/local-key.ts";
import { spaceVersionAt } from "../../../../../client/src/gateway/space-probe.ts";
import { yourSpaces } from "../../shell/session/known-spaces.ts";
import type { SpaceRow } from "../../shell/session/known-spaces.ts";
import { deviceNow } from "../../shell/device-now.ts";
import { isNewer, isVersion, keep } from "./model.ts";
import type { Store } from "./model.ts";

/** One Space the person uses in this app and the version its server says it runs; null when it did not say. */
export interface ServerAt {
  name: string;
  address: string;
  version: string | null;
  /** Silent for so long that it no longer holds an update. */
  gone?: boolean;
}

export const DAY_MS = 24 * 60 * 60 * 1000;
/** A Space that was closed for good keeps its saved sign-in here, and must not keep this app old forever. It no longer counts after this many different days on which it was asked and never answered.
 * Days the app did not ask are not counted: a computer that was off for a week has not heard a week of silence. */
export const GONE_AFTER_DAYS = 7;
/** A Space the person is signed out of still counts this long after they last opened it: a sign-in that ended is often made again. Not forever, because a company they left may never update. */
export const SIGNED_OUT_COUNTS_MS = 30 * DAY_MS;
const SILENT = "vyre.update.silent";

/** On which days each silent server was asked for nothing, kept on this device. One answer starts it over. Without a place to keep it nobody is ever gone. */
export function markGone(servers: readonly ServerAt[], store: Store | null, now: number): ServerAt[] {
  let was: Record<string, unknown> = {};
  try {
    const v: unknown = JSON.parse(store?.getItem(SILENT) ?? "{}");
    if (v !== null && typeof v === "object") was = v as Record<string, unknown>;
  } catch {
    // unreadable: every count starts now, so an update waits longer, never shorter
    was = {};
  }
  const today = Math.floor(now / DAY_MS);
  const silent: Record<string, number[]> = {};
  const out = servers.map((s) => {
    if (s.version !== null) return s;
    const from = was[s.address];
    const before = Array.isArray(from) ? from.filter((d): d is number => typeof d === "number") : [];
    const days = [...new Set([...before, today])].slice(-GONE_AFTER_DAYS);
    silent[s.address] = days;
    return days.length >= GONE_AFTER_DAYS ? { ...s, gone: true } : s;
  });
  // a store that refuses: the silence is not counted and the update waits
  keep(store, SILENT, JSON.stringify(silent));
  return out;
}

type Row = Pick<SpaceRow, "name" | "address" | "usedAt"> & { state: string };

/** The Spaces whose version matters to this app: the ones signed in to, and the ones signed out of not long ago. One that opens in the browser brings its own pages. */
const counted = (rows: readonly Row[], now: number): Row[] =>
  rows.filter((r) => r.state === "in" || (r.state === "out" && now - r.usedAt <= SIGNED_OUT_COUNTS_MS));

/** Their addresses as one text, so a view can ask again when a Space is added and not otherwise. */
export const countedKey = (): string =>
  counted(yourSpaces(), deviceNow())
    .map((r) => r.address)
    .sort()
    .join(" ");

/** Every Space that counts, asked at the same time. The version is public, so no sign-in is needed or sent. One slow server costs one wait, not one each. */
export function askServers(
  rows: readonly Row[] = yourSpaces(),
  ask: (address: string) => Promise<string | null> = spaceVersionAt,
  now: number = deviceNow(),
): Promise<ServerAt[]> {
  return Promise.all(
    counted(rows, now).map(async ({ name, address }) => {
      const said = await ask(address).catch(() => null);
      return { name, address, version: said !== null && isVersion(said) ? said : null };
    }),
  );
}

/** The app's own server on this computer comes with the app: it is updated by this very update, so waiting for it would never end, also when it is stuck on an older version. */
const comesWithTheApp = (s: ServerAt, current: string): boolean =>
  isLoopbackUrl(s.address) && (s.version === null || !isNewer(current, s.version));

/** The Spaces this app may not run ahead of. */
const others = (servers: readonly ServerAt[], current: string): ServerAt[] =>
  servers.filter((s) => !s.gone && !comesWithTheApp(s, current));

const isBeta = (version: string): boolean => version.includes("-");

/** The version this app goes to together with its Spaces, or null when it reads its own channel as always. It is the oldest one a Space runs, so the app is never ahead of any of them.
 * An app on a release takes a beta only when every Space runs one. An app on a beta goes with its Spaces wherever they go, also back to a release. One Space that does not answer and nobody is followed. */
export function followed(current: string, servers: readonly ServerAt[]): string | null {
  const versions = others(servers, current).map((s) => s.version);
  let oldest: string | null = null;
  for (const v of versions) {
    if (v === null) return null;
    if (!isBeta(current) && !isBeta(v)) return null;
    if (oldest === null || isNewer(v, oldest)) oldest = v;
  }
  return oldest !== null && isNewer(current, oldest) ? oldest : null;
}

/** Why an update to `to` has to wait, in one sentence; null when it may go on. An older server is named before one that did not answer. */
export function holdFor(to: string, current: string, servers: readonly ServerAt[]): string | null {
  const count = others(servers, current);
  const older = count.find((s) => s.version !== null && isNewer(s.version, to));
  if (older) return `${older.name} has to update first. It still runs Vyre ${older.version}.`;
  const silent = count.find((s) => s.version === null);
  return silent ? `${silent.name} did not answer, so Vyre waits with the update.` : null;
}

/** The sentence for an app that is already ahead of one of its servers; null when it is not. */
export function aheadOf(current: string, servers: readonly ServerAt[]): string | null {
  const s = others(servers, current).find((x) => x.version !== null && isNewer(x.version, current));
  return s
    ? `${s.name} still runs Vyre ${s.version}, and this app is ${current}. Some things may not work until ${s.name} updates.`
    : null;
}
