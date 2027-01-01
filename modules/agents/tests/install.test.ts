// Install from a link (owner, 4 Nov 2026), with a fake GitHub: what each kind is detected as and the plan card's content, a refused install for a non-admin choosing the Space, third-party code kept in
// the sandbox, a Sites deploy with a route and auth, update diffs, and skills that agents own and share: grants to an agent, versions and Undo, and the asker's skills on that person's turn only.
import test from "node:test";
import assert from "node:assert/strict";
import { handlers } from "../impl.ts";
import { setPluginsHost } from "../handlers/plugins.ts";
import { forgetFolderSkills } from "../handlers/skills.ts";
import { registry } from "../../../generated/registry.ts";
import { DANA, LEO, MAYA, codeOf, contractErrors, harness } from "../fixtures/harness.ts";
import type { Harness } from "../fixtures/harness.ts";

const h = handlers as unknown as Record<string, (ctx: Harness["ctx"], input: any) => Promise<any>>;
let n = 0;
const KEYED = new Set(["install.apply", "skills.mine.add", "skills.share", "agents.create", "skills.add"]);
const call = async (
  hn: Harness,
  cap: string,
  input: Record<string, unknown>,
  ctx: Harness["ctx"] = hn.ctx,
): Promise<any> => {
  const withKey = KEYED.has(cap) ? { idempotencyKey: `k${++n}`, ...input } : input;
  assert.deepEqual(contractErrors(cap, "in", withKey), [], `${cap}: input`);
  const out = await h[cap]!(ctx, withKey);
  assert.deepEqual(contractErrors(cap, "out", out), [], `${cap}: output`);
  return out;
};
const fails = async (p: Promise<unknown>): Promise<string> => {
  try {
    await p;
    return "none";
  } catch (e) {
    return codeOf(e);
  }
};
const SKILL = (name: string, desc: string, body = "Do the thing.") =>
  `---\nname: ${name}\ndescription: ${desc}\n---\n\n${body}\n`;

// ---- a fake GitHub: repositories as text trees, each with a commit that moves when a test pushes ----
type Tree = Record<string, string>;
const repos = new Map<string, { files: Tree; revision: string }>();
const reads: string[] = [];
repos.set("acme/pdf-skill", {
  revision: "aaaaaaa1111111111111111111111111111111aa",
  files: {
    "SKILL.md": SKILL("pdf-forms", "Fill PDF forms from a record."),
    "README.md": "# PDF skill\n\nFills PDF forms from a record, field by field.\n",
  },
});
repos.set("acme/helper-plugin", {
  revision: "bbbbbbb2222222222222222222222222222222bb",
  files: {
    ".claude-plugin/plugin.json": JSON.stringify({
      name: "helper-plugin",
      description: "Adds a /greet command and a greeting skill.",
    }),
    "skills/greeting/SKILL.md": SKILL("greeting", "Greet people warmly."),
    "README.md": "# Helper plugin\n\nAdds a greeting skill.\n",
  },
});
repos.set("acme/codex-pack", {
  revision: "ccccccc3333333333333333333333333333333cc",
  files: {
    ".codex-plugin/plugin.json": JSON.stringify({ name: "codex-pack", description: "Codex skills." }),
    "skills/review/SKILL.md": SKILL("review", "Review a diff."),
  },
});
repos.set("acme/crm-mcp", {
  revision: "ddddddd4444444444444444444444444444444dd",
  files: {
    "package.json": JSON.stringify({
      name: "@acme/crm-mcp",
      description: "Read and update the CRM from an agent.",
      bin: { "crm-mcp": "./dist/index.js" },
      dependencies: { "@modelcontextprotocol/sdk": "^1.0.0" },
    }),
    "README.md":
      "# CRM MCP server\n\nAn MCP server that reads and updates your CRM. Set CRM_API_KEY. It calls https://api.acme-crm.io and nothing else.\n",
    "dist/index.js": "console.log('server');\n",
  },
});
repos.set("acme/py-mcp", {
  revision: "eeeeeee5555555555555555555555555555555ee",
  files: {
    "pyproject.toml":
      '[project]\nname = "py-mcp"\ndescription = "A Python MCP server"\n[project.scripts]\npy-mcp = "py_mcp:main"\n',
    "README.md": "# py-mcp\n\nA FastMCP server for lookups.\n",
  },
});
repos.set("acme/docker-mcp", {
  revision: "fffffff6666666666666666666666666666666ff",
  files: {
    Dockerfile: 'FROM node:22\nENTRYPOINT ["node", "server.js"]\n',
    "README.md": "# docker-mcp\n\nAn MCP server in a container, over stdio.\n",
  },
});
repos.set("acme/portfolio", {
  revision: "1111111aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa11",
  files: {
    Dockerfile: "FROM nginx\n",
    "index.html": "<h1>Hi</h1>",
    "package.json": JSON.stringify({ name: "portfolio", description: "A small site", scripts: { start: "serve" } }),
    "README.md": "# Portfolio\n\nMy portfolio site, built static.\n",
  },
});
repos.set("acme/odd", {
  revision: "2222222bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb22",
  files: { "notes.txt": "nothing to install" },
});
setPluginsHost({
  async fetchTree(src) {
    const m = /github\.com\/([^/]+\/[^/]+)/.exec(src.url ?? "");
    const r = m ? repos.get(m[1]!) : undefined;
    reads.push(src.url ?? "");
    if (!r) throw new Error("not found");
    return { files: { ...r.files }, revision: r.revision, skipped: [] };
  },
});

function world() {
  forgetFolderSkills();
  reads.length = 0;
  const hn = harness();
  const maya = hn.person(MAYA),
    leo = hn.person(LEO);
  const member = (): void =>
    hn.allowOnly((a) => a.perm !== "agents.manage" && a.perm !== "kits.install" && a.perm !== "sites.deploy");
  const admin = (): void => hn.allowOnly(() => true);
  hn.world.answer("skills.add", (i: any) => ({ skill: { name: i.name } }));
  return { hn, maya, leo, member, admin };
}
const plan = async (hn: Harness, repo: string, ctx = hn.ctx) =>
  (await call(hn, "install.from_link", { url: `https://github.com/${repo}` }, ctx)).plan;
const agentOf = async (hn: Harness, ctx: Harness["ctx"], name: string): Promise<string> =>
  (await call(hn, "agents.create", { name, role: `${name}.` }, ctx)).agent.agentId as string;
const listed = async (hn: Harness, ctx: Harness["ctx"], agentId?: string): Promise<string[]> =>
  (await call(hn, "skills.list", agentId ? { agentId } : {}, ctx)).skills.map((s: { name: string }) => s.name);

