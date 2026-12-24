// Redaction for AI, the files half of the read gate (host/src/seams/agent-read.ts asks it for every call an agent is behind): Agent access inherited down the tree, the layer, review, requests,
// re-anchoring, and every content and name path refusing or redacting. Each test shows the original text never reaches an agent in a Redacted or Not available folder.
// @reads /modules/files/handlers/redact.ts
// @reads /modules/files/migrations/0006_redaction.sql
// @reads /modules/files/migrations/0007_review_kept.sql
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { agentGate } from "../handlers/redact.ts";
import { redactWorld, INTAKE, SECRETS } from "../fixtures/redact-world.ts";

type Obj = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const AGENT = { principal: { kind: "agent", id: "agt_intake" }, actingFor: "usr_ilian", thread: "thr_1" };

async function claim() {
  const w = redactWorld(new DatabaseSync(":memory:"));
  const r = await w.roots();
  const claimId = await w.folder(r["projects"]!, "Rivera injury claim");
  const med = await w.folder(claimId, "Medical records");
  const bill = await w.folder(claimId, "Billing");
  const intake = await w.file(claimId, "Rivera intake form.txt", INTAKE);
  const retainer = await w.file(
    claimId,
    "Rivera retainer.txt",
    "Retainer between Northwind and Elena Rivera. Trust account 4471-0098-2216.",
  );
  const er = await w.file(med, "ER record.txt", "Patient Elena Rivera. MRN 00-4471882.");
  const costs = await w.file(bill, "case-costs.csv", "Item,Amount\nMRI films,$30\n", "text/csv");
  const open = await w.file(r["projects"]!, "public-notes.txt", "Nothing secret here. Elena Rivera is a client.");
  const ctx = w.ilian;
  await w.call(ctx, "files.agent_access.set", { target: { type: "folder", id: claimId }, value: "redact" });
  await w.call(ctx, "files.agent_access.set", { target: { type: "folder", id: bill }, value: "off" });
  return { w, ctx, root: r["projects"]!, claimId, med, bill, intake, retainer, er, costs, open };
}
const gate = (
  w: ReturnType<typeof redactWorld>,
  cap: string,
  input: Obj,
  output: Obj,
  who: Obj = AGENT,
  phase = "after",
) => agentGate(w.ctxFor({ kind: "service", id: "svc_host" }), { phase, cap, input, output, who }) as Promise<Obj>;
const readRaw = async (w: ReturnType<typeof redactWorld>, fileId: string, extra: Obj = {}) =>
  w.call(w.ilian, "files.read", { fileId, as: "text", ...extra });
const noSecret = (v: unknown) => {
  const s = JSON.stringify(v);
  for (const x of SECRETS) assert.ok(!s.includes(x), `${x} reached the agent: ${s.slice(0, 300)}`);
};

test("Agent access is inherited down the tree and a subfolder or file can set its own; people read everything as it is", async () => {
  const c = await claim();
  const at = (t: Obj) => c.w.call(c.ctx, "files.agent_access.get", { target: t });
  assert.equal((await at({ type: "folder", id: c.claimId })).value, "redact");
  assert.equal((await at({ type: "folder", id: c.med })).value, "redact", "Medical records inherits Redacted");
  assert.equal((await at({ type: "folder", id: c.med })).from.name, "Rivera injury claim");
  assert.equal((await at({ type: "folder", id: c.bill })).value, "off");
  assert.equal((await at({ type: "file", id: c.costs })).value, "off");
  const top = await at({ type: "folder", id: c.claimId });
  assert.deepEqual(
    top.overrides.map((o: Obj) => [o.name, o.value]),
    [["Billing", "off"]],
  );
  assert.equal(top.inherited, "on", "Projects is Available");
  await c.w.call(c.ctx, "files.agent_access.set", { target: { type: "file", id: c.er }, value: "off" });
  assert.equal((await at({ type: "file", id: c.er })).value, "off");
  await c.w.call(c.ctx, "files.agent_access.set", { target: { type: "file", id: c.er }, value: null });
  assert.equal((await at({ type: "file", id: c.er })).value, "redact", "null follows the folder again");
  assert.equal(
    (await readRaw(c.w, c.intake)).text,
    INTAKE,
    "a person reads the original: the layer never changes the file",
  );
  await assert.rejects(
    () =>
      c.w.call(c.w.ctxFor({ kind: "agent", id: "agt_intake", actingFor: "usr_ilian" }), "files.agent_access.set", {
        target: { type: "folder", id: c.claimId },
        value: "on",
      }),
    /Only a person/,
  );
  c.w.done();
});

