// Who can see a page an agent is about to write: its owner when that is somebody else, everyone it or its folder is shared with, and the Space or the web by its access. What cannot be read is not "nobody".
import test from "node:test";
import assert from "node:assert/strict";
import { pageAudience } from "../lib/page-audience.ts";
import { authorityWhens } from "../host/src/daemon/authority-whens.ts";

type Page = { siteId: string; name: string; owner: string; access: string; folderId?: string };
const read = (pages: Page[], shares: Record<string, string[]> = {}) => async (cap: string, input: unknown): Promise<unknown> => {
  const i = input as { siteId?: string; resource?: { id: string } };
  if (cap === "sites.list") return { sites: pages };
  if (cap === "sites.get") return { site: pages.find((p) => p.siteId === i.siteId) };
  return { shares: (shares[i.resource!.id] ?? []).map((id) => ({ grant: { subject: { kind: id.startsWith("grp_") ? "group" : id.startsWith("agt_") ? "agent" : "person", id } } })) };
};
const page = (over: Partial<Page> = {}): Page => ({ siteId: "sit_a", name: "Trip", owner: "usr_ann", access: "private", folderId: "fld_a", ...over });
const seen = async (i: object, pages: Page[], shares?: Record<string, string[]>): Promise<string[]> =>
  (await pageAudience(read(pages, shares), i, "usr_ann", "agt_me")).seenBy.map((r) => `${r.kind}:${r.id}`).sort();

test("a new page, and one only its person and the writing agent reach, are seen by nobody else", async () => {
  assert.deepEqual(await seen({ title: "Trip" }, []), []);
  assert.deepEqual(await seen({ title: "Trip" }, [page()], { sit_a: ["usr_ann", "agt_me"] }), []);
});
test("a page is found by id or by its title, and its folder counts", async () => {
  assert.deepEqual(await seen({ title: "  Trip " }, [page()], { sit_a: ["usr_ben"] }), ["person:usr_ben"]);
  assert.deepEqual(await seen({ artifactId: "sit_a", html: "<p>2</p>" }, [page()], { fld_a: ["grp_everyone"] }), ["group:grp_everyone"]);
});
test("a folder counts only when words are written into it: pointing a page at a folder writes nothing there", async () => {
  assert.deepEqual(await seen({ title: "New", folderId: "fld_b" }, [], { fld_b: ["usr_ben"] }), []);
  assert.deepEqual(await seen({ artifactId: "sit_a", folderId: "fld_b" }, [page()], { fld_a: ["usr_ben"], fld_b: ["usr_ben"] }), []);
  assert.deepEqual(await seen({ artifactId: "sit_a", folderId: "fld_b" }, [page()], { sit_a: ["usr_ben"] }), ["person:usr_ben"]);
});
test("a colleague who owns the page is somebody else, and so is the Space or the web", async () => {
  assert.deepEqual(await seen({ artifactId: "sit_a" }, [page({ owner: "usr_ben" })], { sit_a: ["usr_ben"] }), ["person:usr_ben"]);
  assert.deepEqual(await seen({ title: "Trip" }, [page({ access: "space" })]), ["group:grp_everyone"]);
  assert.deepEqual(await seen({ title: "Trip" }, [page({ access: "public" })]), ["link:"]);
});
test("a list of readers that cannot be read is an error, never nobody", async () => {
  await assert.rejects(pageAudience(async (cap) => (cap === "sites.list" ? { sites: [page()] } : {}), { title: "Trip" }, "usr_ann"));
});
test("in a long list the page is found wherever it stands", async () => {
  const listed = async (cap: string, input: unknown): Promise<unknown> => {
    if (cap !== "sites.list") return read([page()], { sit_a: ["usr_ben"] })(cap, input);
    return (input as { cursor?: string }).cursor === "more" ? { sites: [page()] } : { sites: [page({ siteId: "sit_b", name: "Other" })], next: "more" };
  };
  assert.deepEqual((await pageAudience(listed, { title: "Trip" }, "usr_ann")).seenBy, [{ kind: "person", id: "usr_ben" }]);
});

test("whoever sees the same folder through another page, or its file, sees what is written there", async () => {
  const shares = { sit_b: ["usr_ben"], fil_a: ["usr_cleo"] };
  const also = (over: object = {}) => (folderId: string) => ({ pages: folderId === "fld_a" ? [{ id: "sit_a", owner: "usr_ann", access: "private" }, { id: "sit_b", owner: "usr_ann", access: "private", ...over }] : [], files: [] as string[] });
  const by = async (i: object, shown: ReturnType<typeof also>, from = read([page()], shares)): Promise<string[]> =>
    (await pageAudience(from, i, "usr_ann", "agt_me", shown)).seenBy.map((r) => `${r.kind}:${r.id}`).sort();
  const write = { title: "Trip", html: "<p>2</p>" };
  assert.deepEqual(await by(write, also()), ["person:usr_ben"]);
  assert.deepEqual(await by(write, also({ access: "space" })), ["group:grp_everyone", "person:usr_ben"]);
  assert.deepEqual(await by({ title: "Trip", folderId: "fld_b" }, also()), [], "nothing is written into the folder");
  assert.deepEqual(await by(write, () => ({ pages: [], files: ["fil_a"] })), ["person:usr_cleo"]);
  // a page of a colleague: its shares are not ours to read, and its owner is a reader
  const closed = async (cap: string, input: unknown): Promise<unknown> => {
    if ((input as { resource?: { id: string } }).resource?.id === "sit_b") throw new Error("not yours");
    return read([page()], {})(cap, input);
  };
  assert.deepEqual(await by(write, also({ owner: "usr_ben" }), closed), ["person:usr_ben"]);
  await assert.rejects(by(write, also(), closed), "a page of our own that cannot be read is an error");
});

const agent = { principal: { kind: "agent", id: "agt_me" }, actingFor: "usr_ann" } as never;
const person = { principal: { kind: "person", id: "usr_ann" } } as never;
const widens = (over: Partial<Page>, shares: Record<string, string[]> = {}) => {
  const from = read([page(over)], shares);
  return authorityWhens(from, () => true, undefined, from)["sites.page_widens"]!;
};
test("anything else put behind a site others see waits, whichever way it is named; a new name does not", async () => {
  const shared = widens({}, { sit_a: ["usr_ben"] });
  for (const change of [{ folderId: "fld_b" }, { fileId: "fil_b" }, { port: 4000 }, { computerId: "cmp_b" }, { source: { repo: "x" } }, { service: "a:1" }]) {
    assert.equal(await shared({ siteId: "sit_a", ...change }, agent), true, JSON.stringify(change));
    assert.equal(await widens({})({ siteId: "sit_a", ...change }, agent), false, `private: ${JSON.stringify(change)}`);
  }
  assert.equal(await shared({ siteId: "sit_a", name: "New" }, agent), false);
});
test("a person's own app that opens a page to more people waits", async () => {
  for (const access of ["space", "public", "password"]) assert.equal(await widens({})({ siteId: "sit_a", access }, person), true, access);
  assert.equal(await widens({})({ siteId: "sit_a", access: "private" }, person), false);
});