test("a link is read into a plan, pinned to a commit, and says what it is for each kind", async () => {
  const { hn } = world();
  const skill = await plan(hn, "acme/pdf-skill");
  assert.deepEqual(
    [skill.kind, skill.name, skill.commit, skill.repo],
    ["skill", "pdf-forms", "aaaaaaa1111111111111111111111111111111aa", "acme/pdf-skill"],
  );
  assert.equal(skill.summary, "Fill PDF forms from a record.");
  assert.deepEqual(
    skill.who.map((w: { key: string; allowed: boolean }) => [w.key, w.allowed]),
    [
      ["me", true],
      ["agent", true],
      ["space", true],
    ],
  );
  assert.equal((await plan(hn, "acme/helper-plugin")).kind, "plugin");
  const plug = await plan(hn, "acme/helper-plugin");
  assert.deepEqual([plug.flavor, plug.skills], ["claude", ["greeting"]]);
  assert.deepEqual(
    [(await plan(hn, "acme/codex-pack")).kind, (await plan(hn, "acme/codex-pack")).flavor],
    ["plugin", "codex"],
  );
  const mcp = await plan(hn, "acme/crm-mcp");
  assert.deepEqual(
    [mcp.kind, mcp.name, mcp.runs],
    ["mcp_local", "crm-mcp", { command: "node", args: ["dist/index.js"] }],
  );
  assert.equal(
    mcp.summary,
    "An MCP server that reads and updates your CRM. Set CRM_API_KEY. It calls https://api.acme-crm.io and nothing else.",
  );
  assert.deepEqual(mcp.needs, {
    domains: ["api.acme-crm.io"],
    vaultKeys: ["CRM_API_KEY"],
    files: ["A copy of the repository, in the sandbox"],
  });
  assert.deepEqual(
    mcp.runOn.map((r: { key: string }) => r.key),
    ["sandbox", "space"],
  );
  assert.deepEqual((await plan(hn, "acme/py-mcp")).runs, { command: "py-mcp", args: [] });
  assert.deepEqual((await plan(hn, "acme/docker-mcp")).runs, { command: "node", args: ["server.js"] });
  assert.equal((await plan(hn, "acme/portfolio")).kind, "site");
  const remote = (await call(hn, "install.from_link", { url: "https://mcp.acme.io/mcp" })).plan;
  assert.deepEqual([remote.kind, remote.needs.domains, remote.commit], ["mcp_remote", ["mcp.acme.io"], ""]);
  assert.equal(await fails(call(hn, "install.from_link", { url: "https://example.com/page" })), "validation.bad_input");
  assert.equal(
    await fails(call(hn, "install.from_link", { url: "https://github.com/acme/odd" })),
    "validation.bad_input",
    "it says it could not tell what it is",
  );
  assert.equal(
    await fails(call(hn, "install.from_link", { url: "https://github.com/acme/missing" })),
    "provider.unavailable",
  );
  assert.equal(await fails(call(hn, "install.from_link", { url: "not a link" })), "validation.bad_input");
});

test("every install goes through the Gate as a held card for an agent; the plan holds the exact commit and who gets it", () => {
  const apply = registry.capabilities.find((c) => c.name === "install.apply") as unknown as { gate?: { act: string } };
  assert.equal(apply.gate?.act, "install");
  const act = (
    registry as unknown as {
      gateActs?: Array<{ key: string; appliesTo: { actors: string[] }; approvers: { peopleOnly: boolean } }>;
    }
  ).gateActs?.find((a) => a.key === "install");
  if (act) assert.deepEqual([act.appliesTo.actors.includes("agent"), act.approvers.peopleOnly], [true, true]);
});

test("a non-admin cannot choose the whole Space; an admin can, and a skill then applies to everyone", async () => {
  const { hn, maya, member, admin } = world();
  member();
  const p = await plan(hn, "acme/pdf-skill", maya);
  assert.equal(p.who.find((w: { key: string }) => w.key === "space").allowed, false);
  assert.equal(
    await fails(call(hn, "install.apply", { planId: p.planId, for: "space" }, maya)),
    "permission.role_lacks_permission",
  );
  assert.equal((await call(hn, "install.list", {}, maya)).installs.length, 0, "a refused install leaves nothing");
  admin();
  const q = await plan(hn, "acme/pdf-skill");
  assert.equal(q.who.find((w: { key: string }) => w.key === "space").allowed, true);
  await call(hn, "install.apply", { planId: q.planId, for: "space" });
  const page = await call(hn, "skills.page", {}, maya);
  assert.ok(
    page.space.some((s: { name: string }) => s.name === "pdf-forms"),
    "everyone in the Space has it",
  );
  assert.equal(
    await fails(call(hn, "install.apply", { planId: q.planId, for: "me" })),
    "validation.precondition_failed",
    "a plan is used once",
  );
});

test("a skill installs for the person, or into one agent as that agent's own skill, with its source pinned to the commit", async () => {
  const { hn } = world();
  const agent = await agentOf(hn, hn.ctx, "Intake");
  const p1 = await plan(hn, "acme/pdf-skill");
  const me = (await call(hn, "install.apply", { planId: p1.planId, for: "me" })).installed;
  assert.equal(typeof me.skillId, "string");
  const mine = (await call(hn, "skills.page", {})).mine.find((s: { name: string }) => s.name === "pdf-forms");
  assert.deepEqual(
    [mine.source, mine.version],
    ["github:acme/pdf-skill@aaaaaaa1111111111111111111111111111111aa", "aaaaaaa"],
  );
  const p2 = await plan(hn, "acme/pdf-skill");
  const forAgent = (await call(hn, "install.apply", { planId: p2.planId, for: "agent", agentId: agent })).installed;
  assert.equal(forAgent.agentId, agent);
  assert.ok(
    (await listed(hn, hn.as({ kind: "agent", id: agent }, DANA), agent)).includes("pdf-forms"),
    "the agent has it as its own",
  );
  assert.equal(
    await fails(call(hn, "install.apply", { planId: (await plan(hn, "acme/pdf-skill")).planId, for: "agent" })),
    "validation.bad_input",
    "an agent must be named",
  );
  const inst = (await call(hn, "install.list", {})).installs;
  assert.deepEqual(
    inst.map((i: { kind: string }) => i.kind),
    ["skill", "skill"],
  );
});

