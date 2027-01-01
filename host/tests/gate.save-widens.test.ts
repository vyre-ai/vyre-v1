// What an agent makes from one thing and saves into a folder: held when somebody who may open the folder may not open the thing. Everyday work, among people who can open both, asks nothing.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { backShows, makeWidens, pagesWiden, saveWidens } from "../src/daemon/save-widens.ts";
import type { Page, SaveReach } from "../src/daemon/save-widens.ts";

const agent = { principal: { kind: "agent", id: "agt_a" }, actingFor: "usr_anna" } as never;
const person = { principal: { kind: "person", id: "usr_anna" } } as never;
const ALL = ["usr_anna", "usr_ben", "usr_gwen"], TEAM = ["usr_anna", "usr_ben"];
const OPENS: Record<string, string[]> = {
  fld_mine: ["usr_anna"], fld_team: TEAM, fld_client: ALL,
  fil_mine: ["usr_anna"], fil_team: TEAM, fil_open: ALL,
  rcd_team: TEAM, rcd_open: ALL, rcd_secret: ALL,
  sit_own: ["usr_anna"], sit_team: TEAM, sit_client: ALL,
  mbx_anna: ["usr_anna"], mbx_team: TEAM,
};
const MAIL: Record<string, string[]> = { eml_anna: ["mbx_anna"], eml_team: ["mbx_team"], eml_both: ["mbx_anna", "mbx_team"] };
const reach: SaveReach = { everyone: () => ALL, members: () => TEAM, pagesOn: () => [], opens: (p, t) => OPENS[t.id]?.includes(p) === true, mailboxesOf: (id) => MAIL[id], printed: async (ask, people) => people.map((p) => (ask.recordId === "rcd_secret" && p === "usr_gwen" ? "less" : "all")) };
const held = (s: { principal: { kind: string } }): boolean => s.principal.kind !== "person";
const asks = (input: unknown, seed = agent, r: SaveReach | undefined = reach): boolean | Promise<boolean> => saveWidens(held, r)(input, seed);

test("the ways to save what an agent made or fetched carry the check", () => {
  const { capabilities } = JSON.parse(readFileSync(new URL("../../generated/registry.json", import.meta.url), "utf8")) as { capabilities: { name: string; gate?: { act?: string; when?: string; scope?: string } }[] };
  for (const name of ["documents.make_pdf", "documents.fill", "mail.attachment.save", "zoom.recordings.download"]) {
    const gate = capabilities.find((c) => c.name === name)?.gate;
    assert.deepEqual([gate?.act, gate?.scope, gate?.when], ["authority", "access", "files.save_widens(input)"], name);
  }
});

test("a PDF: quiet among people who can open the file, held for somebody who can not", () => {
  assert.equal(asks({ fileId: "fil_team", intoFolderId: "fld_team" }), false);
  assert.equal(asks({ fileId: "fil_open", intoFolderId: "fld_client" }), false);
  assert.equal(asks({ fileId: "fil_mine", intoFolderId: "fld_mine" }), false, "the person's own folder");
  assert.equal(asks({ fileId: "fil_team", intoFolderId: "fld_client" }), true, "a guest reads the folder");
  assert.equal(asks({ fileId: "fil_mine", intoFolderId: "fld_team" }), true, "a colleague reads the folder");
  assert.equal(asks({ fileId: "fil_team", intoFolderId: "fld_client" }, person), false, "a person's own press");
});

test("a filled document: the template and the record it is filled from both count", async () => {
  assert.equal(await asks({ templateFileId: "fil_open", intoFolderId: "fld_client", values: {} }), false);
  assert.equal(await asks({ templateFileId: "fil_open", recordId: "rcd_open", intoFolderId: "fld_client" }), false);
  assert.equal(await asks({ templateFileId: "fil_team", intoFolderId: "fld_client" }), true);
  assert.equal(await asks({ templateFileId: "fil_open", recordId: "rcd_team", intoFolderId: "fld_client" }), true, "the record is closed to the guest");
  const secret = { templateFileId: "fil_open", recordId: "rcd_secret" };
  assert.equal(await asks({ ...secret, intoFolderId: "fld_client" }), true, "the guest opens the record, and would not get all the document says");
  assert.equal(await asks({ ...secret, intoFolderId: "fld_team" }), false, "the team gets the same words");
  await assert.rejects(async () => asks({ ...secret, intoFolderId: "fld_client" }, agent, { ...reach, printed: () => Promise.reject(new Error("no")) }), "the caller turns a throw into a hold");
  assert.equal(await asks({ ...secret, intoFolderId: "fld_client" }, agent, { ...reach, printed: async (_a, people) => people.map(() => undefined) }), true, "no answer holds");
});

