// Every action that takes a file, against three files an agent may not read as they are: hidden words, not reviewed yet, not available (Redaction for AI).
// An action the read gate knows is run through it here. Any other needs a line in ANSWERS that says why nothing hidden can come out of it. A new action that takes a file and has neither is red:
// find out what it does with the file, then write the line or add the action to the gate (host/src/seams/agent-read.ts).
// @reads /host/src/seams/agent-read.ts
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { CARRY_CAPS, createAgentGate, gated } from "../host/src/seams/agent-read.ts";
import { FILE_CONTENT } from "../lib/redact.ts";
import { agentGate } from "../modules/files/handlers/redact.ts";
import { redactWorld, INTAKE, SECRETS } from "../modules/files/fixtures/redact-world.ts";

/** It opens the file with files.read or files.get through the door, and that opening is checked (agent-read.nested.test.ts). */
const OPENS = "opens the file through the door, which checks that opening";
/** It keeps or changes the id, a setting or a note about the file and hands back none of its words. */
const NOT_READ = "keeps the id or changes something about the file, and never opens it";
/** It hands back names or states, which the gate blacks out on the way to the agent. */
const NAMES = "hands back names and states, blacked out as in every list";
const WRITES = "puts the caller's own words into the file and hands back none of what was there";
const ANSWERS: Record<string, string> = {
  "agents.config.may_save": NOT_READ,
  "documents.fields": OPENS,
  "documents.preview_fill": OPENS,
  "documents.signing": OPENS,
  "documents.fill": OPENS,
  "documents.make_pdf": OPENS,
  "documents.mark_template": OPENS,
  "esign.list": NOT_READ,
  "esign.verify": OPENS,
  "files.agent_access.get": NAMES,
  "files.agent_view": "hands back the blacked-out text, for everyone",
  "files.comments.list": "the gate hands an agent no comments of a file with hidden parts",
  "files.external_links": NAMES,
  "files.get": NAMES,
  "files.versions": NAMES,
  "import.parse_csv": OPENS,
  "import.parse_excel": OPENS,
  "import.parse_notion": OPENS,
  "mail.template.for_document.get": NOT_READ,
  "mail.template.get": NOT_READ,
  "mail.template.preview": NOT_READ,
  "mounts.editors": NAMES,
  "mounts.file_link": NAMES,
  "mounts.sheet_tabs": NAMES,
  "runbooks.parse": OPENS,
  "runbooks.runs.list": NOT_READ,
  "schema.infer": "no file reader is connected to it: it asks for the text instead",
  "sites.plan": OPENS,
  "spaces.image": OPENS,
  "vault.import_parse": "not switched on",
  "chat.plan.propose": NOT_READ,
  "chat.post": NOT_READ,
  "chat.to_assistant": "only a person may call it, and it hands the id on to chat.post without opening the file",
  "conflicts.log_binary": NOT_READ,
  "contacts.suppression.import": OPENS,
  "documenso.create": OPENS,
  "docusign.create": OPENS,
  "dropbox_sign.create": OPENS,
  "files.agent_access.set": NOT_READ,
  "terminal.file.allow": NOT_READ,
  "terminal.file.put": OPENS,
  "files.comments.add": NOT_READ,
  "files.delete": NOT_READ,
  "files.marks.add": NOT_READ,
  "files.markup.save": WRITES,
  "files.name_version": NOT_READ,
  "files.purge": NOT_READ,
  "files.redact.request": NOT_READ,
  "files.rename": NOT_READ,
  "files.restore": NOT_READ,
  "files.review": NOT_READ,
  "files.revoke_external": NOT_READ,
  "files.save": WRITES,
  "files.star": NOT_READ,
  "files.versions_purge": NOT_READ,
  "files.write": WRITES,
  "governance.holds.place": NOT_READ,
  "governance.holds.release": NOT_READ,
  "mail.draft": "looks the file up by name; the sending itself is checked",
  "mail.template.for_document.clear": NOT_READ,
  "mail.template.for_document.set": NOT_READ,
  "meetings.attach_recording": NOT_READ,
  "mounts.open": "brings the file in from the other service and hands back none of its words",
  "mounts.resolve": NOT_READ,
  "previews.render": "answers only that the picture is queued; the picture is refused to an agent",
  "projects.pin_file": NOT_READ,
  "projects.unpin_file": NOT_READ,
  "reports.submit": NOT_READ,
  "runbooks.run": OPENS,
  "runbooks.set_target": NOT_READ,
  "sheets.add_sheet": WRITES,
  "sheets.append_rows": WRITES,
  "sheets.delete_row": WRITES,
  "sheets.update_row": WRITES,
  "sheets.upsert_row": WRITES,
  "sites.artifact_publish": OPENS,
  "sites.create": OPENS,
  "sites.db_import": OPENS,
  "sites.deploy": OPENS,
  "sites.ship": OPENS,
  "sites.update": OPENS,
  "spaces.update": OPENS,
  "tasks.create": NOT_READ,
  "tasks.links.add": NOT_READ,
  "tasks.links.remove": NOT_READ,
  "vault.import": "not switched on",
  "mounts.doc_insert_text": WRITES,
  "mounts.doc_replace_text": WRITES,
  "mounts.sheet_append": WRITES,
  "mounts.sheet_write": WRITES,
};

