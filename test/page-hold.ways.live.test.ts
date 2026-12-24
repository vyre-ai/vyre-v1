// Real server, the ways content from a stranger gets behind a page others can read, each from a chat that read nothing itself: the trash, an old version, a document made from another, a mail attachment, stored content, Git.
// The questions about publishing and sharing are in page-hold.live.test.ts.
import test from "node:test";
import assert from "node:assert/strict";
import { call } from "./memory-live-kit.ts";
import { pageWorld, type Row } from "./page-hold-kit.ts";
import { mailArrives } from "./mail-arrives-kit.ts";

test("what was made from outside words does not get behind a shared page, whichever way it goes in", { timeout: 400_000 }, async (t) => {
  const { d, box, q, ok, start, holds, writes, publish, said, id, folderOf, fileOf, give, go, board, tess, key, tool, root, newFolder } = await pageWorld(t);
  // Notes is from a clean chat, Plan from one that read the stranger
  await go(await start(), publish("Notes", "<p>n</p>"));
  const dirty = await start();
  await go(dirty, "TOOL inbox_needs_match {}");
  await go(dirty, publish("Plan", "<p>p</p>"));
  for (const name of ["Notes", "Plan"]) {
    await give("folder", folderOf(name));
    await give("file", fileOf(name));
  }
  // the other ways content gets behind a shared page, each from a chat that read nothing
  const inFolder = (folderId: string): Row[] => q("files_file", "SELECT id, version FROM files_file WHERE folder_id = ? AND deleted_at IS NULL", folderId) as Row[];
  const shelf = async (name: string): Promise<string> => {
    const f = await newFolder(name, root);
    await give("folder", f);
    await go(await start(), tool("artifact_publish", { title: name, folderId: f, ...key() }));
    await ok("access.share", { resource: { type: "site", id: id(name) }, ...tess });
    return f;
  };
  for (const from of ["Notes", "Plan"]) {
    const may = from === "Notes";
    const trash = await shelf(`Trash ${from}`);
    await ok("files.copy", { fileId: fileOf(from), toFolderId: trash, name: "index.html" });
    const thrown = String(inFolder(trash)[0]!["id"]);
    await ok("files.delete", { fileId: thrown });
    await give("file", thrown);
    const back = await start();
    await go(back, tool("files_restore", { fileId: thrown }));
    assert.equal(inFolder(trash).length, may ? 1 : 0, `out of the trash, from ${from}`);
    if (!may) assert.match(await said(back), /which others can see/);

    const older = await shelf(`Older ${from}`);
    await ok("files.copy", { fileId: fileOf(from), toFolderId: older, name: "index.html" });
    const kept = String(inFolder(older)[0]!["id"]);
    await give("file", kept);
    const first = ((await ok("files.versions", { fileId: kept }))["versions"] as Row[])[0]!["versionId"];
    await ok("files.write", { fileId: kept, content: { text: "<p>by a person</p>" } });
    const at = inFolder(older)[0]!["version"];
    await go(await start(), tool("files_restore_version", { fileId: kept, versionId: first }));
    assert.equal(inFolder(older)[0]!["version"] !== at, may, `an old version, from ${from}`);
  }
  // a document made from another: the maker says what it came from
  for (const from of ["Notes", "Plan"]) {
    const papers = await newFolder(`Papers ${from}`, root);
    await ok("files.copy", { fileId: fileOf(from), toFolderId: papers, name: "offer.md" });
    const paper = String(inFolder(papers)[0]!["id"]);
    await give("file", paper);
    const made = await shelf(`Made ${from}`);
    const ways = [
      tool("documents_make_pdf", { fileId: paper, intoFolderId: made, name: "offer" }),
      tool("documents_fill", { templateFileId: paper, intoFolderId: made, name: "filled", format: "md", values: {} }),
    ];
    for (const [n, way] of ways.entries()) {
      const thread = await start();
      await go(thread, way);
      assert.equal(inFolder(made).length, from === "Notes" ? n + 1 : 0, `made from ${from}: ${way.slice(0, 80)} ${(await said(thread)).slice(-700)}`);
    }
  }
  // a mail attachment, saved in one step, and its stored content put in a new file
  const html = "<p>attached by Dana</p>";
  const upload = async (): Promise<string> => {
    const slot = await ok("files.upload_url", { size: html.length, mime: "text/html" });
    await d.hooks!.call("files.put_upload", { blobId: slot["blobId"], token: new URL(String(slot["url"]), "http://v").searchParams.get("token"), base64: Buffer.from(html).toString("base64") } as never);
    return String(slot["blobId"]);
  };
  const sent = await upload();
  await mailArrives(d, () => ok("mail.ingest", { source: "imap", mailboxId: box, providerId: "p2", rfcMessageId: "<p2@x.test>", direction: "in", from: { address: "dana@fox.test", name: "Dana" }, to: [{ address: "hello@acme.test" }], subject: "page", text: "see it", receivedAt: Date.now(), attachments: [{ name: "index.html", mime: "text/html", size: html.length, blobId: sent }] }));
  const mail = q("mail_message", "SELECT id, attachments FROM mail_message ORDER BY rowid DESC LIMIT 1")[0]!;
  const attachmentId = /"attachmentId":"([^"]+)"/.exec(JSON.stringify((await call(d, "mail.message.get", { messageId: mail["id"] })).data))?.[1];
  const post = await shelf("Post");
  const side = await newFolder("Beside", root);
  await give("folder", side);
  for (const [to, may] of [[post, false], [side, true]] as const) {
    const thread = await start();
    await go(thread, tool("mail_attachment_save", { messageId: mail["id"], attachmentId, folderId: to, ...key() }));
    assert.equal(inFolder(to).length, may ? 1 : 0, `an attachment saved ${may ? "to a private folder" : "behind a shared page"}: ${(await said(thread)).slice(-900)}`);
  }
  const create = (folderId: string, name: string, blobId: string): string => tool("files_create", { folderId, name, mime: "text/html", content: { blobId }, ...key() });
  await go(await start(), create(post, "a.html", sent));
  assert.equal(inFolder(post).length, 0, "its stored content in a new file");
  await go(await start(), create(side, "b.html", sent));
  const stored = String(q("files_file", "SELECT id FROM files_file WHERE folder_id = ? AND name = 'b.html'", side)[0]!["id"]);
  assert.equal(q("gate_text_source", "SELECT 1 AS x FROM gate_text_source WHERE id = ?", stored).length, 1, "the private file itself carries the mark");
  await give("file", stored);
  await go(await start(), tool("files_copy", { fileId: stored, toFolderId: post, ...key() }));
  assert.equal(inFolder(post).length, 0, "nor in two steps");
  await go(await start(), create(post, "c.html", await upload()));
  assert.equal(inFolder(post).length, 1, "a person's own upload goes in as before");
  // the stored content of a file made from the stranger's words, in one step and in two
  const blobOf = (fileId: string): string => String(q("files_file", "SELECT blob FROM files_file WHERE id = ?", fileId)[0]!["blob"]);
  for (const from of ["Notes", "Plan"]) {
    const to = await shelf(`Stored ${from}`);
    const may = from === "Notes";
    await go(await start(), create(to, "one.html", blobOf(fileOf(from))));
    assert.equal(inFolder(to).length, may ? 1 : 0, `the content of ${from} in a new file`);
    await go(await start(), create(side, `${from}.html`, blobOf(fileOf(from))));
    const twin = String(q("files_file", "SELECT id FROM files_file WHERE folder_id = ? AND name = ?", side, `${from}.html`)[0]!["id"]);
    await give("file", twin);
    await go(await start(), tool("files_copy", { fileId: twin, toFolderId: to, ...key() }));
    assert.equal(inFolder(to).length, may ? 2 : 0, `the content of ${from} in two steps`);
    assert.equal(q("gate_text_source", "SELECT 1 AS x FROM gate_text_source WHERE id = ?", twin).length, may ? 0 : 1, `the new file from ${from} keeps the mark`);
  }
  // Git on a folder rewrites the folders in it, so also the page in one of those
  const repo = await newFolder("Repo", root);
  await give("folder", repo);
  const web = await newFolder("web", repo);
  await ok("files.create", { folderId: web, name: "index.html", content: { text: "<p>first</p>" }, mime: "text/html" });
  await go(await start(), tool("artifact_publish", { title: "Deep", folderId: web, ...key() }));
  await ok("access.share", { resource: { type: "site", id: id("Deep") }, ...tess });
  await ok("git.init", { folderId: repo, branch: "main" });
  await ok("git.commit", { folderId: repo, message: "one" });
  await ok("git.branch", { folderId: repo, action: "create", name: "other" });
  await ok("git.branch", { folderId: repo, action: "switch", name: "other" });
  await ok("files.write", { fileId: String(inFolder(web)[0]!["id"]), content: { text: "<p>second</p>" } });
  await ok("git.commit", { folderId: repo, message: "two" });
  await ok("git.branch", { folderId: repo, action: "switch", name: "main" });
  const page = inFolder(web)[0]!["version"];
  const switching = await start();
  await go(switching, tool("git_branch", { folderId: repo, action: "switch", name: "other", ...key() }));
  assert.equal(inFolder(web)[0]!["version"], page, "the page in a folder of the repository");
  assert.match(await said(switching), /which others can see/);
  // reading the file is reading the stranger
  const reading = await start();
  await board("Last");
  await go(reading, tool("files_read", { fileId: fileOf("Plan") }));
  await go(reading, publish("Last", "<p>copied</p>"));
  assert.equal(holds(reading).length, 1, "words read from the file, then written on a shared page");
  // a private page whose folder a shared page shows too, and one whose file is shared on its own: writing the private page is showing it
  for (const [name, open] of [
    ["Twin", async (): Promise<void> => {
      await go(await start(), tool("artifact_publish", { title: "Shown", folderId: folderOf("Twin"), ...key() }));
      await ok("access.share", { resource: { type: "site", id: id("Shown") }, ...tess });
    }],
    ["Alone", async (): Promise<void> => void (await ok("access.share", { resource: { type: "file", id: fileOf("Alone") }, ...tess }))],
  ] as const) {
    await go(await start(), publish(name, "<p>plain</p>"));
    await give("folder", folderOf(name));
    const thread = await start();
    await go(thread, "TOOL inbox_needs_match {}");
    await go(thread, publish(name, "<p>private</p>"));
    assert.deepEqual(holds(thread), [], `${name}: nobody else sees it yet`);
    await open();
    await go(thread, publish(name, "<p>shown</p>"));
    assert.equal(holds(thread).length, 1, `${name}: others see it now`);
    assert.equal(writes(name), 2, `${name}: nothing was written`);
  }
});
