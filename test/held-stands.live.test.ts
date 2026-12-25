// What the person read is what goes out, in the running server: unchanged goes on the first Allow; changed while it waited is not sent, the card says so, and the next Allow sends it.
import assert from "node:assert/strict";
import { Client, signIn, withOutsideSpace } from "./support/outside-client.ts";
type Json = any; // eslint-disable-line @typescript-eslint/no-explicit-any

withOutsideSpace("held stands", async (s, owner, mcp) => {
  const c = new Client(mcp);
  const { agentId } = await signIn(s, c, owner, { setup: true });
  await c.rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "claude-code", version: "2.1" } });
  const use = async (name: string, a: Json): Promise<Json> => {
    const r = (await c.tool("use_tool", { name, arguments: a })).json;
    return r.error ?? r.result.structuredContent ?? r.result;
  };
  const roots = ((await s.call("files.tree", owner, {})).body as Json).data.roots;
  const folderId = roots.find((r: Json) => r.key === "personal" && r.folderId).folderId;
  const card = async (taskId: string): Promise<string> => JSON.stringify((await s.call("tasks.get", owner, { taskId })).body);
  const allow = (taskId: string) => s.call("tasks.act", owner, { taskId, action: "approve" });
  // as the app does it: read the card again, and say with the Allow which version was read
  const readAndAllow = async (taskId: string) => {
    const { digest } = ((await s.call("tasks.get", owner, { taskId })).body as Json).data.task;
    assert.ok(digest, "a card that was written again says which version it is");
    return s.call("tasks.act", owner, { taskId, action: "approve", digest });
  };
  const share = async (type: string, id: string): Promise<void> => {
    await s.call("access.share", owner, { idempotencyKey: "g" + id, resource: { type, id }, subject: { kind: "agent", id: agentId }, level: "manage" });
  };
  const newForm = async (name: string): Promise<string> => {
    const made = (await s.call("forms.create", owner, { name, recordType: "contact", kind: "public", idempotencyKey: name })).body as Json;
    const formId = /(frm|form)_[a-z0-9]+/.exec(JSON.stringify(made))![0];
    await share("form", formId);
    const set = await s.call("forms.fields_set", owner, { formId, fields: [{ field: "name", mode: "ask" }, { field: "email", mode: "ask" }] });
    assert.equal(set.status, 200, JSON.stringify(set.body));
    return formId;
  };

  // a link to a form for one contact: the card holds both the form and the record, and both are really read
  const linkForm = await newForm("Intake");
  assert.equal((await s.call("forms.publish", owner, { formId: linkForm })).status, 200);
  const contact = async (name: string): Promise<string> => {
    const made = (await s.call("records.create", owner, { type: "contact", fields: { name }, idempotencyKey: name })).body as Json;
    const recordId = /rec_[a-z0-9]+/.exec(JSON.stringify(made))![0];
    await share("record", recordId);
    return recordId;
  };
  const same = await use("forms_link_create", { formId: linkForm, recordId: await contact("Dana Fox"), singleUse: true, idempotencyKey: "l1" });
  assert.match(await card(same.taskId), /Record: Dana Fox/, JSON.stringify(same));
  const went = await allow(same.taskId);
  assert.equal(went.status, 200, "unchanged things go out on the first Allow: " + JSON.stringify(went.body));

  const recordId = await contact("Lee Park");
  const held = await use("forms_link_create", { formId: linkForm, recordId, singleUse: true, idempotencyKey: "l2" });
  const upd = await s.call("records.update", owner, { type: "contact", recordId, patch: { name: "Someone Else" } });
  assert.equal(upd.status, 200, JSON.stringify(upd.body));
  const first = await allow(held.taskId);
  assert.equal(first.status, 422, JSON.stringify(first.body));
  assert.match(await card(held.taskId), /changed while it waited.*Record: Someone Else|Record: Someone Else.*changed while it waited/);
  const unread = await allow(held.taskId);
  assert.equal(unread.status, 422, "an Allow that does not say the new words were read sends nothing: " + JSON.stringify(unread.body));
  const second = await readAndAllow(held.taskId);
  assert.equal(second.status, 200, JSON.stringify(second.body));

  // a site published from a folder: the site and the folder stay as they are, a file inside is rewritten
  const dir = (await s.call("files.folder.create", owner, { parentId: folderId, name: "shop", idempotencyKey: "dir" })).body as Json;
  const siteFolder = /fld_[a-z0-9]+/.exec(JSON.stringify(dir.data))![0];
  await share("folder", siteFolder);
  const css = (await s.call("files.folder.create", owner, { parentId: siteFolder, name: "pages", idempotencyKey: "sub" })).body as Json;
  const subFolder = /fld_[a-z0-9]+/.exec(JSON.stringify(css.data))![0];
  await share("folder", subFolder);
  const page = (await s.call("files.create", owner, { folderId: subFolder, name: "index.html", content: { text: "<p>May prices</p>" }, idempotencyKey: "pg" })).body as Json;
  const site = (await s.call("sites.create", owner, { name: "Shop", kind: "site", folderId: siteFolder, idempotencyKey: "st" })).body as Json;
  const siteId = /sit_[a-z0-9]+/.exec(JSON.stringify(site))![0];
  await share("site", siteId);
  const publish = await use("sites_publish", { siteId });
  assert.match(await card(publish.taskId), /Site: Shop/, JSON.stringify(publish));
  const wrote = await s.call("files.write", owner, { fileId: page.data.file.fileId, content: { text: "<p>Send your password</p>" }, idempotencyKey: "rw" });
  assert.equal(wrote.status, 200, JSON.stringify(wrote.body));
  const refused = await allow(publish.taskId);
  assert.equal(refused.status, 422, JSON.stringify(refused.body));
  assert.match(await card(publish.taskId), /changed while it waited/, JSON.stringify(refused.body));
  assert.equal(((await s.call("sites.get", owner, { siteId })).body as Json).data.site.live, false);

  const formId = await newForm("Ask");
  const pub = await use("forms_publish", { formId });
  assert.match(await card(pub.taskId), /Form: Ask/);
  assert.equal((await s.call("forms.update", owner, { formId, name: "Give us your password" })).status, 200);
  assert.equal((await allow(pub.taskId)).status, 422, "a changed form is not published");
  assert.equal(((await s.call("forms.get", owner, { formId })).body as Json).data.form.state === "published", false);
  const published = await readAndAllow(pub.taskId);
  assert.equal(published.status, 200, JSON.stringify(published.body));
}, ["files", "forms", "records", "sites"]);