interface Cap {
  name: string;
  effects: string;
  input: unknown;
}
const registry = JSON.parse(readFileSync(new URL("../generated/registry.json", import.meta.url), "utf8")) as { capabilities: Cap[]; $defs: Record<string, unknown> };
function takesFile(s: unknown, seen: Set<string>): boolean {
  if (Array.isArray(s)) return s.some((x) => takesFile(x, seen));
  if (typeof s !== "object" || s === null) return false;
  const o = s as Record<string, unknown>;
  if (typeof o["$ref"] === "string") {
    if (seen.has(o["$ref"])) return false;
    seen.add(o["$ref"]);
    return takesFile(registry.$defs[o["$ref"].replace("#/$defs/", "")], seen);
  }
  if (typeof o["pattern"] === "string" && o["pattern"].startsWith("^fil_")) return true;
  if (Array.isArray(o["examples"]) && o["examples"].some((e) => typeof e === "string" && e.startsWith("fil_"))) return true;
  return Object.values(o).some((x) => takesFile(x, seen));
}
const taking = registry.capabilities.filter((c) => takesFile(c.input, new Set()));
const content = (c: Cap): boolean => gated(c.name, c.effects) && FILE_CONTENT.has(c.name);
const leaves = (c: Cap): boolean =>
  CARRY_CAPS.has(c.name) || c.name === "files.share" || c.name === "portal.file_link" || (c.effects === "outward" && !c.name.startsWith("mounts."));

test("every action that takes a file keeps what is hidden from AI away from an agent, or says why it cannot come out", async (t) => {
  assert.ok(taking.length > 100, `only ${taking.length} actions that take a file were found`);
  const w = redactWorld(new DatabaseSync(":memory:"));
  const root = (await w.roots())["projects"]!;
  const files: Record<string, string> = {};
  for (const [name, access] of [["hidden", "on"], ["unreviewed", "redact"], ["closed", "off"]] as const) {
    const folder = await w.folder(root, name);
    files[name] = await w.file(folder, `${name}.txt`, INTAKE);
    if (access !== "on") await w.call(w.ilian, "files.agent_access.set", { target: { type: "folder", id: folder }, value: access });
  }
  for (const s of SECRETS)
    await w.call(w.ilian, "files.marks.add", { target: { type: "file", id: files["hidden"]! }, kind: "redact", shape: "span", text: s });
  await w.call(w.ilian, "files.review", { fileId: files["hidden"]! });
  const host = w.ctxFor({ kind: "service", id: "svc_host" });
  const gate = createAgentGate({ call: async (_n, i) => agentGate(host, i) });
  const agent = { principal: { kind: "agent", id: "agt_intake" }, actingFor: "usr_ilian", origin: "agent" };
  let ran = 0;
  for (const c of taking) {
    if (!leaves(c) && !content(c)) {
      await t.test(c.name, () => assert.ok(ANSWERS[c.name], `${c.name} takes a file and nobody said what happens to the parts hidden from AI`));
      continue;
    }
    await t.test(c.name, async () => {
      for (const [name, fileId] of Object.entries(files)) {
        const input = { fileId, attachments: [fileId], subject: { kind: "link", id: "lnk_1" } };
        if (leaves(c)) {
          assert.ok(await gate.before(c.name, c.effects, input, agent), `an agent may ${c.name} the ${name} file`);
          assert.ok(await gate.before(c.name, c.effects, input, agent, { module: "steps", effects: "write" }), `another action may ${c.name} the ${name} file for an agent`);
        }
        if (content(c))
          for (const by of [undefined, { module: "import", effects: "read" }, { module: "mail", effects: "write" }]) {
            const r = await gate.after(c.name, c.effects, input, c.name === "files.read" ? { text: INTAKE } : { text: INTAKE, rows: [{ values: { a: INTAKE } }] }, agent, by);
            const s = JSON.stringify(r);
            assert.ok(!SECRETS.some((x) => s.includes(x)), `${c.name} hands out the ${name} file${by ? ` to ${by.module}` : ""}`);
          }
      }
      ran++;
    });
  }
  assert.ok(ran > 20, `only ${ran} actions ran through the gate`);
  w.done();
});