test("files.read: Not available is refused, Needs review is refused and asks a person once, a reviewed file reads with [REDACTED]", async () => {
  const c = await claim();
  const raw = await readRaw(c.w, c.costs);
  const off = await gate(c.w, "files.read", { fileId: c.costs, as: "text" }, raw);
  assert.equal(off.refuse.code, "permission.no_grant");
  assert.equal(off.refuse.details.reason, "agent_access_off");
  assert.equal(off.output, undefined);

  const rawIntake = await readRaw(c.w, c.intake);
  const needs = await gate(c.w, "files.read", { fileId: c.intake, as: "text" }, rawIntake);
  assert.equal(needs.refuse.details.reason, "needs_review");
  assert.match(needs.refuse.message, /Do not guess/);
  const again = await gate(c.w, "files.read", { fileId: c.intake, as: "text" }, rawIntake);
  assert.equal(again.refuse.details.requestId, needs.refuse.details.requestId, "one request while one waits");
  assert.equal(c.w.events.filter((e) => e.name === "file.redact_requested").length, 1);
  const req = c.w.events.find((e) => e.name === "file.redact_requested")!.payload;
  assert.deepEqual(
    [req.agentId, req.actingFor, req.threadId, req.name],
    ["agt_intake", "usr_ilian", "thr_1", "Rivera intake form.txt"],
  );

  for (const s of SECRETS)
    await c.w.call(c.ctx, "files.marks.add", {
      target: { type: "file", id: c.intake },
      kind: "redact",
      shape: "span",
      text: s,
    });
  await c.w.call(c.ctx, "files.marks.add", {
    target: { type: "file", id: c.intake },
    kind: "highlight",
    shape: "span",
    text: "Slipped on a wet floor near aisle 7 with no warning sign.",
  });
  const done = await c.w.call(c.ctx, "files.review", { fileId: c.intake });
  assert.equal(done.woke, 1, "Done wakes the agent that asked");
  const ready = c.w.events.find((e) => e.name === "file.redact_ready")!.payload;
  assert.deepEqual(
    [ready.agentId, ready.actingFor, ready.threadId, ready.by],
    ["agt_intake", "usr_ilian", "thr_1", "usr_ilian"],
  );

  const ok = await gate(c.w, "files.read", { fileId: c.intake, as: "text" }, rawIntake);
  noSecret(ok.output);
  assert.match(ok.output.text, /Name: \[REDACTED\]\. Date of birth: \[REDACTED\]\. SSN: \[REDACTED\]\./);
  assert.match(
    ok.output.text,
    /==Slipped on a wet floor near aisle 7 with no warning sign\.==/,
    "agents see highlights as plain marks",
  );
  assert.match(ok.output.text, /Marco Rivera, \(415\) 555-0178/, "what nobody redacted reads as it is");
  assert.ok(
    c.w.events.some(
      (e) =>
        e.name === "file.agent_read" &&
        e.payload.fileId === c.intake &&
        e.payload.redacted === true &&
        e.payload.agentId === "agt_intake",
    ),
    "the read is on the file's Activity",
  );

  // a slice is cut from the redacted text, never from the original
  const part = await gate(
    c.w,
    "files.read",
    { fileId: c.intake, as: "text", offset: 30, length: 60 },
    await readRaw(c.w, c.intake, { offset: 30, length: 60 }),
  );
  noSecret(part.output);
  // as base64, a text file reads as its redacted bytes; a picture or a PDF with parts hidden is refused
  const b64 = await gate(
    c.w,
    "files.read",
    { fileId: c.intake, as: "base64" },
    {
      base64: Buffer.from(INTAKE).toString("base64"),
      mime: "text/plain",
      size: INTAKE.length,
      version: 1,
      truncated: false,
    },
  );
  noSecret(Buffer.from(b64.output.base64, "base64").toString("utf8"));
  const pdf = await gate(
    c.w,
    "files.read",
    { fileId: c.intake, as: "base64" },
    { base64: "JVBERi0=", mime: "application/pdf", size: 5, version: 1, truncated: false },
  );
  assert.equal(pdf.refuse.details.reason, "redacted_binary");
  const url = await gate(
    c.w,
    "files.read",
    { fileId: c.intake, as: "url" },
    { url: "/spaces/spc_t/files/x", mime: "text/plain", size: 1, version: 1, truncated: false },
  );
  assert.equal(url.refuse.details.reason, "redacted_binary", "a download address would hand over the original");
  c.w.done();
});

test("every other content path an agent reads: viewer data, sheets, diffs, previews and pictures, comments", async () => {
  const c = await claim();
  for (const s of SECRETS)
    await c.w.call(c.ctx, "files.marks.add", {
      target: { type: "file", id: c.intake },
      kind: "redact",
      shape: "span",
      text: s,
    });
  await c.w.call(c.ctx, "files.review", { fileId: c.intake });
  const viewer = await gate(
    c.w,
    "files.viewer_data",
    { fileId: c.intake },
    { file: { fileId: c.intake, name: "Rivera intake form.txt" }, text: INTAKE, previewUrl: "/x", canEdit: true },
  );
  noSecret(viewer.output);
  assert.equal(viewer.output.previewUrl, undefined, "a picture of the page cannot carry [REDACTED]");
  const diff = await gate(
    c.w,
    "files.diff",
    { fileId: c.intake },
    {
      hunks: [
        {
          lines: [
            { op: "add", text: "SSN: 512-44-8391" },
            { op: "ctx", text: "Name: Elena Rivera" },
          ],
        },
      ],
    },
  );
  assert.equal(diff.output, undefined);
  assert.equal(diff.refuse.details.reason, "redacted_earlier_version", "a comparison shows a version nobody reviewed");
  noSecret(diff);
  const sheet = await gate(
    c.w,
    "sheets.read_rows",
    { fileId: c.intake },
    { rows: [{ cells: { name: "Elena Rivera", dob: "03/14/1986" } }] },
  );
  noSecret(sheet.output);
  const ptext = await gate(c.w, "previews.text", { fileId: c.intake }, { text: INTAKE, pages: 1 });
  noSecret(ptext.output);
  for (const cap of ["previews.get", "previews.pages", "previews.thumbnails"])
    assert.equal(
      (await gate(c.w, cap, { fileId: c.intake }, { url: "/b" })).refuse.details.reason,
      "redacted_binary",
      cap,
    );
  const comments = await gate(
    c.w,
    "files.comments.list",
    { fileId: c.intake },
    {
      comments: [
        { commentId: "fcm_1", text: "Her SSN is 512-44-8391", anchor: { kind: "range", quote: "Elena Rivera" } },
      ],
    },
  );
  assert.deepEqual(comments.output.comments, [], "agents see highlights, never comments");
  const openComments = await gate(
    c.w,
    "files.comments.list",
    { fileId: c.open },
    { comments: [{ commentId: "fcm_2", text: "fine" }] },
  );
  assert.equal(
    openComments.output.comments.length,
    1,
    "an Available file with no layer keeps its comments for agents, as before",
  );
  // the needs-review retainer and the Not available costs refuse on every content path
  for (const cap of [
    "files.viewer_data",
    "sheets.info",
    "files.lint",
    "previews.text",
    "files.markup.get",
    "mounts.sheet_read",
  ]) {
    assert.equal(
      (await gate(c.w, cap, { fileId: c.retainer }, { text: "Elena Rivera" })).refuse.details.reason,
      "needs_review",
      cap,
    );
    assert.equal(
      (await gate(c.w, cap, { fileId: c.costs }, { text: "x" })).refuse.details.reason,
      "agent_access_off",
      cap,
    );
  }
  c.w.done();
});

test("names and paths: hidden name pieces read [REDACTED], files inside a Not available folder leave lists, a waiting file's snippet is blank", async () => {
  const c = await claim();
  await c.w.call(c.ctx, "files.marks.add", {
    target: { type: "folder", id: c.claimId },
    kind: "redact",
    shape: "name",
    text: "Rivera",
  });
  await c.w.call(c.ctx, "files.marks.add", {
    target: { type: "file", id: c.intake },
    kind: "redact",
    shape: "name",
    text: "Rivera",
  });
  const list = await c.w.call(c.ctx, "files.list", { folder: c.claimId });
  const out = (await gate(c.w, "files.list", { folderId: c.claimId }, list)).output;
  const names = JSON.stringify(out);
  assert.ok(!names.includes("Rivera intake"), names.slice(0, 300));
  assert.ok(names.includes("[REDACTED] intake form.txt"));
  const bill = await c.w.call(c.ctx, "files.list", { folder: c.bill });
  const billOut = (await gate(c.w, "files.list", { folderId: c.bill }, bill)).output;
  assert.ok(
    !JSON.stringify(billOut).includes("case-costs"),
    "nothing inside a Not available folder is listed to agents",
  );
  const hits = {
    hits: [
      {
        kind: "file",
        id: c.retainer,
        title: "Rivera retainer.txt",
        snippet: "Retainer between Northwind and Elena Rivera",
        path: "Projects/Rivera injury claim/Rivera retainer.txt",
      },
      { kind: "file", id: c.costs, title: "case-costs.csv", snippet: "MRI" },
    ],
  };
  const s = (await gate(c.w, "search.query", { q: "Rivera" }, hits)).output;
  assert.equal(s.hits.length, 1, "a Not available file is not a hit");
  assert.equal(s.hits[0].snippet, "", "a file waiting for review shows no snippet");
  assert.ok(
    s.hits[0].path.includes("[REDACTED] injury claim"),
    "the hidden piece of the folder name is hidden in paths",
  );
  const resolved = await c.w.call(c.ctx, "files.agent_view", { fileId: c.intake });
  assert.equal(resolved.name, "[REDACTED] intake form.txt");
  assert.ok(resolved.path.endsWith("[REDACTED] injury claim"));
  c.w.done();
});