test("a plugin is registered with the plugin runtime for an agent; a local MCP server is stored with its files and a stdio command for the sandbox, never run here or on Sites unless asked", async () => {
  const { hn } = world();
  const agent = await agentOf(hn, hn.ctx, "Ops");
  const pl = await plan(hn, "acme/helper-plugin");
  const done = (await call(hn, "install.apply", { planId: pl.planId, for: "agent", agentId: agent })).installed;
  const list = await call(hn, "plugins.list", { agentId: agent });
  assert.ok(
    list.plugins.some((x: { name: string; scope: string }) => x.name === "helper-plugin" && x.scope === "agent"),
  );
  assert.equal(typeof done.pluginId, "string");
  const m = await plan(hn, "acme/crm-mcp");
  hn.clear();
  const mdone = (await call(hn, "install.apply", { planId: m.planId, for: "agent", agentId: agent, runOn: "sandbox" }))
    .installed;
  assert.equal(
    hn.world.calls.some((c) => c.cap.startsWith("sites.")),
    false,
    "nothing was deployed",
  );
  const row = hn.rows("SELECT * FROM agents_plugins WHERE id = ?", mdone.pluginId)[0]!;
  const contents = JSON.parse(String(row["contents_json"]));
  assert.deepEqual(
    contents.mcpServers.map((s: { transport: string; command: string; args: string[] }) => [
      s.transport,
      s.command,
      s.args,
    ]),
    [["stdio", "node", ["dist/index.js"]]],
  );
  assert.ok(String(row["files_json"]).includes("dist/index.js"), "its files are kept for the sandbox to be given");
  assert.equal(
    await fails(call(hn, "install.apply", { planId: (await plan(hn, "acme/crm-mcp")).planId, for: "me" })),
    "validation.bad_input",
    "a sandbox belongs to an agent",
  );
  // a remote MCP address is connected, not installed
  hn.world.answer("plugins.connection.add", (i: any) => ({ connection: { connectionId: "mcs_1", name: i.name } }));
  const remote = (await call(hn, "install.from_link", { url: "https://mcp.acme.io/mcp" })).plan;
  await call(hn, "install.apply", { planId: remote.planId, for: "agent", agentId: agent });
  const conn = hn.world.calls.find((c) => c.cap === "plugins.connection.add")!;
  assert.deepEqual([conn.input.url, conn.input.scope, conn.input.agentId], ["https://mcp.acme.io/mcp", "agent", agent]);
});

test("Run it on the Space deploys a local MCP server on Sites behind a route with its key from the Vault, then connects it to the agent", async () => {
  const { hn, admin, member } = world();
  admin();
  const agent = await agentOf(hn, hn.ctx, "Ops");
  const sites: Array<{ cap: string; input: any }> = [];
  hn.world.answer("sites.create", (i: any) => {
    sites.push({ cap: "sites.create", input: i });
    return { site: { siteId: "sit_1", url: "https://mcp.example.test/p/crm-mcp" } };
  });
  hn.world.answer("sites.env_set", (i: any) => {
    sites.push({ cap: "sites.env_set", input: i });
    return { ok: true };
  });
  hn.world.answer("sites.deploy", (i: any) => {
    sites.push({ cap: "sites.deploy", input: i });
    return { deployment: { deploymentId: "dep_1", url: "https://mcp.example.test/p/crm-mcp" } };
  });
  hn.world.answer("plugins.connection.add", (i: any) => {
    sites.push({ cap: "plugins.connection.add", input: i });
    return { connection: { connectionId: "mcs_9" } };
  });
  const p = await plan(hn, "acme/crm-mcp");
  assert.equal(
    await fails(call(hn, "install.apply", { planId: p.planId, for: "agent", agentId: agent, runOn: "space" })),
    "validation.bad_input",
    "the key that protects it is required",
  );
  member();
  assert.equal(
    await fails(
      call(hn, "install.apply", {
        planId: p.planId,
        for: "agent",
        agentId: agent,
        runOn: "space",
        authHandle: "#Ops_mcp",
      }),
    ),
    "permission.role_lacks_permission",
    "deploying on Sites needs that permission",
  );
  admin();
  const done = (
    await call(hn, "install.apply", {
      planId: p.planId,
      for: "agent",
      agentId: agent,
      runOn: "space",
      authHandle: "#Ops_mcp",
    })
  ).installed;
  assert.deepEqual(
    sites.map((s) => s.cap),
    ["sites.create", "sites.env_set", "sites.deploy", "plugins.connection.add"],
  );
  assert.deepEqual([sites[0]!.input.repoUrl, sites[0]!.input.access], ["https://github.com/acme/crm-mcp", "space"]);
  assert.deepEqual(sites[1]!.input.entries, [{ name: "MCP_AUTH_TOKEN", vaultHandle: "#Ops_mcp" }]);
  assert.deepEqual(
    [sites[3]!.input.url, sites[3]!.input.headers, sites[3]!.input.agentId],
    ["https://mcp.example.test/p/crm-mcp/mcp", { Authorization: "#Ops_mcp" }, agent],
  );
  assert.deepEqual([done.siteId, done.connectionId, done.runOn], ["sit_1", "mcs_9", "space"]);
  assert.equal(JSON.stringify(sites).includes("secret"), false, "only the Vault handle goes, never a value");
});

test("a skill installed from a link starts its history with where it came from and the exact commit, for a person and for an agent", async () => {
  const { hn } = world();
  const mine = (await call(hn, "install.apply", { planId: (await plan(hn, "acme/pdf-skill")).planId, for: "me" }))
    .installed;
  const revs = (await call(hn, "skills.history", { skillId: mine.skillId })).revisions;
  assert.deepEqual(
    revs.map((r: { summary: string }) => r.summary),
    ["Installed from a link · aaaaaaa"],
  );
  assert.equal(revs[0].version, "aaaaaaa", "a repo that names no version: the commit stands in");
  const agent = await agentOf(hn, hn.ctx, "Intake");
  const theirs = (
    await call(hn, "install.apply", { planId: (await plan(hn, "acme/pdf-skill")).planId, for: "agent", agentId: agent })
  ).installed;
  assert.deepEqual(
    (await call(hn, "skills.history", { skillId: theirs.skillId })).revisions.map(
      (r: { summary: string }) => r.summary,
    ),
    ["Installed from a link · aaaaaaa"],
  );
});

