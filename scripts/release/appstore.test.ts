import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, verify } from "node:crypto";
import { pickBuild, submit, token } from "./appstore.ts";
import type { Fetch } from "./appstore.ts";

const build = (n: number, o: Record<string, unknown> = {}) => ({
  id: `b${n}`,
  attributes: { version: String(n), processingState: "VALID", expired: false, ...o },
});

/** A stand-in for App Store Connect that records what was asked of it. */
function apple(builds: object[]) {
  const asked: string[] = [];
  const bodies: string[] = [];
  const fetch: Fetch = async (url, init) => {
    const path = url.replace("https://api.appstoreconnect.apple.com/v1", "").split("?")[0]!;
    asked.push(`${init.method} ${path}`);
    bodies.push(init.body ?? "");
    let data: unknown = [];
    if (path === "/apps") data = [{ id: "app1", attributes: {} }];
    if (path === "/builds") data = builds;
    if (init.method === "POST") data = { id: path === "/appStoreVersions" ? "v1" : "s1", attributes: {} };
    return { status: 200, text: async () => JSON.stringify({ data }) };
  };
  return { asked, bodies, fetch };
}

test("exactly the build that was named is sent to review, not a newer one", async () => {
  const a = apple([build(40), build(42), build(41)]);
  assert.deepEqual(await submit({ version: "2.0.0", build: 40, highest: 41, bearer: "t", fetch: a.fetch }), {
    build: "40",
  });
  const attach = a.asked.indexOf("PATCH /appStoreVersions/v1/relationships/build");
  assert.match(a.bodies[attach]!, /"b40"/);
  assert.equal(a.asked.at(-1), "PATCH /reviewSubmissions/s1");
  assert.match(a.bodies.at(-1)!, /"submitted":true/);
});

test("a named build that is not ready, or newer than the tag, sends nothing", async () => {
  const builds = [build(42), build(40), build(39, { expired: true }), build(38, { processingState: "PROCESSING" })];
  for (const [named, why] of [
    [41, /no ready build 41/],
    [39, /no ready build 39/],
    [38, /no ready build 38/],
    [42, /newer than the release tag/],
  ] as const) {
    const a = apple(builds);
    await assert.rejects(submit({ version: "2.0.0", build: named, highest: 41, bearer: "t", fetch: a.fetch }), why);
    assert.deepEqual(
      a.asked.filter((x) => !x.startsWith("GET")),
      [],
    );
  }
});

test("Apple saying no stops the release with what Apple said", async () => {
  const fetch: Fetch = async () => ({ status: 403, text: async () => "forbidden for this role" });
  await assert.rejects(
    submit({ version: "2.0.0", build: 1, highest: 1, bearer: "t", fetch }),
    /403.*forbidden for this role/,
  );
  assert.throws(() => pickBuild([], 5, 5), /no ready build/);
});

test("the token Apple gets is signed with the key and lasts twenty minutes", () => {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const t = token(
    { p8: privateKey.export({ type: "pkcs8", format: "pem" }).toString(), id: "KID", issuer: "ISS" },
    1000,
  );
  const [h, p, s] = t.split(".") as [string, string, string];
  const read = (v: string) => JSON.parse(Buffer.from(v, "base64url").toString());
  assert.deepEqual(read(h), { alg: "ES256", kid: "KID", typ: "JWT" });
  assert.deepEqual(read(p), { iss: "ISS", iat: 1000, exp: 2200, aud: "appstoreconnect-v1" });
  assert.ok(
    verify(
      "sha256",
      Buffer.from(`${h}.${p}`),
      { key: publicKey, dsaEncoding: "ieee-p1363" },
      Buffer.from(s, "base64url"),
    ),
  );
});