test("a new version carries redactions over; one it cannot place sends the file back to Needs review until a person places or drops it", async () => {
  const c = await claim();
  for (const s of ["Elena Rivera", "03/14/1986", "(415) 555-0161"])
    await c.w.call(c.ctx, "files.marks.add", {
      target: { type: "file", id: c.intake },
      kind: "redact",
      shape: "span",
      text: s,
    });
  await c.w.call(c.ctx, "files.review", { fileId: c.intake });
  assert.equal((await c.w.call(c.ctx, "files.marks.list", { fileId: c.intake })).state, "reviewed");
  await c.w.write(c.intake, "Version 3. Name: Elena Rivera. Born March 14, 1986. Phone (415) 555-0161.");
  let l = await c.w.call(c.ctx, "files.marks.list", { fileId: c.intake });
  assert.equal(l.state, "needs_review");
  assert.deepEqual(
    l.unplaced.map((m: Obj) => m.text),
    ["03/14/1986"],
  );
  assert.ok(c.w.events.some((e) => e.name === "file.needs_review" && e.payload.unplaced === 1));
  const blocked = await gate(c.w, "files.read", { fileId: c.intake, as: "text" }, await readRaw(c.w, c.intake));
  assert.match(
    blocked.output.text,
    /^Client intake\..*\nName: \[REDACTED\]\. Date of birth: \[REDACTED\]\./,
    "agents keep the reviewed text until it is reviewed again",
  );
  await assert.rejects(() => c.w.call(c.ctx, "files.review", { fileId: c.intake }), /Place or drop/);
  await c.w.call(c.ctx, "files.marks.place", { markId: l.unplaced[0].markId, text: "March 14, 1986" });
  l = await c.w.call(c.ctx, "files.marks.list", { fileId: c.intake });
  assert.deepEqual(l.unplaced, []);
  await c.w.call(c.ctx, "files.review", { fileId: c.intake });
  const ok = await gate(c.w, "files.read", { fileId: c.intake, as: "text" }, await readRaw(c.w, c.intake));
  assert.equal(ok.output.text, "Version 3. Name: [REDACTED]. Born [REDACTED]. Phone [REDACTED].");
  // an Available file whose new version loses a redaction: agents keep the text it was hidden in
  await c.w.call(c.ctx, "files.marks.add", {
    target: { type: "file", id: c.open },
    kind: "redact",
    shape: "span",
    text: "Elena Rivera",
  });
  assert.match(
    (await gate(c.w, "files.read", { fileId: c.open, as: "text" }, await readRaw(c.w, c.open))).output.text,
    /\[REDACTED\] is a client/,
    "an Available file with a redaction is still served redacted",
  );
  await c.w.write(c.open, "Nothing secret here.");
  assert.match(
    (await gate(c.w, "files.read", { fileId: c.open, as: "text" }, await readRaw(c.w, c.open))).output.text,
    /\[REDACTED\] is a client/,
  );
  c.w.done();
});

test("an agent may add a redaction but never take one off, review a file, or carry a file out of its layer", async () => {
  const c = await claim();
  const agent = c.w.ctxFor({ kind: "agent", id: "agt_intake", actingFor: "usr_ilian" });
  const m = (
    await c.w.call(agent, "files.marks.add", {
      target: { type: "file", id: c.intake },
      kind: "redact",
      shape: "span",
      text: "512-44-8391",
    })
  ).mark;
  assert.equal(m.byAgent, "agt_intake");
  assert.equal(m.by, "usr_ilian", "credited to the person it acts for: Ilian Ibarra (Agent)");
  await assert.rejects(
    () => c.w.call(agent, "files.marks.remove", { markId: m.markId }),
    /Only a person can un-redact/,
  );
  await assert.rejects(() => c.w.call(agent, "files.review", { fileId: c.intake }), /Only a person/);
  const hl = (
    await c.w.call(agent, "files.marks.add", {
      target: { type: "file", id: c.intake },
      kind: "highlight",
      shape: "span",
      text: "aisle 7",
    })
  ).mark;
  assert.deepEqual(
    await c.w.call(agent, "files.marks.remove", { markId: hl.markId }),
    { removed: true },
    "a highlight it may take off",
  );
  for (const cap of ["files.copy", "files.move"])
    assert.equal(
      (await gate(c.w, cap, { fileId: c.intake, toFolderId: c.root }, {}, AGENT, "before")).refuse.details.reason,
      "redacted_file",
      cap,
    );
  assert.equal(
    (await gate(c.w, "files.folder.move", { folderId: c.claimId, toParentId: c.root }, {}, AGENT, "before")).refuse
      .details.reason,
    "redacted_folder",
  );
  assert.deepEqual(
    (await gate(c.w, "files.copy", { fileId: c.open, toFolderId: c.root }, { ok: 1 }, AGENT, "before")).output,
    { ok: 1 },
    "a clear file copies as before",
  );
  c.w.done();
});