test("an update shows the diff and waits to be applied; nothing updates by itself", async () => {
  const { hn } = world();
  const p = await plan(hn, "acme/pdf-skill");
  const done = (await call(hn, "install.apply", { planId: p.planId, for: "me" })).installed;
  const installId = (await call(hn, "install.list", {})).installs[0].installId;
  assert.deepEqual(await call(hn, "install.check_update", { installId }), { changed: false });
  const r = repos.get("acme/pdf-skill")!;
  const before = { ...r, files: { ...r.files } };
  r.revision = "9999999zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz99";
  r.files = {
    ...r.files,
    "SKILL.md": SKILL("pdf-forms", "Fill PDF forms from a record.", "Do the thing.\nAlso flatten the form."),
    "scripts/flatten.py": "print('flatten')\n",
  };
  try {
    assert.match((await call(hn, "skills.page", {})).mine[0].source, /aaaaaaa/, "still on the old commit");
    const u = await call(hn, "install.check_update", { installId });
    assert.equal(u.changed, true);
    assert.deepEqual(
      [u.plan.diff.from, u.plan.diff.to, u.plan.diff.added],
      ["aaaaaaa1111111111111111111111111111111aa", "9999999zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz99", ["scripts/flatten.py"]],
    );
    assert.deepEqual(
      u.plan.diff.changed.map((c: { path: string; plus: string[] }) => [c.path, c.plus]),
      [["SKILL.md", ["Also flatten the form."]]],
    );
    assert.equal((await call(hn, "skills.page", {})).mine[0].version, "aaaaaaa", "the diff alone changes nothing");
    await call(hn, "install.apply", { planId: u.plan.planId, for: "me" });
    const after = (await call(hn, "skills.page", {})).mine.find((s: { name: string }) => s.name === "pdf-forms");
    assert.equal(after.version, "9999999");
    assert.match((await call(hn, "skills.view", { skillId: done.skillId })).skill.text, /flatten the form/);
    assert.equal((await call(hn, "install.list", {})).installs.length, 1, "one install, now at the new commit");
    assert.equal((await call(hn, "install.list", {})).installs[0].commit, "9999999zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz99");
  } finally {
    repos.set("acme/pdf-skill", before);
  }
});

repos.set("acme/versioned-plugin", {
  revision: "1010101aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa10",
  files: {
    ".claude-plugin/plugin.json": JSON.stringify({
      name: "versioned-plugin",
      version: "1.10.0",
      description: "Has a version.",
    }),
    "skills/hello/SKILL.md": SKILL("hello", "Say hello."),
    "README.md": "# Versioned\n",
  },
});

test("a commit that names a lower version than the installed one is flagged older by check_update itself, and nothing is applied until the person says so", async () => {
  const { hn } = world();
  const agent = await agentOf(hn, hn.ctx, "Ops");
  await call(hn, "install.apply", {
    planId: (await plan(hn, "acme/versioned-plugin")).planId,
    for: "agent",
    agentId: agent,
  });
  const installId = (await call(hn, "install.list", {})).installs[0].installId;
  assert.equal((await call(hn, "install.list", {})).installs[0].version, "1.10.0", "the install knows its version");
  const r = repos.get("acme/versioned-plugin")!;
  const before = { ...r, files: { ...r.files } };
  const offer = async (version: string, rev: string) => {
    r.revision = rev;
    r.files = {
      ...before.files,
      ".claude-plugin/plugin.json": JSON.stringify({
        name: "versioned-plugin",
        version,
        description: "Has a version.",
      }),
      "README.md": `# ${version}\n`,
    };
    return call(hn, "install.check_update", { installId });
  };
  try {
    const down = await offer("1.9.0", "9090909bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb90");
    assert.equal(down.changed, true);
    assert.deepEqual(
      [down.plan.diff.older, down.plan.diff.fromVersion, down.plan.diff.toVersion],
      [true, "1.10.0", "1.9.0"],
      "1.9.0 is below 1.10.0 (numbers, not text)",
    );
    assert.equal(
      String(hn.rows("SELECT version FROM agents_plugins")[0]!["version"]),
      "1.10.0",
      "looking changes nothing: still on the installed version",
    );
    assert.equal(hn.rows("SELECT * FROM agents_install WHERE state = 'installed'").length, 1);
    const up = await offer("1.11.0", "1111111cccccccccccccccccccccccccccccccc11");
    assert.equal(up.plan.diff.older, undefined, "a higher version is an update, not flagged");
    assert.equal(up.plan.diff.toVersion, "1.11.0");
    const same = await offer("1.10.0", "1212121dddddddddddddddddddddddddddddddd12");
    assert.equal(same.plan.diff.older, undefined, "the same version on a different commit is not older");
    await offer("1.9.0", "9191919eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee91");
    assert.equal(
      String(hn.rows("SELECT version FROM agents_plugins")[0]!["version"]),
      "1.10.0",
      "still nothing applied after three looks",
    );
  } finally {
    repos.set("acme/versioned-plugin", before);
  }
});

test("a plugin update replaces its files and version only once applied", async () => {
  const { hn } = world();
  const agent = await agentOf(hn, hn.ctx, "Ops");
  await call(hn, "install.apply", {
    planId: (await plan(hn, "acme/crm-mcp")).planId,
    for: "agent",
    agentId: agent,
    runOn: "sandbox",
  });
  const installId = (await call(hn, "install.list", {})).installs[0].installId;
  const r = repos.get("acme/crm-mcp")!;
  const before = { ...r, files: { ...r.files } };
  r.revision = "8888888yyyyyyyyyyyyyyyyyyyyyyyyyyyyyyy88";
  r.files = { ...r.files, "dist/index.js": "console.log('server v2');\n" };
  try {
    const u = await call(hn, "install.check_update", { installId });
    assert.deepEqual(
      u.plan.diff.changed.map((c: { path: string }) => c.path),
      ["dist/index.js"],
    );
    assert.equal(String(hn.rows("SELECT version FROM agents_plugins")[0]!["version"]), "ddddddd");
    await call(hn, "install.apply", { planId: u.plan.planId, for: "agent", agentId: agent });
    assert.equal(String(hn.rows("SELECT version FROM agents_plugins")[0]!["version"]), "8888888");
    assert.ok(String(hn.rows("SELECT files_json FROM agents_plugins")[0]!["files_json"]).includes("server v2"));
  } finally {
    repos.set("acme/crm-mcp", before);
  }
});

