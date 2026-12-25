// The full release of the iPhone app: the build the team already has from TestFlight is sent to Apple's review for the App Store. Nothing is built again.
//   APPLE_API_KEY=<p8 text> APPLE_API_KEY_ID=.. APPLE_API_ISSUER=.. node scripts/release/appstore.ts <version> <build number> <the tag's build number> ["what is new"]
import { sign } from "node:crypto";
import { pathToFileURL } from "node:url";
import { realClock } from "../../kernel/src/clock/index.ts";

const API = "https://api.appstoreconnect.apple.com/v1";
export const BUNDLE_ID = "ai.vyre.app";

export interface Key {
  p8: string;
  id: string;
  issuer: string;
}
type Item = { id: string; attributes: Record<string, unknown> };
/** A list from Apple, or one thing from it. */
type Answer = { data: Item[] & Item };
export type Fetch = (
  url: string,
  init: { method: string; headers: Record<string, string>; body?: string },
) => Promise<{ status: number; text(): Promise<string> }>;

export function token(key: Key, nowSeconds: number): string {
  const part = (v: object) => Buffer.from(JSON.stringify(v)).toString("base64url");
  const body = `${part({ alg: "ES256", kid: key.id, typ: "JWT" })}.${part({ iss: key.issuer, iat: nowSeconds, exp: nowSeconds + 1200, aud: "appstoreconnect-v1" })}`;
  return `${body}.${sign("sha256", Buffer.from(body), { key: key.p8, dsaEncoding: "ieee-p1363" }).toString("base64url")}`;
}

/** Exactly the build the owner named, or nothing. `highest` is the tag's own build number: a newer build is not this release. */
export function pickBuild(builds: readonly Item[], named: number, highest: number): Item {
  if (named > highest)
    throw new Error(`build ${named} is newer than the release tag (build ${highest}): nothing was sent to review`);
  const found = builds.find(
    (b) =>
      b.attributes["version"] === String(named) &&
      b.attributes["expired"] !== true &&
      b.attributes["processingState"] === "VALID",
  );
  if (!found) throw new Error(`TestFlight has no ready build ${named} of this version: nothing was sent to review`);
  return found;
}

export async function submit(o: {
  version: string;
  build: number;
  highest: number;
  whatsNew?: string;
  bearer: string;
  fetch: Fetch;
}): Promise<{ build: string }> {
  async function call(method: string, path: string, data?: object): Promise<Answer> {
    const res = await o.fetch(API + path, {
      method,
      headers: { authorization: `Bearer ${o.bearer}`, "content-type": "application/json" },
      ...(data ? { body: JSON.stringify({ data }) } : {}),
    });
    const text = await res.text();
    if (res.status >= 300)
      throw new Error(`Apple refused ${method} ${path.split("?")[0]} (${res.status}): ${text.slice(0, 500)}`);
    return (text ? JSON.parse(text) : {}) as Answer;
  }
  const rel = (type: string, id: string) => ({ data: { type, id } });

  const app: Item | undefined = (await call("GET", `/apps?filter[bundleId]=${BUNDLE_ID}`)).data[0];
  if (!app) throw new Error(`App Store Connect has no app ${BUNDLE_ID}`);
  const builds = await call(
    "GET",
    `/builds?filter[app]=${app.id}&filter[preReleaseVersion.version]=${o.version}&sort=-uploadedDate&limit=200`,
  );
  const build = pickBuild(builds.data, o.build, o.highest);

  const found = await call(
    "GET",
    `/apps/${app.id}/appStoreVersions?filter[versionString]=${o.version}&filter[platform]=IOS`,
  );
  const version: Item =
    found.data[0] ??
    (
      await call("POST", "/appStoreVersions", {
        type: "appStoreVersions",
        attributes: { platform: "IOS", versionString: o.version },
        relationships: { app: rel("apps", app.id) },
      })
    ).data;
  await call("PATCH", `/appStoreVersions/${version.id}/relationships/build`, { type: "builds", id: build.id });

  if (o.whatsNew) {
    const langs = await call("GET", `/appStoreVersions/${version.id}/appStoreVersionLocalizations`);
    for (const l of langs.data as Item[])
      await call("PATCH", `/appStoreVersionLocalizations/${l.id}`, {
        type: "appStoreVersionLocalizations",
        id: l.id,
        attributes: { whatsNew: o.whatsNew },
      });
  }

  const open = await call(
    "GET",
    `/reviewSubmissions?filter[app]=${app.id}&filter[platform]=IOS&filter[state]=READY_FOR_REVIEW`,
  );
  const submission: Item =
    open.data[0] ??
    (
      await call("POST", "/reviewSubmissions", {
        type: "reviewSubmissions",
        attributes: { platform: "IOS" },
        relationships: { app: rel("apps", app.id) },
      })
    ).data;
  await call("POST", "/reviewSubmissionItems", {
    type: "reviewSubmissionItems",
    relationships: {
      reviewSubmission: rel("reviewSubmissions", submission.id),
      appStoreVersion: rel("appStoreVersions", version.id),
    },
  });
  await call("PATCH", `/reviewSubmissions/${submission.id}`, {
    type: "reviewSubmissions",
    id: submission.id,
    attributes: { submitted: true },
  });
  return { build: String(build.attributes["version"]) };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const [version, build, highest, whatsNew] = process.argv.slice(2);
  const { APPLE_API_KEY: p8, APPLE_API_KEY_ID: id, APPLE_API_ISSUER: issuer } = process.env;
  if (!version || !/^\d+$/.test(build ?? "") || !/^\d+$/.test(highest ?? "") || !p8 || !id || !issuer)
    throw new Error(
      "usage: appstore.ts <version> <build number> <the tag's build number> [what is new], with APPLE_API_KEY, APPLE_API_KEY_ID and APPLE_API_ISSUER set",
    );
  const done = await submit({
    version,
    build: Number(build),
    highest: Number(highest),
    ...(whatsNew ? { whatsNew } : {}),
    bearer: token({ p8, id, issuer }, Math.floor(realClock.now() / 1000)),
    fetch,
  });
  console.log(`build ${done.build} of ${version} is with Apple for review`);
}
