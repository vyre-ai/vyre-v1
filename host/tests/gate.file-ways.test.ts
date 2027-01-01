// Every way that makes a file, or puts one somewhere, is on one of these lists with what keeps it from people who could not read what it came from. A new way turns this red until somebody has thought about it.
// The ways are read from the product: what the registry says an action does or takes, and every place in the code that has a file made, copied or moved.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";

const ROOT = new URL("../../", import.meta.url).pathname;
interface Cap { name: string; effects: string; emits?: string[]; input?: { properties?: Record<string, { pattern?: string }> }; gate?: { when?: string } }
const caps = (JSON.parse(readFileSync(path.join(ROOT, "generated/registry.json"), "utf8")) as { capabilities: Cap[] }).capabilities;

/** Asked by the Gate itself: the condition looks at who can open the place and who can open what goes there. */
const ASKS: Record<string, string> = {
  "documents.fill": "files.save_widens(input)",
  "documents.make": "documents.make_widens(input)",
  "documents.make_pdf": "files.save_widens(input)",
  "mail.attachment.save": "files.save_widens(input)",
  "terminal.file.get": "terminal.file_in_asks(input)",
  "zoom.recordings.download": "files.save_widens(input)",
  "files.copy": "files.restore_asks(input)",
  "files.restore": "files.restore_asks(input)",
  "files.folder.restore": "files.folder_back_asks(input)",
  "files.move": "files.move_widens(input)",
  "files.folder.move": "files.move_widens(input)",
  "folders.move": "files.move_widens(input)",
  "folders.place": "folders.place_widens(input)",
  "templates.install": "kits.brings_code(input)",
  "memory.graph_export": "gate.by_actor(input)",
  "mounts.add": "gate.by_actor(input)",
  "mounts.database_add": "gate.by_actor(input)",
};

const TYPED = "holds what the caller typed; typed words are judged by what the agent has read (seams/answer-reads.ts)";
const SAME = "a new version of a file where it already is, from what the caller typed; judged like any typed words";
const NAMES = "names a folder; no file is made or moved";
const MOUNT = "brings in what is in the folder's own source outside; no other file of the company goes in";
const GIT = "works on the files of that same folder and its own repository";
/** Not asked about for this, each with the reason. */
const REASON: Record<string, string> = {
  "files.create": TYPED,
  "files.create_many": TYPED,
  "sheets.create": TYPED,
  "files.folder.create": "makes an empty folder with a name the caller typed",
  "folders.create": "makes an empty folder with a name the caller typed",
  "email_builder.create": "makes an empty design with a name the caller typed",
  "files.write": SAME,
  "files.save": SAME,
  "files.restore_version": "an older version of the same file, for the same readers",
  "sheets.add_sheet": SAME,
  "sheets.append_rows": SAME,
  "sheets.delete_row": SAME,
  "sheets.update_row": SAME,
  "sheets.upsert_row": SAME,
  "changesets.approve": "puts a version waiting for review on the same file",
  "files.folder.delete": "takes away",
  "files.folder.purge": "takes away",
  "folders.delete": "takes away",
  "files.folder.settings": "always waits for a person when an agent asks",
  "access.folder_narrow": "only takes readers away",
  "automations.create": NAMES,
  "automations.templates.use": NAMES,
  "channels.create": NAMES,
  "chat.start": NAMES,
  "chat.folder.trust": "puts a card with the caller's own list in their chat, a person only; it opens no file and reads nothing from the folder",
  "threads.start": NAMES,
  "git.branch": GIT,
  "git.commit": GIT,
  "git.init": GIT,
  "git.pull": GIT,
  "git.push": GIT,
  "git.remote_add": GIT,
  "git.sync": GIT,
  "mounts.local_report": MOUNT,
  "mounts.open": MOUNT,
  "mounts.resolve": MOUNT,
  "mounts.restore": MOUNT,
  "mounts.sync_now": MOUNT,
};