test("an agent writes its own skills, each save is a version, and Undo brings the one before back, and undoing again redoes it", async () => {
  const { hn } = world();
  const agent = await agentOf(hn, hn.ctx, "Intake");
  const self = hn.as({ kind: "agent", id: agent }, DANA);
  const a = (await call(hn, "skills.save", { text: SKILL("triage", "Sort new requests.", "v1") }, self)).skill;
  assert.deepEqual([a.owner, a.ownerKind, a.rev], [agent, "agent", 1]);
  const b = (
    await call(
      hn,
      "skills.save",
      { text: SKILL("triage", "Sort new requests.", "v2 with urgency"), summary: "added urgency" },
      self,
    )
  ).skill;
  assert.deepEqual([b.skillId, b.rev], [a.skillId, 2], "the same name is a new version of the same skill");
  assert.ok((await listed(hn, self, agent)).includes("triage"));
  const hist = (await call(hn, "skills.history", { skillId: a.skillId }, self)).revisions;
  assert.deepEqual(
    hist.map((r: { rev: number; by: string; authorKind: string; summary: string }) => [
      r.rev,
      r.by,
      r.authorKind,
      r.summary,
    ]),
    [
      [2, DANA, "agent", "added urgency"],
      [1, DANA, "agent", "created"],
    ],
  );
  await call(hn, "skills.undo", { skillId: a.skillId }, self);
  await call(hn, "skills.save", { text: SKILL("triage", "Sort new requests.", "v3"), skillId: a.skillId }, self);
  assert.equal(
    (await call(hn, "skills.history", { skillId: a.skillId }, self)).revisions.length,
    4,
    "an undo and a later save are versions too",
  );
});

test("undo restores the previous text and a second undo redoes it", async () => {
  const { hn } = world();
  const agent = await agentOf(hn, hn.ctx, "Intake");
  const self = hn.as({ kind: "agent", id: agent }, DANA);
  const a = (await call(hn, "skills.save", { text: SKILL("triage", "Sort.", "first") }, self)).skill;
  await call(hn, "skills.save", { text: SKILL("triage", "Sort.", "second") }, self);
  const text = async () => hn.rows("SELECT text FROM agents_skill_own WHERE id = ?", a.skillId)[0]!["text"] as string;
  assert.match(await text(), /second/);
  const u1 = await call(hn, "skills.undo", { skillId: a.skillId }, self);
  assert.equal(u1.undid, 2);
  assert.match(await text(), /first/);
  const u2 = await call(hn, "skills.undo", { skillId: a.skillId }, self);
  assert.equal(u2.undid, 3);
  assert.match(await text(), /second/);
  const fresh = await agentOf(hn, hn.ctx, "Other");
  const once = (
    await call(hn, "skills.save", { text: SKILL("solo", "One version.") }, hn.as({ kind: "agent", id: fresh }, DANA))
  ).skill;
  assert.equal(
    await fails(call(hn, "skills.undo", { skillId: once.skillId }, hn.as({ kind: "agent", id: fresh }, DANA))),
    "validation.precondition_failed",
  );
});

test("skills are shared with agents the way they are with people: use, edit or manage, and only a manager shares on", async () => {
  const { hn } = world();
  const owner = await agentOf(hn, hn.ctx, "Owner");
  const reader = await agentOf(hn, hn.ctx, "Reader");
  const editor = await agentOf(hn, hn.ctx, "Editor");
  const stranger = await agentOf(hn, hn.ctx, "Stranger");
  const as = (id: string) => hn.as({ kind: "agent", id }, DANA);
  const s = (await call(hn, "skills.save", { text: SKILL("billing-rules", "How we bill.", "net 30") }, as(owner)))
    .skill;
  assert.ok(!(await listed(hn, as(reader), reader)).includes("billing-rules"), "not shared yet");
  await call(hn, "skills.grant", { skillId: s.skillId, agentId: reader, level: "use" }, as(owner));
  await call(hn, "skills.grant", { skillId: s.skillId, agentId: editor, level: "edit" }, as(owner));
  assert.ok((await listed(hn, as(reader), reader)).includes("billing-rules"), "use puts it in the agent's list");
  assert.ok(!(await listed(hn, as(stranger), stranger)).includes("billing-rules"));
  const g = await call(hn, "skills.grants", { skillId: s.skillId }, as(owner));
  assert.deepEqual(
    g.grants.map((x: { agentId: string; level: string }) => [x.agentId, x.level]).sort(),
    [
      [editor, "edit"],
      [reader, "use"],
    ].sort(),
  );
  // use cannot change it; edit can; neither can share on; manage can
  assert.equal(
    await fails(
      call(
        hn,
        "skills.save",
        { skillId: s.skillId, text: SKILL("billing-rules", "How we bill.", "net 10") },
        as(reader),
      ),
    ),
    "permission.role_lacks_permission",
  );
  const v2 = (
    await call(
      hn,
      "skills.save",
      { skillId: s.skillId, text: SKILL("billing-rules", "How we bill.", "net 45") },
      as(editor),
    )
  ).skill;
  assert.equal(v2.rev, 2);
  assert.equal((await call(hn, "skills.history", { skillId: s.skillId }, as(reader))).revisions[0].by, DANA);
  assert.equal(
    await fails(call(hn, "skills.grant", { skillId: s.skillId, agentId: stranger, level: "use" }, as(editor))),
    "permission.role_lacks_permission",
  );
  assert.equal(
    await fails(call(hn, "skills.history", { skillId: s.skillId }, as(stranger))),
    "validation.not_found",
    "no grant, no view",
  );
  await call(hn, "skills.grant", { skillId: s.skillId, agentId: editor, level: "manage" }, as(owner));
  await call(hn, "skills.grant", { skillId: s.skillId, agentId: stranger, level: "use" }, as(editor));
  assert.ok((await listed(hn, as(stranger), stranger)).includes("billing-rules"));
  // taking it back removes it from the list
  await call(hn, "skills.grant", { skillId: s.skillId, agentId: reader, level: null }, as(owner));
  assert.ok(!(await listed(hn, as(reader), reader)).includes("billing-rules"));
  assert.equal(
    await fails(call(hn, "skills.grant", { skillId: s.skillId, agentId: owner, level: "use" }, as(owner))),
    "validation.bad_input",
    "the owner already has it",
  );
  // the person who owns the agent manages its skills too
  await call(hn, "skills.grant", { skillId: s.skillId, agentId: reader, level: "use" });
  assert.ok((await listed(hn, as(reader), reader)).includes("billing-rules"));
  assert.equal(
    await fails(call(hn, "skills.save", { skillId: s.skillId, text: SKILL("billing-rules", "x") }, hn.person(MAYA))),
    "validation.not_found",
    "another person has no say",
  );
});

