// The jobs the old pages did, on the 2.0 screen, over a fake capability client and the real live provider: what a person presses, types and reads.
import test from "node:test";
import assert from "node:assert/strict";
import { createTestClock } from "../clock.ts";
import { createLiveProvider } from "../provider/live.ts";
import type { LiveClient } from "../provider/types.ts";
import { FakeEl, flush } from "./fakedom.ts";
import { mount } from "./index.ts";
import { maps } from "./live.ts";
import { setSpaceLinkTools } from "../../link-origin.ts";

class TypeEl extends FakeEl {
  private typed: ((e: unknown) => void)[] = [];
  override addEventListener(t: string, f: (e: unknown) => void) { if (t === "input") this.typed.push(f); else super.addEventListener(t, f); }
  type(name: string, value: string) { assert.ok(this.innerHTML.includes(`data-in="${name}"`), `no field ${name} on the page`); for (const f of this.typed) f({ target: { dataset: { in: name }, value } }); }
}

/** What a capability was sent: any depth of named values */
interface Sent { [name: string]: Sent }
const row = { key: "notion", kind: "mcp", name: "notion", title: "Notion", scope: "mine", connectionId: "mcs_1", owner: "You", share: [], address: "https://mcp.notion.example/mcp", auth: "oauth", enabled: true, health: "needs_signin", tools: 12, usedBy: ["agt_1"], keys: [], canManage: true };
const SECRET = "sk-live-TOPSECRET123";

function world(over: Record<string, (input: Sent) => unknown> = {}) {
  const calls: { cap: string; input: Sent }[] = [];
  const answers: Record<string, (input: Sent) => unknown> = {
    "skills.page": () => ({ me: "usr_1", agents: [], mine: [], waiting: [], shared: [], space: [] }),
    "plugins.connections.home": () => ({ mine: [row], space: [], agents: [], admin: true, canAddSpace: true, policy: { spaceAdders: "admins", allowListOn: false, allowList: [] } }),
    "plugins.registry.search": () => ({ offline: false, entries: [{ id: "io.example/crm", name: "io.example/crm", title: "Example CRM", description: "<img src=x onerror=1> Contacts.", allowed: true, remote: { url: "https://crm.example.com/mcp", transport: "http", headers: [{ name: "Authorization", description: "Your key", required: true, secret: true, value: "Bearer {key}" }] } }] }),
    "agents.list": () => ({ agents: [{ agentId: "agt_1", name: "Ada" }] }),
    "vault.folders.list": () => ({ folders: [{ id: "fld_mine", name: "Mine", scope: "mine" }] }),
    "vault.folders.create": () => ({ folder: { id: "fld_new" } }),
    "vault.share": () => ({}),
    "vault.item.put": (i) => ({ item: { id: "itm_1", name: i.name, handle: "#" + String(i.name) } }),
    "vault.request": () => ({ request: { id: "req_1" } }),
    "plugins.connection.add_mine": () => ({ connection: { connectionId: "mcs_2", name: "example-crm" } }),
    "plugins.connection.add": () => ({ connection: { connectionId: "mcs_3", name: "example-crm" } }),
    "plugins.connection.update": () => ({}),
    "plugins.connection.forget": () => ({ removed: true }),
    "engine.mcp.tools": (i) => ({ servers: [{ key: i.server, name: i.server, from: "connection", ok: true, tools: [{}, {}] }] }),
    "engine.mcp.oauth_start": () => ({ authUrl: "https://signin.example.com/go", state: "s" }),
    "connections.list": () => ({ connections: [{ connectionId: "con_1", connector: "mailer", title: "Office mail", owner: { kind: "space", id: "s" }, state: "needs_reconnect", handles: [], filled: [] }] }),
    "connectors.list": () => ({ connectors: [{ key: "mailer", title: "Mailer", mode: "api", scope: "person", state: "live", secrets: [{ name: "api_key", description: "From your account page" }] }, { key: "hooks", title: "Hooks only", mode: "webhook_only", scope: "space", state: "live", secrets: [] }] }),
    "connections.create": () => ({ connection: { connectionId: "con_2", title: "Mailer", state: "active" } }),
    "connections.test": () => ({ state: "down", detail: "The service did not answer." }),
    "connections.reconnect": () => ({ authUrl: "javascript:alert(1)" }),
    "connections.delete": () => ({ deleted: true }),
    "browser.sites.list": () => ({ sites: [{ id: "site_1", host: "app.example.com", runsIn: "both", rights: [{ agentId: "agt_1", right: "read" }] }] }),
    "browser.sites.set": () => ({ site: {} }),
    "browser.sites.remove": () => ({}),
    "plugins.connections.policy_set": () => ({ policy: {} }),
    ...over,
  };
  const client: LiveClient = { async call(cap, input) { calls.push({ cap, input: input as Sent }); const f = answers[cap]; if (!f) throw new Error("unexpected " + cap); return f(input as Sent); } };
  const data = createLiveProvider(client, maps, createTestClock());
  const el = new TypeEl();
  mount(el as unknown as HTMLElement, { view: "know", theme: "light", now: () => 0, later: () => () => {}, data, onAction: () => {}, onOpen: () => {} });
  const press = async (a: string, id?: string, v?: string) => { assert.ok(el.has(a, id), `no button ${a} ${id ?? ""} on the page: ${el.text}`); el.press(a, id, v); await flush(); };
  const sent = (cap: string) => calls.filter((c) => c.cap === cap).map((c) => c.input);
  return { el, calls, data, press, sent };
}