test("what the files actions really reply holds nothing hidden once the gate has seen it", async () => {
  const w = redactWorld(new DatabaseSync(":memory:"));
  const root = (await w.roots())["projects"]!;
  const files: Record<string, string> = {};
  for (const [name, access] of [["hidden", "on"], ["unreviewed", "redact"], ["closed", "off"]] as const) {
    const folder = await w.folder(root, name);
    files[name] = await w.file(folder, `${name}.txt`, INTAKE);
    if (access !== "on") await w.call(w.ilian, "files.agent_access.set", { target: { type: "folder", id: folder }, value: access });
    for (const s of SECRETS)
      await w.call(w.ilian, "files.marks.add", { target: { type: "file", id: files[name]! }, kind: "redact", shape: "span", text: s });
  }
  await w.call(w.ilian, "files.review", { fileId: files["hidden"]! });
  const host = w.ctxFor({ kind: "service", id: "svc_host" });
  const gate = createAgentGate({ call: async (_n, i) => agentGate(host, i) });
  const who = { principal: { kind: "agent", id: "agt_intake" }, actingFor: "usr_ilian", origin: "agent" };
  // nobody marked this address: an agent may read it in the reviewed file, and nowhere else
  const wordsOf = (name: string): string[] => (name === "hidden" ? SECRETS : [...SECRETS, "elena.rivera@"]);
  const replied = new Set<string>();
  const leaks: string[] = [];
  for (const c of taking.filter((x) => x.name.startsWith("files.") && x.effects === "read"))
    for (const [name, fileId] of Object.entries(files)) {
      const input = { fileId, target: { type: "file", id: fileId } };
      let out: unknown;
      try {
        out = await w.call(w.ctxFor(who.principal), c.name, input);
      } catch {
        continue; // refused by the action itself, or it needs more than a file: it is not counted as replied
      }
      replied.add(c.name);
      for (const by of [undefined, { module: "import", effects: "read" }]) {
        const s = JSON.stringify(await gate.after(c.name, c.effects, input, out, who, by));
        const seen = wordsOf(name).filter((x) => s.includes(x));
        if (seen.length) leaks.push(`${c.name}, ${name} file${by ? `, for ${by.module}` : ""}: ${seen.join(", ")}`);
      }
    }
  w.done();
  assert.deepEqual(leaks, []);
  for (const n of ["files.read", "files.marks.list", "files.redact.detect", "files.agent_view", "files.versions"])
    assert.ok(replied.has(n), `${n} gave no reply here, so nothing was checked`);
});

test("an answer goes when its action goes, or when the gate takes it over", () => {
  const open = new Set(taking.filter((c) => !leaves(c) && !content(c)).map((c) => c.name));
  assert.deepEqual(Object.keys(ANSWERS).filter((n) => !open.has(n)), []);
});