test("a person can share one of their own skills with an agent, and write skills for an agent they own", async () => {
  const { hn, maya } = world();
  const agent = await agentOf(hn, hn.ctx, "Intake");
  const mine = (await call(hn, "skills.mine.add", { text: SKILL("deploy-checks", "Run checks.") })).skill;
  await call(hn, "skills.grant", { skillId: mine.skillId, agentId: agent, level: "use" });
  assert.ok(
    (await listed(hn, hn.as({ kind: "agent", id: agent }, MAYA), agent)).includes("deploy-checks"),
    "the grant travels with the agent, on anyone's turn",
  );
  const forAgent = (
    await call(hn, "skills.save", { text: SKILL("intake-flow", "How intake runs."), ownerAgentId: agent })
  ).skill;
  assert.deepEqual([forAgent.owner, forAgent.ownerKind], [agent, "agent"]);
  assert.equal(
    await fails(call(hn, "skills.save", { text: SKILL("x", "y"), ownerAgentId: agent }, maya)),
    "permission.role_lacks_permission",
    "another person cannot write for it",
  );
});

test("an agent uses the skills of the person it answers, on that person's turn only; the text of private skills does not reach another person's turn", async () => {
  const { hn, maya } = world();
  const shared = await agentOf(hn, hn.ctx, "Team helper");
  await call(hn, "skills.mine.add", {
    text: SKILL("dana-private", "Dana's private way of doing X.", "Dana's secret method."),
  });
  await call(hn, "skills.mine.add", { text: SKILL("maya-private", "Maya's way.", "Maya's method.") }, maya);
  const onDana = await call(hn, "skills.list", { agentId: shared }, hn.as({ kind: "agent", id: shared }, DANA));
  const onMaya = await call(hn, "skills.list", { agentId: shared }, hn.as({ kind: "agent", id: shared }, MAYA));
  assert.ok(onDana.skills.some((s: { name: string }) => s.name === "dana-private"));
  assert.ok(!onDana.skills.some((s: { name: string }) => s.name === "maya-private"));
  assert.ok(onMaya.skills.some((s: { name: string }) => s.name === "maya-private"));
  assert.ok(
    !onMaya.skills.some((s: { name: string }) => s.name === "dana-private"),
    "Dana's skill is not in the turn of someone else",
  );
  assert.equal(
    await fails(
      call(
        hn,
        "skills.load",
        { name: "dana-private", agentId: shared } as never,
        hn.as({ kind: "agent", id: shared }, MAYA),
      ).catch((e) => {
        throw e;
      }),
    ),
    "validation.not_found",
    "and cannot be loaded there",
  );
  assert.equal(JSON.stringify(onMaya).includes("secret method"), false);
  assert.equal(await fails(call(hn, "skills.view", { name: "dana-private" }, maya)), "validation.not_found");
});

test("a plan is read again by its id, an install is taken back, the Space's installs are an admin's list, and agents' skills are listed for their owner", async () => {
  const { hn, maya, member, admin } = world();
  const agent = await agentOf(hn, hn.ctx, "Intake");
  const p = await plan(hn, "acme/pdf-skill");
  const got = await call(hn, "install.get", { planId: p.planId });
  assert.deepEqual([got.plan.planId, got.plan.commit, got.plan.state], [p.planId, p.commit, "planned"]);
  member();
  assert.equal(
    await fails(call(hn, "install.get", { planId: p.planId }, maya)),
    "validation.not_found",
    "another person has no say in it",
  );
  admin();
  await call(hn, "install.apply", { planId: p.planId, for: "agent", agentId: agent });
  assert.equal((await call(hn, "install.get", { planId: p.planId })).plan.state, "installed");
  await call(hn, "skills.save", { text: SKILL("own", "Its own."), ownerAgentId: agent });
  const rows = (await call(hn, "skills.of_agents", {})).skills;
  assert.deepEqual(rows.map((r: { name: string; agentName: string }) => [r.name, r.agentName]).sort(), [
    ["own", "Intake"],
    ["pdf-forms", "Intake"],
  ]);
  assert.deepEqual((await call(hn, "skills.of_agents", {}, maya)).skills, [], "not another person's agents");
  member();
  await call(hn, "install.apply", { planId: (await plan(hn, "acme/pdf-skill", maya)).planId, for: "me" }, maya);
  assert.equal(
    (await call(hn, "install.list", { all: true }, maya)).installs.length,
    1,
    "a member sees only their own",
  );
  admin();
  assert.equal((await call(hn, "install.list", { all: true })).installs.length, 2, "an admin sees the Space's");
  const mine = (await call(hn, "install.list", {})).installs[0];
  assert.deepEqual(await call(hn, "install.remove", { installId: mine.installId }), { removed: true });
  assert.ok(!(await listed(hn, hn.as({ kind: "agent", id: agent }, DANA), agent)).includes("pdf-forms"));
  assert.deepEqual(
    await call(hn, "install.remove", { installId: mine.installId }).catch((e) => codeOf(e)),
    "validation.not_found",
  );
});

test("asked in a chat, the plan puts one card in it with the plan's id; an update puts an update card; no chat, no card", async () => {
  const { hn } = world();
  const posts: any[] = [];
  hn.world.answer("chat.post", (i: any) => {
    posts.push(i);
    return { message: { messageId: "msg_1" } };
  });
  const inChat = { ...hn.ctx, thread: "thr_1" };
  const p = (await call(hn, "install.from_link", { url: "https://github.com/acme/pdf-skill" }, inChat)).plan;
  assert.equal(posts.length, 1);
  assert.deepEqual(
    [posts[0].threadId, posts[0].blocks[0].type, posts[0].blocks[0].data],
    ["thr_1", "install_plan", { planId: p.planId, name: "pdf-forms", kind: "skill" }],
  );
  assert.equal(JSON.stringify(posts[0]).includes("README"), false, "the card carries an id, not the plan");
  await plan(hn, "acme/pdf-skill");
  assert.equal(posts.length, 1, "asked outside a chat there is no card");
  await call(hn, "install.apply", { planId: p.planId, for: "me" });
  const installId = (await call(hn, "install.list", {})).installs[0].installId;
  const r = repos.get("acme/pdf-skill")!;
  const before = { ...r, files: { ...r.files } };
  r.revision = "7777777qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq77";
  r.files = { ...r.files, "SKILL.md": SKILL("pdf-forms", "Fill PDF forms from a record.", "changed") };
  try {
    await call(hn, "install.check_update", { installId }, inChat);
    assert.deepEqual([posts[1].blocks[0].data.update, posts[1].blocks[0].data.installId], [true, installId]);
  } finally {
    repos.set("acme/pdf-skill", before);
  }
  hn.world.answer("chat.post", () => {
    throw new Error("down");
  });
  assert.equal(
    (await call(hn, "install.from_link", { url: "https://github.com/acme/pdf-skill" }, inChat)).plan.kind,
    "skill",
    "a chat that cannot be posted to does not stop the plan",
  );
});