test("a mail attachment: one mailbox a reader can open is enough, and with no folder named it is the person's own", () => {
  assert.equal(asks({ messageId: "eml_anna", attachmentId: "a" }), false);
  assert.equal(asks({ messageId: "eml_team", attachmentId: "a", folderId: "fld_team" }), false);
  assert.equal(asks({ messageId: "eml_both", attachmentId: "a", folderId: "fld_team" }), false);
  assert.equal(asks({ messageId: "eml_anna", attachmentId: "a", folderId: "fld_team" }), true);
  assert.equal(asks({ messageId: "eml_team", attachmentId: "a", folderId: "fld_client" }), true);
});

test("a recording: the company's own, so held only for a folder a guest can open", () => {
  assert.equal(asks({ meetingId: "1", recordingFileId: "r", folderId: "fld_team" }), false);
  assert.equal(asks({ meetingId: "1", recordingFileId: "r", folderId: "fld_client" }), true);
});

test("a folder the asker can not open: nothing is asked, as for one that is not there, and the save inside is refused", () => {
  const hidden: SaveReach = { ...reach, opens: (p, t) => p !== "usr_anna" && reach.opens(p, t), pagesOn: () => [{ id: "sit_x", access: "public" }] };
  for (const input of [{ fileId: "fil_open", intoFolderId: "fld_team" }, { path: "~/a", folderId: "fld_team" }, { messageId: "eml_anna", attachmentId: "a", folderId: "fld_team" }, { meetingId: "1", recordingFileId: "r", folderId: "fld_client" }, { templateFileId: "fil_open", intoRecordId: "rcd_team" }])
    assert.equal(asks(input, agent, hidden), false, JSON.stringify(input));
});

test("what can not be looked up holds", () => {
  assert.equal(saveWidens(held, undefined)({ fileId: "fil_open", intoFolderId: "fld_client" }, agent), true);
  assert.equal(asks({ messageId: "eml_gone", attachmentId: "a", folderId: "fld_team" }), true);
  assert.equal(asks({ intoFolderId: "fld_client" }), true, "no source named");
  assert.equal(asks({ fileId: "fil_open", intoFolderId: 7 }), true);
  const stale: SaveReach = { ...reach, everyone: () => { throw new Error("access is being read again"); } };
  assert.throws(() => asks({ fileId: "fil_open", intoFolderId: "fld_client" }, agent, stale), "the caller turns a throw into a hold");
});

test("a document made for a record is asked about before it starts, with the folder and the template looked up as the person", async () => {
  const read: string[] = [];
  const make = (folderId: string | null, names: Record<string, string>) =>
    makeWidens(saveWidens(held, reach), async (cap, input, who) => {
      read.push(who);
      if (cap === "projects.files_folder") return { folderId };
      const name = (input as { name?: string }).name;
      return { templates: Object.entries(names).filter(([n]) => name === undefined || n === name).map(([n, fileId]) => ({ name: n, fileId })) };
    });
  const ask = { template: "Offer", recordId: "rcd_open" };
  assert.equal(await make("fld_client", { Offer: "fil_open" })(ask, agent), false);
  assert.equal(await make("fld_client", { Offer: "fil_team" })(ask, agent), true, "the guest can not open the template");
  assert.equal(await make("fld_client", { "Offer long": "fil_team" })(ask, agent), true, "a name in part is the same template the maker takes");
  assert.equal(await make("fld_client", { Offer: "fil_open" })({ ...ask, recordId: "rcd_team" }, agent), true, "nor the record");
  assert.equal(await make("fld_client", { Offer: "fil_open" })({ ...ask, recordId: "rcd_secret" }, agent), true, "nor a field the document prints");
  assert.equal(await make("fld_team", { Offer: "fil_team" })(ask, agent), false);
  assert.equal(await make(null, { Offer: "fil_team" })(ask, agent), true, "a new folder is open to whoever opens the record");
  assert.equal(await make("fld_client", {})(ask, agent), false, "no such template: the maker says so");
  assert.equal(await make("fld_client", { Offer: "fil_team" })(ask, person), false);
  assert.deepEqual([...new Set(read)], ["usr_anna"]);
  assert.equal(await makeWidens(saveWidens(held, reach), undefined)(ask, agent), true, "with nothing to look it up in");
});

