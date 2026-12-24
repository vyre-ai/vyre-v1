import test from "node:test";
import assert from "node:assert/strict";
import { nextOf, openService, serviceSlugOfPath } from "./logic.ts";

const CODE = "a".repeat(48);
const row = { siteId: "sit_0a1b", name: "Document Studio", serviceSlug: "docs" };
const refusal = Object.assign(new Error("You cannot open that."), { code: "permission.no_grant" });

test("only a short name is a service address: a site's id keeps the plain open link", () => {
  assert.equal(serviceSlugOfPath("/open/site/docs"), "docs");
  assert.equal(serviceSlugOfPath("/open/site/doc-studio/"), "doc-studio");
  for (const bad of [
    "/open/site/sit_0a1b",
    "/open/site/D",
    "/open/site/Docs",
    "/open/site/a--b",
    "/open/site/x/y",
    "/open/file/docs",
    "/open/site/%E0%A4%A",
    "/",
  ])
    assert.equal(serviceSlugOfPath(bad), null, bad);
});

test("where the person was going is a path on the service, never another address", () => {
  assert.equal(nextOf("?next=%2Fcases%3Fx%3D1"), "/cases?x=1");
  for (const bad of [
    "",
    "?next=",
    "?next=https%3A%2F%2Fevil.example",
    "?next=%2F%2Fevil.example",
    "?next=cases",
    "?next=%2Fa%5Cb",
  ])
    assert.equal(nextOf(bad), "", bad);
});

test("a member's visit goes round: the site is found by its short name, the code is asked for, and the address comes back with where they were going", async () => {
  const asked: Array<[string, Record<string, unknown>]> = [];
  const call = async (cap: string, input: Record<string, unknown>): Promise<unknown> => {
    asked.push([cap, input]);
    if (cap === "sites.list") return { sites: [{ siteId: "sit_other", serviceSlug: "other" }, row] };
    return { path: `/x/${CODE}`, url: `https://larkin-docs.vyre.run/x/${CODE}` };
  };
  const r = await openService(call, "docs", "/cases?x=1", "k1");
  assert.deepEqual(r, {
    kind: "go",
    url: `https://larkin-docs.vyre.run/x/${CODE}?next=%2Fcases%3Fx%3D1`,
    name: "Document Studio",
  });
  assert.deepEqual(
    asked.map((a) => a[0]),
    ["sites.list", "sites.artifact_open"],
  );
  assert.equal(asked[1]![1]["artifactId"], "sit_0a1b");
  assert.equal(
    (await openService(call, "docs", "", "k2")).kind === "go" &&
      ((await openService(call, "docs", "", "k3")) as { url: string }).url,
    `https://larkin-docs.vyre.run/x/${CODE}`,
  );
});

test("a site that is not there, a person who may not open it, and a server that fails each say so, and nothing is opened", async () => {
  assert.deepEqual(await openService(async () => ({ sites: [] }), "docs", "", "k"), { kind: "missing" });
  let opened = 0;
  const refused = await openService(
    async (cap) => {
      if (cap === "sites.list") return { sites: [row] };
      opened++;
      throw refusal;
    },
    "docs",
    "",
    "k",
  );
  assert.deepEqual(refused, { kind: "refused", message: "You cannot open that." });
  assert.equal(opened, 1);
  const down = await openService(
    async () => {
      throw new Error("offline");
    },
    "docs",
    "",
    "k",
  );
  assert.deepEqual(down, { kind: "failed", message: "offline" });
  // the list is read page after page until the site is found
  const pages = [{ sites: [], next: "p2" }, { sites: [row] }];
  const paged = await openService(
    async (cap) => (cap === "sites.list" ? pages.shift() : { url: `https://x.vyre.run/x/${CODE}` }),
    "docs",
    "",
    "k",
  );
  assert.equal(paged.kind, "go");
});