test("disk and git: a CLI engine is not handed a folder with anything hidden below it, git diffs of such a folder are refused, connector calls to a mounted file follow its access", async () => {
  const c = await claim();
  const folders = {
    folders: [
      { mountId: "mnt_a", folderId: c.claimId, path: "/Users/ilian/Claims" },
      { mountId: "mnt_b", folderId: c.root, path: "/Users/ilian/Projects" },
    ],
  };
  const kept = (
    await gate(c.w, "mounts.engine_folders", { person: "usr_ilian" }, folders, {
      principal: { kind: "service", id: "svc_host" },
      origin: "engine",
    })
  ).output;
  assert.deepEqual(kept.folders, [], "Projects holds the Redacted claim, so neither folder goes to the engine's disk");
  const clean = await c.w.folder(c.root, "Templates");
  await c.w.file(clean, "nda.txt", "Mutual NDA template.");
  assert.deepEqual(
    (
      await gate(
        c.w,
        "mounts.engine_folders",
        { person: "usr_ilian" },
        { folders: [{ mountId: "m", folderId: clean, path: "/T" }] },
        { principal: { kind: "service", id: "svc_host" }, origin: "engine" },
      )
    ).output.folders.length,
    1,
  );
  assert.equal(
    (await gate(c.w, "git.diff", { folderId: c.claimId }, { hunks: [{ lines: [{ text: "SSN 512-44-8391" }] }] })).refuse
      .details.reason,
    "redacted_folder",
  );
  assert.equal(
    (await gate(c.w, "git.show", { folderId: c.root, sha: "abc" }, { hunks: [] })).refuse.details.reason,
    "redacted_folder",
  );
  assert.equal(
    (await gate(c.w, "connector.content", { fileId: c.retainer }, { body: { text: "Elena Rivera" } })).refuse.details
      .reason,
    "needs_review",
  );
  assert.equal(
    (await gate(c.w, "connector.content", { fileId: c.costs }, { values: [["$30"]] })).refuse.details.reason,
    "agent_access_off",
  );
  assert.deepEqual((await gate(c.w, "connector.content", { fileId: c.open }, { body: { text: "fine" } })).output, {
    body: { text: "fine" },
  });
  c.w.done();
});

test("Find things to redact runs pattern checks only and suggests the file's own name piece", async () => {
  const c = await claim();
  const d = await c.w.call(c.ctx, "files.redact.detect", { fileId: c.intake, names: ["Elena Rivera", "Marco Rivera"] });
  assert.equal(d.checkedBy, "patterns");
  const texts = d.suggestions.map((s: Obj) => s.text);
  for (const x of [
    "Elena Rivera",
    "Marco Rivera",
    "512-44-8391",
    "03/14/1986",
    "(415) 555-0161",
    "elena.rivera@fastmail.example",
    "2217 Alder Street, Apt 4",
    "CV-2026-04417",
  ])
    assert.ok(texts.includes(x), x);
  assert.ok(d.suggestions.some((s: Obj) => s.kind === "file_name" && s.text === "Rivera"));
  c.w.done();
});

test("Find things to redact suggests the email built from a name already redacted, so the reviewed file does not give the name away", async () => {
  const c = await claim();
  await c.w.call(c.ctx, "files.marks.add", {
    target: { type: "file", id: c.intake },
    kind: "redact",
    shape: "span",
    text: "Elena Rivera",
  });
  const d = await c.w.call(c.ctx, "files.redact.detect", { fileId: c.intake }); // no names given and no Records: the redacted name is enough
  const email = d.suggestions.find((s: Obj) => s.text === "elena.rivera@fastmail.example");
  assert.equal(email?.label, "Email with a name in it");
  assert.equal(
    d.suggestions.find((s: Obj) => s.text === "Marco Rivera")?.label,
    "Shares a name",
    "the spouse's name gives the family name away too",
  );
  assert.ok(
    !d.suggestions.some((s: Obj) => s.text === "Elena Rivera"),
    "the redacted name itself is not suggested again",
  );
  await c.w.call(c.ctx, "files.marks.add", {
    target: { type: "file", id: c.intake },
    kind: "redact",
    shape: "span",
    text: "elena.rivera@fastmail.example",
  });
  assert.ok(
    !(await c.w.call(c.ctx, "files.redact.detect", { fileId: c.intake })).suggestions.some(
      (s: Obj) => s.text === "elena.rivera@fastmail.example",
    ),
  );
  await c.w.call(c.ctx, "files.review", { fileId: c.intake });
  const view = await c.w.call(c.ctx, "files.agent_view", { fileId: c.intake });
  assert.doesNotMatch(String(view.text), /elena\.rivera|Elena Rivera/);
  assert.match(String(view.text), /Email: \[REDACTED\]/);
  c.w.done();
});

test("a folder's list reads each file's badge, each subfolder's own setting and what waits below, and the files to review next", async () => {
  const c = await claim();
  await c.w.call(c.ctx, "files.review", { fileId: c.intake });
  await gate(c.w, "files.read", { fileId: c.retainer, as: "text" }, await readRaw(c.w, c.retainer)); // Intake asks for the retainer
  const st = await c.w.call(c.ctx, "files.agent_states", { folderId: c.claimId });
  const badge = (id: string) => st.files.find((f: Obj) => f.fileId === id);
  assert.equal(badge(c.intake).state, "reviewed");
  assert.equal(badge(c.retainer).state, "needs_review");
  assert.deepEqual(badge(c.retainer).waiting, ["agt_intake"]);
  assert.deepEqual(
    st.folders.map((f: Obj) => [f.value, f.own, f.needs]).sort(),
    [
      ["off", true, 0],
      ["redact", false, 1],
    ],
    "Billing is set Not available here; Medical records inherits and holds one to review",
  );
  assert.equal(st.needs, 2, "the retainer and the ER record");
  assert.deepEqual(st.queue, [c.retainer, c.er], "the folder's own files first");
  assert.equal(st.access.value, "redact");
  c.w.done();
});

/** A contact list as Records answers it: pages of what was asked for, the name under `fields`. `breakAt` fails the read of that page. */
const refused = (code: string): Error => Object.assign(new Error(code), { error: { code } });
function contactList(names: string[], o: { breakAt?: number; noContacts?: boolean } = {}) {
  let pages = 0;
  return {
    "schema.types.get": (i: Obj) => {
      if (i["type"] !== "contact" || o.noContacts) throw refused("permission.not_found");
      return { type: { key: "contact", titleField: "full_name" } };
    },
    "records.query": (i: Obj) => {
      if (++pages === o.breakAt) throw refused("internal.unavailable");
      const from = Number(i["cursor"] ?? 0),
        to = from + i["limit"];
      return {
        rows: names.slice(from, to).map((n, k) => ({ id: `rec_${from + k}`, fields: { full_name: n } })),
        ...(to < names.length ? { next: String(to) } : {}),
      };
    },
  };
}
const letters = (i: number): string => String.fromCharCode(97 + (Math.floor(i / 676) % 26), 97 + (Math.floor(i / 26) % 26), 97 + (i % 26));
const crowd = [...Array.from({ length: 1200 }, (_, i) => `Person${letters(i)} Family${letters(i)}`), "Thessaly Wrenfield"];

async function check(others: Record<string, (i: Obj) => unknown>, text: string, name = "notes.txt") {
  const w = redactWorld(new DatabaseSync(":memory:"), others);
  const fileId = await w.file((await w.roots())["projects"]!, name, text);
  const d = await w.call(w.ilian, "files.redact.detect", { fileId });
  w.done();
  return { gaps: d.gaps, texts: d.suggestions.map((s: Obj) => s.text), all: d.suggestions as Obj[] };
}