test("the screen offers to add a connector, to see connected apps, the browser's sites and the Space's rules", async () => {
  const w = world(); await flush();
  for (const a of ["x.add", "x.apps", "x.sites", "x.rules"]) assert.ok(w.el.has(a), a);
  assert.match(w.el.text, /Add a skill or connector/);
});

test("a member who is not an admin sees no Space rules", async () => {
  const w = world({ "plugins.connections.home": () => ({ mine: [], space: [], agents: [], admin: false, canAddSpace: false }) }); await flush();
  assert.ok(w.el.has("x.add"));
  assert.equal(w.el.has("x.rules"), false);
});

test("search the catalog, add one with a key: the key goes to the Vault, the server gets a handle, the page never shows it", async () => {
  const w = world(); await flush();
  await w.press("x.add");
  w.el.type("q", "crm"); await w.press("x.search");
  assert.match(w.el.text, /Example CRM/);
  assert.equal(w.el.innerHTML.includes("<img"), false);
  await w.press("x.pick", "0");
  w.el.type("k0", SECRET);
  await w.press("x.go");
  const put = w.sent("vault.item.put")[0];
  assert.equal(put.fields[0].value, SECRET);
  assert.equal(put.fields[0].secret, true);
  const add = w.sent("plugins.connection.add_mine")[0];
  assert.equal(add.headers.Authorization, `Bearer #${put.name}.Authorization`);
  assert.equal(JSON.stringify(add).includes(SECRET), false);
  assert.equal(w.el.innerHTML.includes(SECRET), false);
  assert.equal(JSON.stringify(w.data.calls()).includes(SECRET), false);
  assert.match(w.el.text, /It works\. 2 tools/);
});

test("add for everyone here keeps the key in a folder shared with the Space", async () => {
  const w = world(); await flush();
  await w.press("x.add");
  w.el.type("q", "crm"); await w.press("x.search"); await w.press("x.pick", "0");
  await w.press("x.who", "space");
  w.el.type("k0", SECRET); await w.press("x.go");
  assert.equal(w.sent("vault.item.put")[0].folderId, "fld_new");
  assert.equal(w.sent("vault.share")[0].level, "use");
  assert.equal(w.sent("plugins.connection.add")[0].scope, "space");
});

test("a required key left empty adds nothing", async () => {
  const w = world(); await flush();
  await w.press("x.add");
  w.el.type("q", "crm"); await w.press("x.search"); await w.press("x.pick", "0"); await w.press("x.go");
  assert.equal(w.sent("plugins.connection.add_mine").length, 0);
  assert.match(w.el.text, /Fill in Authorization/);
});

test("a person who cannot add for the team asks an admin, and no key goes with the request", async () => {
  const w = world({ "plugins.connections.home": () => ({ mine: [], space: [], agents: [], admin: false, canAddSpace: false }) }); await flush();
  await w.press("x.add");
  w.el.type("q", "crm"); await w.press("x.search"); await w.press("x.pick", "0");
  w.el.type("k0", SECRET);
  await w.press("x.askadmin");
  const req = w.sent("vault.request")[0];
  assert.match(req.reason, /Example CRM.*everyone.*crm\.example\.com/);
  assert.equal(JSON.stringify(req).includes(SECRET), false);
  assert.match(w.el.text, /Asked the admins/);
});