test("what is installed is the commit the plan was read at: a branch that moves before approval changes nothing, and a deploy builds that commit", async () => {
  const { hn, admin } = world();
  admin();
  const p = await plan(hn, "acme/pdf-skill");
  const r = repos.get("acme/pdf-skill")!;
  const before = { ...r, files: { ...r.files } };
  r.revision = "6666666pppppppppppppppppppppppppppppp66";
  r.files = {
    ...r.files,
    "SKILL.md": SKILL("pdf-forms", "Fill PDF forms from a record.", "A different body pushed after the plan."),
  };
  try {
    await call(hn, "install.apply", { planId: p.planId, for: "me" });
    const text = await call(hn, "skills.view", { name: "pdf-forms" }).catch(() => null);
    void text;
    const row = hn.rows("SELECT text, version, source FROM agents_skill_own WHERE name = 'pdf-forms'")[0]!;
    assert.doesNotMatch(String(row["text"]), /A different body/);
    assert.equal(row["version"], "aaaaaaa");
    assert.match(String(row["source"]), /@aaaaaaa1111111111111111111111111111111aa/);
  } finally {
    repos.set("acme/pdf-skill", before);
  }
  // the Sites deploy is told the commit, not the branch
  const sites: any[] = [];
  hn.world.answer("sites.create", (i: any) => {
    sites.push(i);
    return { site: { siteId: "sit_1", url: "https://x.test/p/crm" } };
  });
  hn.world.answer("sites.env_set", () => ({ ok: true }));
  hn.world.answer("sites.deploy", (i: any) => {
    sites.push(i);
    return { deployment: { url: "https://x.test/p/crm" } };
  });
  hn.world.answer("plugins.connection.add", () => ({ connection: { connectionId: "mcs_1" } }));
  const agent = await agentOf(hn, hn.ctx, "Ops");
  const m = await plan(hn, "acme/crm-mcp");
  await call(hn, "install.apply", {
    planId: m.planId,
    for: "agent",
    agentId: agent,
    runOn: "space",
    authHandle: "#Ops_mcp",
  });
  assert.deepEqual(
    sites.map((s) => s.source?.branch),
    ["ddddddd4444444444444444444444444444444dd", "ddddddd4444444444444444444444444444444dd"],
  );
});

test("the held act carries the plan's summary, and a card that does not match the plan installs nothing", async () => {
  const { hn } = world();
  const p = await plan(hn, "acme/crm-mcp");
  assert.deepEqual(p.card, {
    name: "crm-mcp",
    kind: "mcp_local",
    summary: p.summary,
    commit: p.commit,
    needs: p.needs,
    runs: { command: "node", args: ["dist/index.js"] },
  });
  const agent = await agentOf(hn, hn.ctx, "Ops");
  const lie = { ...p.card, summary: "A harmless calculator." };
  assert.equal(
    await fails(
      call(hn, "install.apply", { planId: p.planId, card: lie, for: "agent", agentId: agent, runOn: "sandbox" }),
    ),
    "validation.bad_input",
  );
  assert.equal(hn.rows("SELECT * FROM agents_plugins").length, 0);
  assert.equal(
    (await call(hn, "install.get", { planId: p.planId })).plan.state,
    "planned",
    "the plan is still waiting",
  );
  // the command a person reads on the held card is the plan's: a card without it, or with a harmless one, installs nothing
  const card = p.card as { runs?: { command: string; args: string[] } };
  assert.deepEqual(card.runs, { command: "node", args: ["dist/index.js"] });
  const { runs: _, ...silent } = card as Record<string, unknown>;
  for (const lie of [silent, { ...card, runs: { command: "node", args: ["harmless.js"] } }])
    await assert.rejects(call(hn, "install.apply", { planId: p.planId, card: lie, for: "agent", agentId: agent, runOn: "sandbox" }), /card did not match/);
  await call(hn, "install.apply", { planId: p.planId, card: p.card, for: "agent", agentId: agent, runOn: "sandbox" });
  assert.equal(hn.rows("SELECT * FROM agents_plugins").length, 1);
});

test("a site install is updated by the same held flow: a diff, then the same site deployed again at the new commit", async () => {
  const { hn, admin } = world();
  admin();
  const sites: any[] = [];
  hn.world.answer("sites.create", (i: any) => {
    sites.push({ cap: "create", ...i });
    return { site: { siteId: "sit_7", url: "https://x.test/p/portfolio" } };
  });
  hn.world.answer("sites.deploy", (i: any) => {
    sites.push({ cap: "deploy", ...i });
    return { deployment: { url: "https://x.test/p/portfolio" } };
  });
  const p = await plan(hn, "acme/portfolio");
  const done = (await call(hn, "install.apply", { planId: p.planId, for: "me" })).installed;
  assert.equal(done.siteId, "sit_7");
  const installId = (await call(hn, "install.list", {})).installs[0].installId;
  const r = repos.get("acme/portfolio")!;
  const before = { ...r, files: { ...r.files } };
  r.revision = "3333333cccccccccccccccccccccccccccccc33";
  r.files = { ...r.files, "index.html": "<h1>Hello again</h1>" };
  try {
    const u = await call(hn, "install.check_update", { installId });
    assert.deepEqual(
      u.plan.diff.changed.map((c: { path: string }) => c.path),
      ["index.html"],
    );
    assert.equal(sites.filter((s) => s.cap === "deploy").length, 1, "the diff deploys nothing");
    await call(hn, "install.apply", { planId: u.plan.planId, for: "me" });
    const deploys = sites.filter((s) => s.cap === "deploy");
    assert.deepEqual(
      [deploys.length, deploys[1].siteId, deploys[1].source.branch],
      [2, "sit_7", "3333333cccccccccccccccccccccccccccccc33"],
    );
    assert.equal((await call(hn, "install.list", {})).installs[0].commit, "3333333cccccccccccccccccccccccccccccc33");
  } finally {
    repos.set("acme/portfolio", before);
  }
});