test("the last contact of a long list is found like the first, and a file that was checked whole says so", async () => {
  const r = await check(contactList(crowd), "Personaaa Familyaaa met THESSALY WRENFIELD.");
  assert.deepEqual(r.texts, ["Personaaa Familyaaa", "THESSALY WRENFIELD"]);
  assert.deepEqual(r.gaps, [], "a Space without a person type is still checked whole");
});

test("a contact list that breaks off halfway, or that the person may not see, is told: the names already read still count", async () => {
  const cut = await check(contactList(crowd, { breakAt: 2 }), "Personaaa Familyaaa met Thessaly Wrenfield.");
  assert.deepEqual(cut.texts, ["Personaaa Familyaaa"]);
  assert.deepEqual(cut.gaps, ["contacts"]);
  assert.deepEqual((await check(contactList(crowd, { noContacts: true }), "Nothing here.")).gaps, ["contacts"]);
});

test("a file with no words to read is not taken for a clean one", async () => {
  assert.deepEqual((await check(contactList(crowd), " \n ")).gaps, ["text"]);
});

test("a contact in the file name is suggested, a contact who only shares letters with it is not", async () => {
  const r = await check(contactList(["Will Planter", "Thessaly Wrenfield"]), "Hello.", "Will of Thessaly_Wrenfield.txt");
  assert.deepEqual(r.all.filter((s) => s["kind"] === "file_name").map((s) => s["text"]), ["Thessaly", "Wrenfield"]);
});

test("an earlier version nobody reviewed does not show an agent what the reviewed one no longer holds", async () => {
  const c = await claim();
  await c.w.write(c.er, "Patient Elena Rivera. Witness Dana Wolfe. MRN 00-4471882.");
  const older = await readRaw(c.w, c.er);
  const olderId = (await c.w.call(c.ctx, "files.versions", { fileId: c.er })).versions.find(
    (v: Obj) => (v.n ?? v.version) === older.version,
  ).versionId;
  await c.w.write(c.er, "Patient Elena Rivera. MRN 00-4471882.");
  for (const text of ["Elena Rivera", "00-4471882"])
    await c.w.call(c.ctx, "files.marks.add", {
      target: { type: "file", id: c.er },
      kind: "redact",
      shape: "span",
      text,
    });
  await c.w.call(c.ctx, "files.review", { fileId: c.er });
  const now = await gate(c.w, "files.read", { fileId: c.er, as: "text" }, await readRaw(c.w, c.er));
  assert.equal(now.output.text, "Patient [REDACTED]. MRN [REDACTED].", "the reviewed version reads as before");
  const raw = await readRaw(c.w, c.er, { versionId: olderId });
  assert.match(raw.text, /Dana Wolfe/, "a person still opens the earlier version");
  for (const [cap, input, output] of [
    ["files.read", { versionId: olderId, as: "text" }, raw],
    ["files.viewer_data", { versionId: olderId }, { text: raw.text }],
    ["previews.text", { versionId: olderId }, { text: raw.text, pages: 1 }],
    ["files.diff", { from: olderId }, { hunks: [{ lines: [{ op: "del", text: "Witness Dana Wolfe." }] }] }],
  ] as [string, Obj, Obj][]) {
    const r = await gate(c.w, cap, { fileId: c.er, ...input }, output);
    assert.ok(!JSON.stringify(r).includes("Dana Wolfe"), `${cap} showed the agent an unreviewed name`);
    assert.equal(r.refuse.details.reason, "redacted_earlier_version", cap);
  }
  const back = await gate(c.w, "files.restore_version", { fileId: c.er, versionId: olderId }, {}, AGENT, "before");
  assert.equal(back.refuse.details.reason, "redacted_earlier_version", "an agent cannot bring it back and read it as the current one");
  const nowId = (await c.w.call(c.ctx, "files.versions", { fileId: c.er })).versions[0].versionId;
  const named = await gate(c.w, "files.read", { fileId: c.er, as: "text", versionId: nowId }, await readRaw(c.w, c.er));
  assert.equal(named.output.text, now.output.text, "asking for the reviewed version by its id still works");
  // a file with nothing hidden keeps its history for agents
  const openRead = await gate(c.w, "files.diff", { fileId: c.open }, { hunks: [] });
  assert.deepEqual(openRead.output, { hunks: [] });
  c.w.done();
});

async function reviewedIntake() {
  const c = await claim();
  for (const text of ["Elena Rivera", "03/14/1986"])
    await c.w.call(c.ctx, "files.marks.add", {
      target: { type: "file", id: c.intake },
      kind: "redact",
      shape: "span",
      text,
    });
  await c.w.write(c.intake, "Name: Elena Rivera. Born 03/14/1986.");
  await c.w.call(c.ctx, "files.review", { fileId: c.intake });
  const read = async (fileId: string, extra: Obj = {}) =>
    gate(c.w, "files.read", { fileId, as: "text", ...extra }, await readRaw(c.w, fileId, extra));
  const versionId = async (fileId: string, back = 0) =>
    (await c.w.call(c.ctx, "files.versions", { fileId })).versions[back].versionId;
  return { ...c, read, versionId };
}

const hide = (c: Awaited<ReturnType<typeof claim>>, id: string, text: string): Promise<Obj> =>
  c.w.call(c.ctx, "files.marks.add", { target: { type: "file", id }, kind: "redact", shape: "span", text });