const behind = (pages: Record<string, Page[]>): SaveReach => ({ ...reach, pagesOn: (id) => pages[id] ?? [] });
const page = (id: string, access = "private"): Page => ({ id, access });

test("a folder behind a page: who can open the page reads what is saved there", async () => {
  const pdf = { fileId: "fil_team", intoFolderId: "fld_team" };
  const at = (...pages: Page[]): SaveReach => behind({ fld_team: pages });
  assert.equal(asks(pdf, agent, at(page("sit_client"))), true, "a guest opens the page and not the folder");
  assert.equal(asks({ ...pdf, fileId: "fil_open" }, agent, at(page("sit_client"))), false, "the guest can open the file itself");
  assert.equal(asks(pdf, agent, at(page("sit_team", "space"))), false, "the page is for the same people");
  assert.equal(asks({ fileId: "fil_mine", intoFolderId: "fld_mine" }, agent, behind({ fld_mine: [page("sit_own")] })), false, "only the person opens the page");
  for (const access of ["public", "password"]) assert.equal(asks({ ...pdf, fileId: "fil_open" }, agent, at(page("sit_own", access))), true, access);
  assert.equal(await asks({ templateFileId: "fil_open", recordId: "rcd_secret", intoFolderId: "fld_team" }, agent, at(page("sit_client"))), true, "a hidden field");
  assert.equal(asks({ meetingId: "1", recordingFileId: "r", folderId: "fld_team" }, agent, at(page("sit_client"))), true);
  assert.equal(asks({ messageId: "eml_team", attachmentId: "a", folderId: "fld_team" }, agent, at(page("sit_client"))), true);
  assert.throws(() => asks(pdf, agent, { ...reach, pagesOn: () => { throw new Error("no"); } }), "the caller turns a throw into a hold");
});

test("a file moved or copied behind a page: held for somebody new, quiet when that page shows it already", () => {
  const go = (pages: Record<string, Page[]>, id = "fil_team"): boolean => pagesWiden(behind(pages), { type: "file", id }, "fld_to", "usr_anna");
  assert.equal(go({}), false);
  assert.equal(go({ fld_to: [page("sit_client")] }), true);
  assert.equal(go({ fld_to: [page("sit_client")] }, "fil_open"), false);
  assert.equal(go({ fld_to: [page("sit_team", "space")] }), false);
  assert.equal(go({ fld_to: [page("sit_own", "public")] }, "fil_open"), true);
  assert.equal(go({ fld_to: [page("sit_client")], fil_team: [page("sit_client")] }), false, "the same page");
  assert.equal(go({ fld_to: [page("sit_client")], fil_team: [page("sit_own")] }), true, "it was behind another page");
});

test("brought back from the Trash: held for a page open to the internet, a page a colleague opens, and a guest", () => {
  const go = (pages: Page[], folder = "fld_team", things = [{ type: "file", id: "fil_team" }]): boolean => backShows(behind({ [folder]: pages }), things, folder, "usr_anna");
  assert.equal(go([]), false, "the team had it before");
  for (const access of ["public", "password"]) assert.equal(go([page("sit_own", access)]), true, access);
  assert.equal(go([page("sit_team", "space")]), true, "a colleague reads it through the page");
  assert.equal(go([page("sit_own")]), false, "only the asker opens the page");
  assert.equal(go([page("sit_client")]), true, "a guest reads it through the page");
  assert.equal(go([], "fld_client"), true, "a guest opens the folder");
  assert.equal(go([], "fld_team", [{ type: "file", id: "fil_open" }]), true, "a guest opens the file itself");
  assert.throws(() => backShows({ ...reach, pagesOn: () => { throw new Error("no"); } }, [], "fld_team", "usr_anna"), "the caller turns a throw into a hold");
});
