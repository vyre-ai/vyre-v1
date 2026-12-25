// The servers this app talks to, and whether an update would run ahead of one of them. An app newer than its server asks for things the server does not know yet, so pages fail and nothing says why:
// the app waits until every Space the person uses in it runs the new version too, and says which one it waits for.
import { isLoopbackUrl } from "../../../../../client/src/gateway/local-key.ts";
import { spaceVersionAt } from "../../../../../client/src/gateway/space-probe.ts";
import { yourSpaces } from "../../shell/session/known-spaces.ts";
import type { SpaceRow } from "../../shell/session/known-spaces.ts";
import { deviceNow } from "../../shell/device-now.ts";
import { isNewer, isVersion } from "./model.ts";

/** One Space the person uses in this app and the version its server says it runs; null when it did not say. */
export interface ServerAt {
  name: string;
  address: string;
  version: string | null;
}

export const DAY_MS = 24 * 60 * 60 * 1000;
/** A Space the person is signed out of still counts this long after they last opened it: a sign-in that ended is often made again. Not forever, because a company they left may never update. */
export const SIGNED_OUT_COUNTS_MS = 30 * DAY_MS;
const SILENT = "vyre.update.silent";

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

/** The Spaces an update could newly break: the app can talk to them today, so they answer and are not behind it. One that does not answer, or that the app is already ahead of, has nothing to lose by waiting
 * (owner, 25 Dec: one old Space must not keep the app old). */
const inStep = (servers: readonly ServerAt[], current: string): (ServerAt & { version: string })[] =>
  servers.filter(
    (s): s is ServerAt & { version: string } =>
      s.version !== null && !comesWithTheApp(s, current) && !isNewer(s.version, current),
  );

const isBeta = (version: string): boolean => version.includes("-");

/** The version this app goes to together with its Spaces, or null when it reads its own channel as always. It is the oldest one among the Spaces in step with the app, so it never runs past one of them.
 * An app on a release takes a beta only when every such Space runs one. An app on a beta goes with them wherever they go, also back to a release. */
export function followed(current: string, servers: readonly ServerAt[]): string | null {
  let oldest: string | null = null;
  for (const { version } of inStep(servers, current)) {
    if (!isBeta(current) && !isBeta(version)) return null;
    if (oldest === null || isNewer(version, oldest)) oldest = version;
  }
  return oldest !== null && isNewer(current, oldest) ? oldest : null;
}

/** Why an update to `to` has to wait, in one sentence; null when it may go on: a Space in step with the app today would be behind it after. */
export function holdFor(to: string, current: string, servers: readonly ServerAt[]): string | null {
  const s = inStep(servers, current).find((x) => isNewer(x.version, to));
  return s ? `${s.name} has to update first. It still runs Vyre ${s.version}.` : null;
}

/** The sentence for a Space the app is already ahead of; null when there is none. It does not name the app version, so it is said once for that Space and not again after every app update. */
export function aheadOf(current: string, servers: readonly ServerAt[]): string | null {
  const s = servers.find((x) => x.version !== null && !comesWithTheApp(x, current) && isNewer(x.version, current));
  return s
    ? `${s.name} still runs Vyre ${s.version}, so some things here may not work. The owner of ${s.name} can update it.`
    : null;
}