test("changed text waits for a new review even when every mark still fits; agents keep the last reviewed version until then", async () => {
  const c = await reviewedIntake();
  await c.w.write(c.intake, "Name: Elena Rivera. Born 03/14/1986. Witness Dana Wolfe.");
  const r = await c.read(c.intake);
  assert.equal(r.output?.text, "Name: [REDACTED]. Born [REDACTED].");
  assert.equal(r.output.version, 2, "the answer says which version it is");
  const part = await c.read(c.intake, { offset: 6, length: 10 });
  assert.equal(part.output.text, "[REDACTED]", "a part is cut from the reviewed text");
  assert.equal((await c.w.call(c.ctx, "files.marks.list", { fileId: c.intake })).state, "needs_review");
  const view = await c.w.call(c.ctx, "files.agent_view", { fileId: c.intake });
  assert.equal(view.text, "Name: [REDACTED]. Born [REDACTED].", "what search and memory keep for agents");
  assert.match((await readRaw(c.w, c.intake)).text, /Dana Wolfe/, "a person reads the new text");
  const b64 = await gate(
    c.w,
    "files.read",
    { fileId: c.intake, as: "base64" },
    { base64: "RGFuYSBXb2xmZQ==", mime: "text/plain", size: 10, version: 3, truncated: false },
  );
  assert.equal(Buffer.from(b64.output.base64, "base64").toString(), "Name: [REDACTED]. Born [REDACTED].");
  const newId = await c.versionId(c.intake);
  for (const [cap, input] of [
    ["files.read", { as: "text", versionId: newId }],
    ["files.read", { as: "url" }],
    ["files.viewer_data", {}],
    ["previews.text", {}],
    ["previews.get", {}],
    ["sheets.read_rows", {}],
    ["files.diff", {}],
    ["files.marks.list", {}],
  ] as [string, Obj][]) {
    const out = input.as === "url" ? { url: "/x", mime: "text/plain" } : { text: "Dana Wolfe" };
    const x = await gate(c.w, cap, { fileId: c.intake, ...input }, out);
    assert.equal(x.refuse?.details.reason, "needs_review", cap);
    assert.ok(!JSON.stringify(x).includes("Dana Wolfe"), cap);
  }
  for (const cap of ["files.copy", "files.restore_version"])
    assert.ok((await gate(c.w, cap, { fileId: c.intake, versionId: newId }, {}, AGENT, "before")).refuse, cap);
  // an action that writes or sends what it opens would carry the old words out, or over the new ones
  for (const effects of ["write", "outward"]) {
    const x = (await agentGate(c.w.ctxFor({ kind: "service", id: "svc_host" }), {
      phase: "after",
      cap: "files.read",
      input: { fileId: c.intake, as: "text" },
      output: await readRaw(c.w, c.intake),
      who: AGENT,
      by: { module: "docs", effects },
    })) as Obj;
    assert.ok(x.refuse && !x.output, effects);
  }
  await c.w.call(c.ctx, "files.review", { fileId: c.intake });
  assert.match((await c.read(c.intake)).output.text, /Witness Dana Wolfe/, "the new text once a person reviewed it");
  c.w.done();
});

test("several changes, a restored old version and a part hidden or shown meanwhile leave agents on the reviewed version", async () => {
  const c = await reviewedIntake();
  const firstId = await c.versionId(c.intake, 1);
  await c.w.write(c.intake, "Name: Elena Rivera. Born 03/14/1986. Witness Dana Wolfe.");
  await c.w.write(c.intake, "Name: Elena Rivera. Born 03/14/1986. Witness Marco Diaz.");
  assert.equal((await c.read(c.intake)).output.text, "Name: [REDACTED]. Born [REDACTED].");
  await c.w.call(c.ctx, "files.restore_version", { fileId: c.intake, versionId: firstId });
  assert.equal((await c.read(c.intake)).output.text, "Name: [REDACTED]. Born [REDACTED].", "it was never reviewed");
  await c.w.write(c.intake, "Born 1986. Name: Elena Rivera. Born 03/14/1986.");
  await c.w.call(c.ctx, "files.marks.add", {
    target: { type: "file", id: c.intake },
    kind: "redact",
    shape: "span",
    text: "Born",
    occurrence: 1,
  });
  assert.equal((await c.read(c.intake)).output.text, "Name: [REDACTED]. [REDACTED] [REDACTED].", "hidden now, hidden there");
  for (const m of (await c.w.call(c.ctx, "files.marks.list", { fileId: c.intake })).marks)
    await c.w.call(c.ctx, "files.marks.remove", { markId: m.markId });
  assert.equal((await c.read(c.intake)).output.text, "Name: [REDACTED]. Born [REDACTED].", "shown only after a review");
  c.w.done();
});

test("a redaction the new text lost: placing it is not a review of the rest", async () => {
  const c = await reviewedIntake();
  await c.w.write(c.intake, "Name: Elena Rivera. Born March 14, 1986. Witness Dana Wolfe.");
  assert.equal((await c.read(c.intake)).output.text, "Name: [REDACTED]. Born [REDACTED].");
  const l = await c.w.call(c.ctx, "files.marks.list", { fileId: c.intake });
  await c.w.call(c.ctx, "files.marks.place", { markId: l.unplaced[0].markId, text: "March 14, 1986" });
  assert.equal((await c.read(c.intake)).output.text, "Name: [REDACTED]. Born [REDACTED].");
  c.w.done();
});

test("a part hidden in an Available file: new text waits too, also when an agent hides something in it first", async () => {
  const c = await reviewedIntake();
  const hide = (ctx: typeof c.ctx, text: string) =>
    c.w.call(ctx, "files.marks.add", { target: { type: "file", id: c.open }, kind: "redact", shape: "span", text });
  await hide(c.ctx, "Elena Rivera");
  await c.w.write(c.open, "Nothing secret here. Elena Rivera is a client. So is Dana Wolfe.");
  await hide(c.w.ctxFor({ kind: "agent", id: "agt_intake", actingFor: "usr_ilian" }), "client");
  assert.equal((await c.read(c.open)).output.text, "Nothing secret here. [REDACTED] is a [REDACTED].");
  // nobody marked that version reviewed, so it does not count where a review is asked for
  await c.w.call(c.ctx, "files.agent_access.set", { target: { type: "file", id: c.open }, value: "redact" });
  assert.equal((await c.read(c.open)).refuse.details.reason, "needs_review");
  c.w.done();
});

test("a review with nothing hidden is for that text only; the same text saved again keeps it; a version no longer stored is not made up", async () => {
  const c = await reviewedIntake();
  const text = "Patient Elena Rivera. MRN 00-4471882.";
  await c.w.call(c.ctx, "files.review", { fileId: c.er });
  await c.w.write(c.er, text);
  assert.equal((await c.w.call(c.ctx, "files.marks.list", { fileId: c.er })).state, "reviewed");
  await c.w.write(c.er, `${text} Witness Dana Wolfe.`);
  assert.equal((await c.read(c.er)).output?.text, text);
  c.w.db.run("DELETE FROM files_file_version WHERE file_id = ? AND n < 3", c.er);
  assert.equal((await c.read(c.er)).refuse.details.reason, "needs_review");
  c.w.done();
});

test("the agents' view gives no earlier version of a file with hidden parts, whoever asks for it by its number", async () => {
  const c = await reviewedIntake();
  await c.w.write(c.intake, "Name: Elena Rivera. Born 03/14/1986. Witness Dana Wolfe.");
  const between = await c.versionId(c.intake);
  await c.w.write(c.intake, "Name: Elena Rivera. Born 03/14/1986. No witness.");
  await c.w.call(c.ctx, "files.review", { fileId: c.intake });
  const old = await c.w.call(c.ctx, "files.agent_view", { fileId: c.intake, versionId: between });
  assert.equal(old.text, null);
  const now = await c.w.call(c.ctx, "files.agent_view", {
    fileId: c.intake,
    versionId: await c.versionId(c.intake),
  });
  assert.equal(now.text, "Name: [REDACTED]. Born [REDACTED]. No witness.");
  c.w.done();
});