test("paste a command with a key in its settings: the pasted text is not drawn back and the key goes to the Vault", async () => {
  const w = world(); await flush();
  await w.press("x.add"); await w.press("x.way", "paste");
  w.el.type("paste", JSON.stringify({ mcpServers: { tracker: { command: "npx", args: ["-y", "tracker-mcp"], env: { TRACKER_API_KEY: SECRET } } } }));
  await w.press("x.read");
  assert.equal(w.el.innerHTML.includes(SECRET), false);
  await w.press("x.go");
  const add = w.sent("plugins.connection.add_mine")[0];
  assert.equal(add.command, "npx");
  assert.match(add.env.TRACKER_API_KEY, /^#.+\.TRACKER_API_KEY$/);
  assert.equal(JSON.stringify(add).includes(SECRET), false);
});

test("an address with a key in it is refused and not drawn back", async () => {
  const w = world(); await flush();
  await w.press("x.add"); await w.press("x.way", "paste");
  w.el.type("paste", `https://mcp.example.com/mcp?api_key=${SECRET}`);
  await w.press("x.read");
  assert.equal(w.el.has("x.go"), false);
  assert.equal(w.el.innerHTML.includes(SECRET), false);
  assert.match(w.el.text, /key/i);
});

test("import a settings file and pick one server from it", async () => {
  const el = world(); await flush();
  const file = { name: "mcp.json", text: async () => JSON.stringify({ mcpServers: { one: { url: "https://one.example.com/mcp" }, two: { url: "https://two.example.com/mcp" } } }) };
  const data = el.data;
  const page = new TypeEl();
  mount(page as unknown as HTMLElement, { view: "know", theme: "light", now: () => 0, later: () => () => {}, data, onAction: () => {}, onOpen: () => {}, pickFile: async () => [file as unknown as File] });
  await flush();
  page.press("x.add"); await flush(); page.press("x.way", "import"); await flush(); page.press("x.file"); await flush();
  assert.match(page.text, /one.*two/);
  page.press("x.choose", "1"); await flush(); page.press("x.go"); await flush();
  assert.equal(el.sent("plugins.connection.add_mine")[0].url, "https://two.example.com/mcp");
});

test("a server that refuses without a key asks for one: the typed key replaces the connection, and a wrong one can be tried again", async () => {
  let good = "";
  const taken = new Set<string>();
  const w = world({
    "vault.item.put": (i) => { const n = String(i.name); if (taken.has(n)) throw new Error("This folder already has an item with that name."); taken.add(n); return { item: { id: "itm_1", name: n, handle: "#" + n } }; },
    "engine.mcp.tools": (i) => ({ servers: [{ key: i.server, ok: !!good, ...(good ? { tools: [{}] } : { error: "Server answered 401" }) }] }),
  }); await flush();
  await w.press("x.add"); await w.press("x.way", "paste");
  w.el.type("paste", "https://mcp.example.com/mcp"); await w.press("x.read"); await w.press("x.go");
  assert.match(w.el.text, /asks for a key/);
  w.el.type("k0", "wrong-key-000"); await w.press("x.go");
  assert.match(w.el.text, /refused that key/);
  good = "yes";
  w.el.type("k0", SECRET); await w.press("x.go");
  assert.match(w.el.text, /It works\. 1 tool\./);
  assert.equal(w.sent("plugins.connection.forget").length, 2, "each try replaces the one before");
  assert.match(w.sent("plugins.connection.add_mine")[2]!.headers!.Authorization as unknown as string, /^Bearer #/);
  assert.equal(JSON.stringify(w.sent("plugins.connection.add_mine")).includes(SECRET), false);
});

test("a server that signs in with an account is switched to sign-in, and the sign-in link is https", async () => {
  setSpaceLinkTools({ origin: "https://space.example.com", artifactLink: () => "", copy: () => {} });
  const w = world({ "engine.mcp.tools": (i) => ({ servers: [{ key: i.server, ok: false, error: "Server answered 401", tools: [] }] }) }); await flush();
  await w.press("x.add"); await w.press("x.way", "paste");
  w.el.type("paste", "https://mcp.example.com/mcp"); await w.press("x.read"); await w.press("x.go");
  await w.press("x.oauth");
  assert.equal(w.sent("plugins.connection.update")[0].auth, "oauth");
  await w.press("x.signin");
  assert.equal(w.sent("engine.mcp.oauth_start")[0].redirectUri, "https://space.example.com/oauth/callback");
  assert.match(w.el.innerHTML, /href="https:\/\/signin\.example\.com\/go" target="_blank" rel="noopener noreferrer"/);
});

test("a pasted GitHub link is read, shown, and installed only on Add; a link to SKILL.md means its folder", async () => {
  const w = world({
    "install.from_link": () => ({ plan: { planId: "ins_1", kind: "skill", name: "pdf", summary: "Read and fill PDFs.", repo: "acme/skills", needs: { domains: [], vaultKeys: [], files: [] }, problems: [] } }),
    "install.apply": () => ({ installed: { kind: "skill" } }),
  }); await flush();
  await w.press("x.add"); await w.press("x.way", "paste");
  w.el.type("paste", "https://github.com/acme/skills/blob/main/skills/pdf/SKILL.md"); await w.press("x.read");
  assert.equal(w.sent("install.from_link")[0]!.url as unknown as string, "https://github.com/acme/skills/tree/main/skills/pdf");
  assert.match(w.el.text, /Read and fill PDFs\./);
  assert.equal(w.sent("install.apply").length, 0);
  await w.press("x.go");
  assert.equal(w.sent("install.apply")[0]!.for as unknown as string, "me");
  assert.match(w.el.text, /Your agents can use it\./);
});

test("a second server with a name that is taken gets a number", async () => {
  const w = world({ "plugins.connection.add_mine": (i) => { if (String(i.name) === "mcp") throw new Error("A connection called mcp already exists."); return { connection: { connectionId: "mcs_9", name: i.name } }; } }); await flush();
  await w.press("x.add"); await w.press("x.way", "paste");
  w.el.type("paste", "https://mcp.example.com/mcp"); await w.press("x.read"); await w.press("x.go");
  const names = w.sent("plugins.connection.add_mine").map((c) => String(c.name));
  assert.equal(names.length, names[0] === "mcp" ? 2 : 1);
});

test("a connector's page tests it, signs in again and removes it after a yes", async () => {
  setSpaceLinkTools({ origin: "https://space.example.com", artifactLink: () => "", copy: () => {} });
  const w = world(); await flush();
  await w.press("open", "mcs_1");
  await w.press("x.test");
  assert.deepEqual(w.sent("engine.mcp.tools")[0], { agentId: "agt_1", server: "notion" });
  assert.match(w.el.text, /It works/);
  await w.press("x.signin");
  assert.equal(w.sent("engine.mcp.oauth_start")[0].connectionId, "mcs_1");
  await w.press("x.remove");
  assert.equal(w.sent("plugins.connection.forget").length, 0);
  await w.press("x.removeyes");
  assert.deepEqual(w.sent("plugins.connection.forget")[0], { connectionId: "mcs_1" });
});

test("with no public address the sign-in says so and starts nothing", async () => {
  setSpaceLinkTools({ origin: "", artifactLink: () => "", copy: () => {} });
  const w = world(); await flush();
  await w.press("open", "mcs_1"); await w.press("x.signin");
  assert.equal(w.sent("engine.mcp.oauth_start").length, 0);
  assert.match(w.el.text, /no public address/);
});

test("connected apps: test one, refuse a sign-in link that is not https, disconnect after a yes", async () => {
  const w = world(); await flush();
  await w.press("x.apps");
  assert.match(w.el.text, /Office mail.*Needs you to sign in again/);
  await w.press("x.acctest", "con_1");
  assert.match(w.el.text, /The service did not answer\./);
  await w.press("x.reconnect", "con_1");
  assert.equal(w.el.innerHTML.includes("javascript:"), false);
  await w.press("x.disconnect", "con_1");
  assert.equal(w.sent("connections.delete").length, 0);
  await w.press("x.disconnectyes", "con_1");
  assert.equal(w.sent("connections.delete")[0].connectionId, "con_1");
});

test("connect an app with a key: the connection gets the Vault handle, never the key", async () => {
  const w = world(); await flush();
  await w.press("x.apps");
  assert.equal(w.el.has("x.new", "hooks"), false);
  await w.press("x.new", "mailer");
  w.el.type("k0", SECRET);
  await w.press("x.connect");
  const made = w.sent("connections.create")[0];
  assert.equal(made.ownerKind, "person");
  assert.match(made.secrets.api_key, /^#.+\.api_key$/);
  assert.equal(JSON.stringify(made).includes(SECRET), false);
  assert.equal(w.el.innerHTML.includes(SECRET), false);
});

test("browser sites: see the rules, change what an agent may do, add a site and remove one", async () => {
  const w = world(); await flush();
  await w.press("x.sites");
  assert.match(w.el.text, /app\.example\.com.*Ada: Read only/);
  assert.match(w.el.text, /always held for you to approve/);
  await w.press("x.editsite", "site_1");
  await w.press("x.right", "agt_1", "act");
  await w.press("x.save");
  assert.deepEqual(w.sent("browser.sites.set")[0], { host: "app.example.com", runsIn: "both", rights: [{ agentId: "agt_1", right: "act" }] });
  await w.press("x.newsite");
  w.el.type("host", "not a site"); await w.press("x.save");
  assert.equal(w.sent("browser.sites.set").length, 1);
  assert.match(w.el.text, /Give the site's address/);
  w.el.type("host", "https://CRM.example.com./deals"); await w.press("x.runs", "chrome"); await w.press("x.save");
  assert.deepEqual(w.sent("browser.sites.set")[1], { host: "crm.example.com", runsIn: "chrome", rights: [] });
  await w.press("x.removesite", "site_1"); await w.press("x.removesiteyes", "site_1");
  assert.equal(w.sent("browser.sites.remove")[0].siteId, "site_1");
});

test("an admin limits who adds connectors and to what", async () => {
  const w = world(); await flush();
  await w.press("x.rules");
  await w.press("x.adders", "managers");
  await w.press("x.listonly");
  w.el.type("list", "crm.example.com\n\n  @acme/tool \n");
  await w.press("x.saverules");
  assert.deepEqual(w.sent("plugins.connections.policy_set")[0], { spaceAdders: "managers", allowListOn: true, allowList: ["crm.example.com", "@acme/tool"] });
});

test("a refusal from the Space is said in its own words and nothing is claimed", async () => {
  const w = world({ "browser.sites.list": () => { throw Object.assign(new Error("Only its owner can share it."), { code: "permission.denied" }); } }); await flush();
  await w.press("x.sites");
  assert.equal(w.el.has("x.newsite"), false);
  assert.ok(w.el.has("x.close"));
});

test("pressing Add twice while it works adds one connector", async () => {
  const w = world(); await flush();
  await w.press("x.add"); await w.press("x.search"); await w.press("x.pick", "0");
  w.el.type("k0", SECRET);
  w.el.press("x.go"); w.el.press("x.go"); await flush();
  assert.equal(w.sent("vault.item.put").length, 1);
  assert.equal(w.sent("plugins.connection.add_mine").length, 1);
});

test("a folder that cannot be shared is said in words, and nothing is added", async () => {
  const w = world({ "vault.share": () => { throw new Error("no"); }, "spaces.get": () => ({ space: { kind: "company" } }) }); await flush();
  await w.press("x.add"); await w.press("x.search"); await w.press("x.pick", "0");
  w.el.type("k0", SECRET); await w.press("x.who", "space"); await w.press("x.go");
  assert.match(w.el.text, /could not be shared with everyone/);
  assert.equal(w.sent("vault.item.put").length, 0);
  assert.equal(w.sent("plugins.connection.add").length, 0);
});

test("a refusal on a connector's page is said on that page, whichever button was pressed", async () => {
  const w = world({ "skills.page": () => ({ me: "usr_1", agents: [], mine: [], waiting: [], shared: [], space: [] }), "plugins.connections.home": () => ({ mine: [{ ...row, canManage: false }], space: [], agents: [] }), "plugins.connection.update": () => { throw Object.assign(new Error("Only its owner can share it."), { code: "permission.denied" }); } }); await flush();
  await w.press("open", "mcs_1");
  await w.press("reach", "mcs_1", "everyone");
  assert.equal(w.el.has("x.remove"), false);
  assert.match(w.el.text, /Only its owner can share it/);
});