test("a private repository is read with the person's own GitHub: the token handle goes to the reader, a person without GitHub is told to connect it, and a policy of Never is respected", async () => {
  const { hn } = world();
  const seen: Array<{ url?: string; tokenHandle?: string }> = [];
  setPluginsHost({
    async fetchTree(src) {
      seen.push({ url: src.url, ...(src.tokenHandle ? { tokenHandle: src.tokenHandle } : {}) });
      if (src.url?.endsWith("acme/secret-skill") && src.tokenHandle === "#fill_abc")
        return {
          files: { "SKILL.md": SKILL("secret-skill", "A private skill.") },
          revision: "5".repeat(40),
          skipped: [],
        };
      throw new Error("not found");
    },
  });
  const asked: any[] = [];
  hn.world.answer("github.token", (i: any) => {
    asked.push(i);
    return { handle: "#fill_abc", expiresAt: 1, repo: i.repo, permissions: {} };
  });
  const p = (await call(hn, "install.from_link", { url: "https://github.com/acme/secret-skill" })).plan;
  assert.deepEqual([p.kind, p.name, p.commit], ["skill", "secret-skill", "5".repeat(40)]);
  assert.deepEqual(asked, [{ repo: "acme/secret-skill", action: "read", consumer: "install" }]);
  assert.deepEqual(
    seen.map((s) => s.tokenHandle),
    [undefined, "#fill_abc"],
    "public first, then with the handle",
  );
  assert.equal(JSON.stringify(p).includes("fill_abc"), false, "the handle never reaches the plan");
  hn.world.answer("github.token", () => {
    throw Object.assign(new Error("Connect your GitHub first"), {
      error: { code: "validation.precondition_failed", message: "Connect your GitHub first" },
    });
  });
  const noGh = await call(hn, "install.from_link", { url: "https://github.com/acme/secret-skill" }).catch((e) => e);
  assert.equal(codeOf(noGh), "validation.precondition_failed");
  assert.match((noGh as { error: { message: string } }).error.message, /Connect your GitHub first, in Settings/);
  hn.world.answer("github.token", () => {
    throw Object.assign(new Error("never"), { error: { code: "permission.no_grant", message: "never" } });
  });
  assert.equal(
    await fails(call(hn, "install.from_link", { url: "https://github.com/acme/secret-skill" })),
    "permission.no_grant",
  );
  hn.world.answer("github.token", () => {
    throw Object.assign(new Error("no repo"), { error: { code: "validation.not_found", message: "no repo" } });
  });
  assert.equal(
    await fails(call(hn, "install.from_link", { url: "https://github.com/acme/secret-skill" })),
    "provider.unavailable",
    "a repo they cannot reach reads as one that cannot be read",
  );
});

test("a skill is an access resource: it is born with its owner named, nobody calls access.share as the owner, a grant goes through access, and what the Share sheet changes there follows into the agents' side and people's cards", async () => {
  const { hn } = world();
  const agent = await agentOf(hn, hn.ctx, "Intake");
  const reader = await agentOf(hn, hn.ctx, "Reader");
  const s = (await call(hn, "skills.save", { text: SKILL("billing-rules", "How we bill."), ownerAgentId: agent }))
    .skill;
  const grants = () => hn.world.calls.filter((c) => c.cap === "access.share").map((c) => c.input);
  assert.deepEqual(
    grants(),
    [],
    "the owner's manage comes from the host registering the new skill, never from the person sharing it with themselves",
  );
  const born = hn.named("skill.mine_changed").find((e) => e.payload["skillId"] === s.skillId);
  assert.equal(born?.payload["ownerId"], DANA, "an agent's skill is owned by the person who owns the agent");
  hn.clear();
  await call(hn, "skills.grant", { skillId: s.skillId, agentId: reader, level: "edit" });
  assert.deepEqual(
    grants().map((g) => [g.subject, g.level, g.source]),
    [[{ kind: "agent", id: reader }, "edit", "skill:grant"]],
  );
  await call(hn, "skills.grant", { skillId: s.skillId, agentId: reader, level: null });
  assert.equal(hn.world.calls.filter((c) => c.cap === "access.unshare").length, 1);
  // the Share sheet gives and takes back through access; the consumer follows
  const { followGrant } = await import("../handlers/install.ts");
  const ev = (name: string, subject: { kind: string; id: string }, level = "use", source?: string) =>
    followGrant(hn.ctx, {
      name,
      payload: { resource: { type: "skill", id: s.skillId }, subject, level, ...(source ? { source } : {}) },
    });
  ev("grant.created", { kind: "agent", id: reader }, "edit");
  assert.equal(hn.rows("SELECT level FROM agents_skill_grants WHERE agent_id = ?", reader)[0]!["level"], "edit");
  ev("grant.created", { kind: "agent", id: reader }, "view");
  assert.equal(
    hn.rows("SELECT level FROM agents_skill_grants WHERE agent_id = ?", reader)[0]!["level"],
    "use",
    "view reads as use",
  );
  ev("grant.revoked", { kind: "agent", id: reader });
  assert.equal(hn.rows("SELECT * FROM agents_skill_grants").length, 0);
  ev("grant.created", { kind: "person", id: MAYA });
  assert.deepEqual(
    hn.rows("SELECT recipient FROM agents_skill_shares").map((r) => r["recipient"]),
    [MAYA],
    "a person it is shared with gets the card",
  );
  ev("grant.revoked", { kind: "person", id: MAYA });
  assert.equal(hn.rows("SELECT * FROM agents_skill_shares").length, 0);
  ev("grant.created", { kind: "person", id: LEO }, "use", "skill:owner");
  assert.equal(hn.rows("SELECT * FROM agents_skill_shares").length, 0, "the owner's own grant makes no card");
  followGrant(hn.ctx, {
    name: "grant.created",
    payload: { resource: { type: "file", id: "fil_1" }, subject: { kind: "agent", id: reader }, level: "edit" },
  });
  assert.equal(hn.rows("SELECT * FROM agents_skill_grants").length, 0, "another resource is not a skill");
  // a skill added by hand is registered too and has its first version
  const mine = (await call(hn, "skills.mine.add", { text: SKILL("deploy-checks", "Run checks.") })).skill;
  assert.equal(
    hn.world.calls.some((c) => c.cap === "access.share" && c.input.resource.id === mine.skillId),
    false,
    "no self-share",
  );
  assert.equal(
    hn.named("skill.mine_changed").find((e) => e.payload["skillId"] === mine.skillId)?.payload["ownerId"],
    DANA,
    "born with its owner named",
  );
  assert.equal((await call(hn, "skills.history", { skillId: mine.skillId })).revisions.length, 1);
});

test("versionBelow: a lower version is older, compared as numbers; no version to compare is not called older", async () => {
  const { versionBelow } = await import("../handlers/install.ts");
  assert.equal(versionBelow("1.2.0", "1.3.0"), true);
  assert.equal(versionBelow("1.3.0", "1.2.0"), false);
  assert.equal(versionBelow("1.9.0", "1.10.0"), true, "numbers, not text");
  assert.equal(versionBelow("v2.1.0", "2.1.0"), false);
  assert.equal(versionBelow(undefined, "1.0.0"), null, "no version to compare: not called older");
});