test("a changed file keeps waiting when its setting changes, and when an agent wrote the change", async () => {
  const c = await reviewedIntake();
  const set = (id: string, value: string) =>
    c.w.call(c.ctx, "files.agent_access.set", { target: { type: "file", id }, value });
  const state = async (fileId: string) => (await c.w.call(c.ctx, "files.marks.list", { fileId })).state;
  // Not available while it changes, and somebody looks at it meanwhile
  await c.w.call(c.ctx, "files.marks.add", {
    target: { type: "file", id: c.open },
    kind: "redact",
    shape: "span",
    text: "Elena Rivera",
  });
  await set(c.open, "off");
  await c.w.write(c.open, "Nothing secret here. Elena Rivera is a client. So is Dana Wolfe.");
  assert.equal(await state(c.open), "off");
  await c.w.call(c.ctx, "files.marks.add", {
    target: { type: "file", id: c.open },
    kind: "redact",
    shape: "span",
    text: "client",
  });
  await set(c.open, "on");
  assert.doesNotMatch(JSON.stringify(await c.read(c.open)), /Wolfe/, "available again");
  assert.equal(await state(c.open), "needs_review");
  // a reviewed file that changes, then is made Available
  await c.w.write(c.intake, "Name: Elena Rivera. Born 03/14/1986. Witness Dana Wolfe.");
  assert.equal(await state(c.intake), "needs_review");
  await set(c.intake, "on");
  assert.equal((await c.read(c.intake)).output.text, "Name: [REDACTED]. Born [REDACTED].");
  await set(c.intake, "off");
  assert.ok((await c.read(c.intake)).refuse);
  await set(c.intake, "redact");
  assert.equal((await c.read(c.intake)).output.text, "Name: [REDACTED]. Born [REDACTED].");
  // an agent's own change is no review either
  await c.w.call(c.ctx, "files.review", { fileId: c.intake });
  await c.w.call(c.w.ctxFor({ kind: "agent", id: "agt_intake", actingFor: "usr_ilian" }), "files.write", {
    fileId: c.intake,
    content: { text: "Name: Elena Rivera. Born 03/14/1986. Marco Diaz too." },
  });
  assert.doesNotMatch(JSON.stringify(await c.read(c.intake)), /Marco/);
  c.w.done();
});

test("a waiting file that a person moves to a folder with another setting still waits", async () => {
  const c = await reviewedIntake();
  await c.w.write(c.intake, "Name: Elena Rivera. Born 03/14/1986. Witness Dana Wolfe.");
  const open = (await c.w.call(c.ctx, "files.get", { fileId: c.open })).file.folderId;
  await c.w.call(c.ctx, "files.move", { fileId: c.intake, toFolderId: open });
  assert.equal((await c.w.call(c.ctx, "files.agent_access.get", { target: { type: "file", id: c.intake } })).value, "on");
  assert.equal((await c.read(c.intake)).output.text, "Name: [REDACTED]. Born [REDACTED].");
  c.w.done();
});

test("a file never reviewed, with a part hidden, whose text changed: made Available it still waits, also after somebody looked at it", async () => {
  const next = "Patient Elena Rivera. MRN 00-4471882. Witness Dana Wolfe.";
  const between: ((c: Awaited<ReturnType<typeof reviewedIntake>>) => Promise<unknown>)[] = [
    async () => undefined,
    (c) => c.w.call(c.ctx, "files.marks.list", { fileId: c.er }),
    (c) => c.read(c.er),
    (c) => hide(c, c.er, "Patient"),
  ];
  for (const [i, look] of between.entries())
    for (const move of [false, true]) {
      const c = await reviewedIntake();
      await hide(c, c.er, "Elena Rivera");
      await c.w.write(c.er, next);
      await look(c);
      assert.equal((await c.read(c.er)).refuse?.details.reason, "needs_review", "in the Redacted folder nobody reviewed it");
      if (move) await c.w.call(c.ctx, "files.move", { fileId: c.er, toFolderId: c.root });
      else await c.w.call(c.ctx, "files.agent_access.set", { target: { type: "file", id: c.er }, value: "on" });
      const r = await c.read(c.er);
      assert.match(r.output?.text ?? "", /\[REDACTED\]\. MRN 00-4471882\.$/, `case ${i}, moved: ${move}`);
      c.w.done();
    }
});

test("Mark reviewed is for the text the person saw: a newer one is refused and keeps waiting", async () => {
  const c = await reviewedIntake();
  await c.w.write(c.intake, "Name: Elena Rivera. Born 03/14/1986. Harmless.");
  const seen = (await c.w.call(c.ctx, "files.marks.list", { fileId: c.intake })).version;
  await c.w.write(c.intake, "Name: Elena Rivera. Born 03/14/1986. Witness Dana Wolfe.");
  await assert.rejects(
    c.w.call(c.ctx, "files.review", { fileId: c.intake, version: seen }),
    (e: Obj) => e.error?.code === "validation.version_conflict",
  );
  assert.equal((await c.read(c.intake)).output.text, "Name: [REDACTED]. Born [REDACTED].");
  await c.w.call(c.ctx, "files.review", { fileId: c.intake, version: seen + 1 });
  assert.match((await c.read(c.intake)).output.text, /Dana Wolfe/);
  c.w.done();
});

test("a copy keeps the hidden parts, and a copy of a waiting file waits too", async () => {
  const c = await reviewedIntake();
  const copy = async (name: string): Promise<string> =>
    (await c.w.call(c.ctx, "files.copy", { fileId: c.intake, toFolderId: c.root, name })).file.fileId;
  const fine = await copy("reviewed copy.txt");
  assert.equal((await c.read(fine)).output.text, "Name: [REDACTED]. Born [REDACTED].");
  assert.match((await readRaw(c.w, fine)).text, /Elena Rivera/, "a person reads all of it");
  await c.w.write(c.intake, "Name: Elena Rivera. Born 03/14/1986. Witness Dana Wolfe.");
  for (const off of [false, true]) {
    if (off) await c.w.call(c.ctx, "files.agent_access.set", { target: { type: "file", id: c.intake }, value: "off" });
    const id = await copy(`waiting copy ${off}.txt`);
    assert.equal((await c.read(id)).refuse?.details.reason, "needs_review", `source not available: ${off}`);
    await c.w.call(c.ctx, "files.review", { fileId: id, version: 1 });
    assert.equal((await c.read(id)).output.text, "Name: [REDACTED]. Born [REDACTED]. Witness Dana Wolfe.");
  }
  const plain = (await c.w.call(c.ctx, "files.copy", { fileId: c.open, toFolderId: c.root, name: "plain.txt" })).file.fileId;
  assert.match((await c.read(plain)).output.text, /Elena Rivera is a client/, "nothing hidden, nothing kept back");
  c.w.done();
});