/** Every place in the code that has a file made, copied or moved, with how many. */
const PLACES: Record<string, [count: number, why: string]> = {
  "host/src/daemon/daemon.ts": [2, "a published artifact in the server's own Artifacts folder, and what a visitor sends with a form into the folder the form names"],
  "modules/agents/handlers/crud.ts": [2, "an agent's own two settings files, back into that agent's folder"],
  "modules/agents/projections.ts": [1, "an agent's own settings files, in that agent's folder"],
  "modules/computers/handlers/home.ts": [2, "what an agent saved on its computer, as that agent, through the Gate; judged like typed words"],
  "modules/computers/handlers/record.ts": [1, "a picture of the agent's screen, in that agent's folder"],
  "modules/computers/handlers/tools/common.ts": [2, "a picture of the agent's screen, in that agent's folder or the asker's own"],
  "modules/computers/sbrowser/downloads.ts": [1, "what the agent's browser downloaded, in that agent's folder or the asker's own"],
  "modules/connectors/handlers/files.ts": [2, "a connector's own code, in its folder or the caller's own"],
  "modules/documents/handlers/fill.ts": [2, "documents.fill, asked"],
  "modules/documents/handlers/native.ts": [3, "documents.fill, make and make_pdf, asked"],
  "modules/engine/goal-folder.ts": [2, "what an agent wrote in the goal's folder, as that agent, through the Gate; judged like typed words"],
  "modules/engine/handlers/extra/config.ts": [1, "the company's AI use policy, made of its settings"],
  "modules/esign/handlers/send.ts": [2, "the signed file and its certificate, with the document that a person sent out"],
  "modules/esign/handlers/vyre.ts": [1, "the signed file, with the document that a person sent out"],
  "modules/files/handlers/agent-stage.ts": [1, "files.move itself, where changes wait for review; asked"],
  "modules/files/handlers/tree.ts": [1, "the list of what this module answers to"],
  "modules/git/handlers/files-bridge.ts": [1, "the files of a folder's own repository, in that folder"],
  "modules/goals/handlers/caps.ts": [1, "what a goal says about itself, in that goal's folder"],
  "modules/goals/handlers/drop.ts": [1, "a file a person put in the goal's chat, copied as that person"],
  "modules/goals/handlers/events.ts": [1, "a file on a finished task of the goal, copied by the goals service with its own access: a closed file is not copied (test/agent-save-asks.live.test.ts)"],
  "modules/inbox/handlers/match.ts": [2, "files.copy and mail.attachment.save as the caller; one that would ask is left out"],
  "modules/kits/handlers/steps.ts": [1, "what a template brings with it; no file of the company"],
  "modules/mail/handlers/extra/messages.ts": [1, "mail.attachment.save, asked"],
  "modules/meetings/handlers/attach.ts": [1, "zoom.recordings.download as the caller; one that would ask is refused"],
  "modules/memory/handlers/graph.ts": [1, "memory.graph_export, asked"],
  "modules/mounts/handlers/engine.ts": [3, "what is in the folder's own source outside, in that folder"],
  "modules/projects/handlers/folders.ts": [1, "files.move as the caller; one that would ask is refused"],
  "modules/projects/handlers/second-folders.ts": [1, "from a project's second folder into its own, by the server at the start; not when that one is shared with somebody who can not open the project, or a web page or a connected cloud folder uses either"],
  "modules/records/handlers/merge.ts": [1, "an export of records, in the caller's own Exports folder"],
  "modules/telephony/handlers/ingest.ts": [1, "a call recording the server brings in, in the Calls folder"],
  "modules/zoom/handlers/api.ts": [1, "zoom.recordings.download, asked"],
};

const FILES_FOLDER = "^fld_[a-z0-9]+$";
const makes = (c: Cap): boolean =>
  c.effects !== "read" && ((c.emits ?? []).some((e) => ["file.created", "file.version_added", "file.moved"].includes(e)) || Object.values(c.input?.properties ?? {}).some((p) => p.pattern === FILES_FOLDER));

test("every action that makes a file or names a folder of Files is asked about, or says why not", () => {
  const ways = caps.filter(makes).map((c) => c.name);
  assert.ok(ways.length > 30, "the registry was read");
  assert.deepEqual(ways.filter((n) => !(n in ASKS) && !(n in REASON)), [], "new here: can it put something before people who can not open what it came from? Give it a condition (daemon/save-widens.ts), or a reason");
  assert.deepEqual(Object.keys({ ...ASKS, ...REASON }).filter((n) => !caps.some((c) => c.name === n)), [], "no longer in the product");
  for (const [name, when] of Object.entries(ASKS)) assert.equal(caps.find((c) => c.name === name)?.gate?.when, when, name);
});

test("every place in the code that has a file made, copied or moved is known", () => {
  const CALL = /\w(?:<[^()]*>)?\(\s*(?:[\w.]+,\s*)?"(?:files\.(?:create|create_many|copy|move|restore)|documents\.(?:fill|make|make_pdf)|mail\.attachment\.save|zoom\.recordings\.download)"/g;
  const found: Record<string, number> = {};
  for (const top of ["modules", "host/src"])
    for (const f of readdirSync(path.join(ROOT, top), { recursive: true }) as string[]) {
      if (!f.endsWith(".ts") || /(^|\/)(tests?|fixtures|node_modules)\/|\.test\.ts$/.test(f)) continue;
      const n = [...readFileSync(path.join(ROOT, top, f), "utf8").matchAll(CALL)].length;
      if (n > 0) found[`${top}/${f}`] = n;
    }
  const known = Object.fromEntries(Object.entries(PLACES).map(([f, [n]]) => [f, n]));
  assert.deepEqual(found, known, "a new place that makes a file: who can open where it goes, and could they open what it came from?");
});
