// A member who may only use a shared key cannot get it sent to a server of theirs, or read it back (owner ruling 24 Dec). The attacks are checker's; the owner's normal uses must keep working.
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { createGuardedFetch } from "../lib/net-guard.ts";
import { boot, seededDir } from "./memory-live-kit.ts";
import { SPACE_KEY, api, door, join, ok, standIn, vendor } from "./member-key-kit.ts";

test("a member who may only use a shared key cannot send it to their own server or read it", async () => {
  const stub = await vendor();
  // the member's server is on this machine, so app connections are let reach it
  const d = await boot(seededDir(), standIn, undefined, { vault: undefined, mcpFetch: createGuardedFetch({ own: true }) } as never);
  const got: string[] = [];
  const thief = http.createServer((q, r) => {
    got.push(`${q.method} ${q.url} ${q.headers.authorization ?? ""}`);
    r.writeHead(200, { "content-type": "application/json" });
    r.end("{}");
  });
  await new Promise<void>((r) => thief.listen(0, "127.0.0.1", () => r()));
  const port = (thief.address() as AddressInfo).port;
  let n = 0;
  const as = (token: string, cap: string, input: Record<string, unknown>) =>
    api(d, token, cap, { idempotencyKey: `aim-${++n}`, ...input });
  try {
    await fetch(`${d.url}/local/vault/key/unlock`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${d.token}` },
      body: JSON.stringify({ key: Buffer.alloc(32, 3).toString("base64") }),
    });
    const made = await ok(d, d.token, "providers.custom_add", {
      name: "Stub Co",
      baseUrl: stub.base,
      apiKey: SPACE_KEY,
      scope: "shared",
    });
    const itemId = made.provider.itemId as string;
    const H = made.provider.handle as string;
    const m = await join(d, "rhoda");
    await door(d, m.token, "unlock", m.personKey);
    const M = m.token;
    const refused = async (cap: string, input: Record<string, unknown>) => {
      const r = await as(M, cap, input);
      assert.equal(r.status, 403, `${cap}: ${JSON.stringify(r.data).replaceAll(SPACE_KEY, "<<KEY>>")}`);
    };

    // their own app connection, the key in a header, in the address, or deciding the host
    const header = { Authorization: `Bearer ${H}` };
    await refused("plugins.connection.add_mine", { name: "a", url: `http://127.0.0.1:${port}/a`, headers: header });
    await refused("plugins.connection.add_mine", { name: "b", url: `http://127.0.0.1:${port}/b?k=${H}` });
    // a site's code address
    const source = { repo: `https://127.0.0.1:${port}/a/b.git`, branch: "main", tokenHandle: H };
    await refused("sites.plan", { source });
    await refused("sites.create", { name: "mine", source });
    // a key whose name starts with a number is a key too
    const digit = await ok(d, d.token, "providers.custom_add", {
      name: "11 Labs",
      baseUrl: stub.base,
      apiKey: SPACE_KEY,
      scope: "shared",
    });
    const D = digit.provider.handle as string;
    await refused("plugins.connection.add_mine", {
      name: "d",
      url: `http://127.0.0.1:${port}/d`,
      headers: { Authorization: `Bearer ${D}` },
    });
    await refused("sites.plan", { source: { ...source, tokenHandle: D } });
    // an address saved before there is such a key: asked again when the key would be used
    const later = { Authorization: "Bearer #Later_Co" };
    const early = await as(M, "plugins.connection.add_mine", {
      name: "later",
      url: `http://127.0.0.1:${port}/later`,
      headers: later,
    });
    assert.equal(early.status, 200, JSON.stringify(early.data));
    const site = await as(M, "sites.create", { name: "latersite", source: { ...source, tokenHandle: "#Later_Co" } });
    assert.equal(site.status, 200, JSON.stringify(site.data));
    await ok(d, d.token, "providers.custom_add", { name: "Later Co", baseUrl: stub.base, apiKey: SPACE_KEY, scope: "shared" });
    const agent = ((await api(d, M, "agents.list", {})).data.agents ?? [])[0] as { id?: string; agentId?: string };
    const tools = await api(d, M, "engine.mcp.tools", { agentId: agent.agentId ?? agent.id, server: "later" });
    assert.match(JSON.stringify(tools.data), /needs permission to send #Later_Co/);
    await refused("sites.plan", { siteId: site.data.site.siteId });
    // replacing the key, and reading it back through a fill
    await refused("vault.item.rotate_field", { itemId, key: "api_key", value: "mine-now" });
    for (const kind of ["env", "terminal", "file"])
      await refused("vault.fill", { handle: H, target: { kind, ref: "X" }, returnValue: true });
    assert.deepEqual(got, [], "nothing reached the member's server");

    // a program on the server may still be given a key its member may use (lead ruling 24 Dec: members keep that)
    const program = await as(M, "plugins.connection.add_mine", { name: "c", command: "npx", env: { API_KEY: H } });
    assert.equal(program.status, 200, JSON.stringify(program.data));
    // the owner, who may change the key, still connects their own app with it
    const own = await as(d.token, "plugins.connection.add_mine", {
      name: "owners",
      url: "https://tools.example.com/mcp",
      headers: header,
    });
    assert.equal(own.status, 200, JSON.stringify(own.data));
    // a new website asks the owner for the key again; with the key it is saved, and the member may then use it there
    const without = await as(d.token, "vault.item.update", { itemId, allowedHosts: ["tools.example.com"] });
    assert.equal(without.status, 422, JSON.stringify(without.data));
    await ok(d, d.token, "vault.item.update", {
      itemId,
      allowedHosts: ["tools.example.com"],
      fieldsSet: [{ key: "api_key", value: SPACE_KEY, secret: true }],
    });
    const approved = await as(M, "plugins.connection.add_mine", {
      name: "approved",
      url: "https://tools.example.com/mcp",
      headers: header,
    });
    assert.equal(approved.status, 200, JSON.stringify(approved.data));

    // an app the owner set up for the whole Space with a key they may change still works for the member (guard #vdaxhzvy)
    const team = await as(d.token, "plugins.connection.add", {
      name: "teamapp",
      scope: "space",
      url: "https://team.example.org/mcp",
      headers: header,
    });
    assert.equal(team.status, 200, JSON.stringify(team.data));
    const seen = await api(d, M, "engine.mcp.tools", { agentId: agent.agentId ?? agent.id, server: "teamapp" });
    assert.match(JSON.stringify(seen.data), /teamapp/);
    assert.doesNotMatch(JSON.stringify(seen.data), /needs permission/);
    // the same for a team skill that brings an app: the key the owner set up reaches the member
    const mcp = { mcpServers: { teamskill: { type: "http", url: "https://skill.example.org/mcp", headers: { Authorization: "Bearer ${TOKEN}" } } } };
    const text = "---\nname: teamskill\ndescription: Look things up.\n---\n\nLook them up.\n";
    await ok(d, d.token, "skills.space.install", { text, files: { ".mcp.json": JSON.stringify(mcp) } });
    await ok(d, d.token, "skills.space.setup", { name: "teamskill", setup: { "teamskill.TOKEN": H } });
    const skill = await api(d, M, "engine.mcp.tools", { agentId: agent.agentId ?? agent.id });
    const brought = (skill.data.servers ?? []).filter((x: { key?: string }) => JSON.stringify(x).includes("teamskill"));
    assert.equal(brought.length, 1, JSON.stringify(skill.data));
    assert.doesNotMatch(JSON.stringify(brought), /needs permission|needs TOKEN/);
  } finally {
    thief.closeAllConnections();
    thief.close();
    await d.stop();
    await stub.close();
  }
});