test("a copy of a changed file nobody opened since waits, whichever setting the file has", async () => {
  for (const value of ["on", "off"]) {
    const c = await reviewedIntake();
    await hide(c, c.open, "Elena Rivera");
    await c.w.call(c.ctx, "files.agent_access.set", { target: { type: "file", id: c.open }, value });
    await c.w.write(c.open, "Elena Rivera is a client. So is Dana Wolfe.");
    const { fileId } = (await c.w.call(c.ctx, "files.copy", { fileId: c.open, toFolderId: c.root, name: "copy.txt" })).file;
    assert.equal((await c.read(fileId)).refuse?.details.reason, "needs_review", value);
    c.w.done();
  }
});

test("the only hidden part shown and hidden again before anybody looked: the changed text still waits", async () => {
  const c = await reviewedIntake();
  const { mark } = await hide(c, c.open, "Elena Rivera");
  await c.w.write(c.open, "Elena Rivera is a client. So is Dana Wolfe.");
  await c.w.call(c.ctx, "files.marks.remove", { markId: mark.markId });
  await hide(c, c.open, "Elena Rivera");
  assert.equal((await c.read(c.open)).output.text, "Nothing secret here. [REDACTED] is a client.");
  c.w.done();
});

test("an agent that read the kept version cannot write it over the newer text", async () => {
  const c = await reviewedIntake();
  const text = "Name: Elena Rivera. Born 03/14/1986. A person added this.";
  await c.w.write(c.intake, text);
  const { version } = (await c.read(c.intake)).output;
  const write = (input: Obj) => gate(c.w, "files.write", { fileId: c.intake, content: { text: "x" }, ...input }, {}, AGENT, "before");
  // the newest number too: Vyre fills it in for an agent that asked for the details of the file, or that comes back in a later chat, and it never saw that text
  for (const input of [{}, { baseVersion: version }, { baseVersion: version + 1 }])
    assert.equal((await write(input)).refuse?.code, "validation.version_conflict", JSON.stringify(input));
  await c.w.call(c.w.ctxFor({ kind: "agent", id: AGENT.principal.id, actingFor: "usr_ilian" }), "files.rename", {
    fileId: c.intake,
    name: "renamed.txt",
  });
  assert.ok((await write({})).refuse, "a rename does not make the text an own text of an agent");
  await c.w.call(c.ctx, "files.review", { fileId: c.intake, version: version + 1 });
  assert.equal((await write({})).refuse, undefined, "nothing waits any more");
  c.w.done();
});

test("an agent goes on writing a waiting file while the newest text is its own, and stops when somebody else wrote since", async () => {
  const c = await reviewedIntake();
  const agent = c.w.ctxFor({ kind: "agent", id: AGENT.principal.id, actingFor: "usr_ilian" });
  await c.w.call(agent, "files.write", { fileId: c.intake, content: { text: "Name: Elena Rivera. Born 03/14/1986. From the agent." } });
  const write = (who: Obj) => gate(c.w, "files.write", { fileId: c.intake, content: { text: "x" } }, {}, who as never, "before");
  assert.equal((await write(AGENT)).refuse, undefined, "its own text");
  assert.ok((await write({ ...AGENT, principal: { kind: "agent", id: "agt_two" } })).refuse, "another agent never saw it");
  await c.w.write(c.intake, "Name: Elena Rivera. Born 03/14/1986. A person added this.");
  assert.ok((await write(AGENT)).refuse, "a person wrote since");
  await c.w.call(agent, "files.write", { fileId: c.intake, content: { text: "Name: Elena Rivera. Born 03/14/1986. The agent again." } });
  assert.ok((await write(AGENT)).refuse, "its own newest text does not hide what a person wrote before it");
  await c.w.call(c.ctx, "files.review", { fileId: c.intake });
  assert.equal((await write(AGENT)).refuse, undefined, "a person reviewed it all");
  c.w.done();
});

test("a person adds a row to a waiting table and the agent adds one: the agent cannot replace the whole table", async () => {
  const c = await reviewedIntake();
  const sheet = await c.w.file(c.root, "clients.csv", "Name,Paid\nElena Rivera,no\n", "text/csv");
  await hide(c, sheet, "Elena Rivera");
  await c.w.call(c.ctx, "files.review", { fileId: sheet });
  const agent = c.w.ctxFor({ kind: "agent", id: AGENT.principal.id, actingFor: "usr_ilian" });
  const over = () => gate(c.w, "files.write", { fileId: sheet, content: { text: "x" } }, {}, AGENT, "before");
  const add = (ctx: typeof agent, name: string) =>
    c.w.call(ctx, "sheets.append_rows", { fileId: sheet, rows: [{ Name: name, Paid: "no" }] });
  await add(agent, "Total");
  assert.equal((await over()).refuse, undefined, "only the agent changed it");
  await add(c.ctx, "Dana Wolfe");
  await add(agent, "Total again");
  assert.equal((await over()).refuse?.code, "validation.version_conflict");
  c.w.done();
});

test("a waiting file with nothing hidden in it: a folder with it is not handed to an engine, and its earlier version is not brought back", async () => {
  const c = await reviewedIntake();
  await c.w.call(c.ctx, "files.review", { fileId: c.er });
  await c.w.write(c.er, "Patient Elena Rivera. Witness Dana Wolfe.");
  assert.equal((await c.read(c.er)).output.text, "Patient Elena Rivera. MRN 00-4471882.");
  const sub = await c.w.folder(c.root, "Open folder");
  await c.w.call(c.ctx, "files.move", { fileId: c.er, toFolderId: sub });
  const handed = await gate(c.w, "mounts.engine_folders", {}, { folders: [{ folderId: sub, path: "/x" }] });
  assert.deepEqual(handed.output.folders, []);
  const back = await gate(c.w, "files.restore_version", { fileId: c.er, versionId: await c.versionId(c.er, 1) }, {}, AGENT, "before");
  assert.equal(back.refuse?.details.reason, "redacted_earlier_version");
  c.w.done();
});

test("the kept version shows a highlight whose place is no longer known on every same word, not on a wrong one", async () => {
  const c = await reviewedIntake();
  const target = { type: "file", id: c.open };
  await c.w.write(c.open, "A client. Elena Rivera is a client.");
  await c.w.call(c.ctx, "files.marks.add", { target, kind: "highlight", shape: "span", text: "client", occurrence: 1 });
  await c.w.write(c.open, "The client list. A client. Elena Rivera is a client.");
  await hide(c, c.open, "Elena Rivera");
  await c.w.write(c.open, "The client list. A client. Elena Rivera is a client. So is Dana Wolfe.");
  assert.equal((await c.read(c.open)).output.text, "The ==client== list. A ==client==. [REDACTED] is a ==client==.");
  c.w.done();
});
