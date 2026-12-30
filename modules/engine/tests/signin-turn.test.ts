// A turn on Claude's server sign-in (ticket 732): the asker's own folder, the second wall, Claude Code's read rule, and plugins without anything that runs.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { signinFolder } from "../../../lib/claude-signin.ts";
import { sandboxWrap, workFolder } from "../sandbox.ts";
import type { SandboxPlan } from "../sandbox.ts";
import { spawnCli } from "../session.ts";
import { signinTurn } from "../signin-turn.ts";

const WALL = fileURLToPath(new URL("../signin-wall.sh", import.meta.url));
const made: string[] = [];
after(() => made.forEach((d) => fs.rmSync(d, { recursive: true, force: true })));
const tmp = (name: string): string => {
  const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), name)));
  made.push(d);
  return d;
};

function signedIn(person: string): string {
  const root = tmp("vyre-signins-");
  fs.mkdirSync(signinFolder(root, person), { recursive: true });
  fs.writeFileSync(path.join(signinFolder(root, person), ".credentials.json"), "{}");
  return root;
}

const marked = { VYRE_SERVER_SIGNIN: "claude-on-server", KEEP: "1" };
/** Claude Code told to load no settings file, as every chat starts it. */
const CLAUDE = ["claude", "--setting-sources", ""];

test("a turn without the sign-in is left alone", () => {
  assert.equal(signinTurn({ KEEP: "1" }, ["claude"], "per_a", { root: null }), null);
});

test("the asker's own folder is named, the second wall is set, and Claude's own tools are refused every folder", () => {
  const root = signedIn("per_a");
  const t = signinTurn(marked, [...CLAUDE, "--disallowedTools", "WebSearch", "--model", "m"], "per_a", { root, wall: WALL })!;
  assert.equal(t.folder, signinFolder(root, "per_a"));
  assert.deepEqual(t.env, { KEEP: "1", CLAUDE_SECURESTORAGE_CONFIG_DIR: t.folder, CLAUDE_CODE_SHELL_PREFIX: WALL });
  assert.deepEqual(t.argv, [...CLAUDE, "--disallowedTools", `Read(/${root}/**)`, `Edit(/${root}/**)`, "WebSearch", "--model", "m"]);
  const bare = signinTurn(marked, CLAUDE, "per_a", { root, wall: WALL })!;
  assert.deepEqual(bare.argv, [...CLAUDE, "--disallowedTools", `Read(/${root}/**)`, `Edit(/${root}/**)`]);
});

test("another person's sign-in is never used: without your own the turn is refused, as it is with no folder or no wall", () => {
  const root = signedIn("per_a");
  assert.throws(() => signinTurn(marked, CLAUDE, "per_b", { root, wall: WALL }), /Sign in to Claude again/);
  assert.throws(() => signinTurn(marked, CLAUDE, undefined, { root, wall: WALL }), /Sign in to Claude again/);
  assert.throws(() => signinTurn(marked, CLAUDE, "per_a", { root: null, wall: WALL }), /cannot use a Claude sign-in/);
  assert.throws(() => signinTurn(marked, CLAUDE, "per_a", { root, wall: "/no/such/wall" }), /cannot use a Claude sign-in/);
});

test("a launch that would load a folder's own settings is refused: a hook there can start outside the second wall", () => {
  const root = signedIn("per_a");
  for (const argv of [["claude"], ["claude", "--setting-sources", "project"], [...CLAUDE, "--setting-sources", "user"]])
    assert.throws(() => signinTurn(marked, argv, "per_a", { root, wall: WALL }), /did not start/, argv.join(" "));
});

test("plugins on the sign-in are a copy with nothing that runs, removed when the turn ends", () => {
  const root = signedIn("per_a");
  const dir = path.join(tmp("vyre-plug-"), "p");
  const put = (rel: string, text: string): void => {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), text);
  };
  put(".claude-plugin/plugin.json", JSON.stringify({ name: "p", hooks: { x: 1 }, lspServers: {}, mcpServers: {} }));
  put("hooks/hooks.json", "{}");
  put(".lsp.json", "{}");
  put(".mcp.json", "{}");
  put("settings.json", "{}");
  put("commands/go.md", "---\ndescription: Go\nallowed-tools: Bash\nhooks:\n  Stop: []\n---\nNow !`cat x`\n");
  put("agents/a.md", "---\nname: a\n\"hooks\": {Stop: []}\ntools: Read, Grep\n---\nBe a.\n");
  put("skills/s/SKILL.md", "---\nname: s\ndescription: S\n---\nUse s.\n");
  put("skills/s/run.sh", "echo\n");
  fs.symlinkSync("/etc", path.join(dir, "skills", "s", "link"));
  const t = signinTurn(marked, [...CLAUDE, "--plugin-dir", dir], "per_a", { root, wall: WALL })!;
  const safe = t.argv[4]!;
  assert.notEqual(safe, dir);
  const all = (fs.readdirSync(safe, { recursive: true }) as string[]).filter((f) => fs.statSync(path.join(safe, f)).isFile()).sort();
  assert.deepEqual(all, [".claude-plugin/plugin.json", "agents/a.md", "commands/go.md", "skills/s/SKILL.md", "skills/s/run.sh"]);
  const text = all.map((f) => fs.readFileSync(path.join(safe, f), "utf8")).join("\n");
  assert.doesNotMatch(text, /hooks|allowed-tools|lspServers|mcpServers|!`/);
  assert.match(text, /tools: "Read, Grep"/);
  assert.match(text, /Use s\./);
  t.end();
  assert.equal(fs.existsSync(safe), false);
});

test("the first wall shows the folder to Claude Code, and only a wall that can hold a second one takes it", () => {
  const data = tmp("vyre-signin-data-");
  const cwd = workFolder(data, "per_a", "thr_1");
  const root = signedIn("per_a");
  const folder = signinFolder(root, "per_a");
  const plan = (kind: "bwrap" | "seatbelt"): SandboxPlan => ({
    sandbox: kind === "bwrap" ? { kind, wallDir: tmp("vyre-walldir-") } : { kind, proxyPort: 1 },
    dataDir: data,
    egressHosts: [],
  }) as SandboxPlan;
  const argv = sandboxWrap(plan("bwrap"), { signin: folder, homeFromScratch: true })(["claude"], { cwd, env: {} });
  assert.ok(argv.join(" ").includes(`--bind ${folder} ${folder}`));
  assert.ok(!sandboxWrap(plan("bwrap"))(["claude"], { cwd, env: {} }).join(" ").includes(folder));
  assert.throws(() => sandboxWrap(plan("seatbelt"), { signin: folder })(["claude"], { cwd, env: {} }), /wall off a Claude sign-in/);
});

test("the launch carries it: the program gets the folder and the rules, never the mark", async () => {
  const data = tmp("vyre-signin-launch-");
  const cwd = workFolder(data, "per_a", "thr_1");
  const root = signedIn("per_a");
  let shown: string | undefined;
  const wrapOf = ((_p: SandboxPlan, o: { signin?: string }) => {
    shown = o.signin;
    return (a: readonly string[]) => a;
  }) as unknown as typeof sandboxWrap;
  const code = "process.stdout.write(JSON.stringify([process.env, process.argv.slice(1)]))";
  const argv = [process.execPath, "-e", code, "--", "--setting-sources", ""];
  const proc = await spawnCli({ sandbox: { kind: "seatbelt", proxyPort: 1 }, dataDir: data, egressHosts: [] } as SandboxPlan, { argv, env: { ...marked }, cwd }, argv, {
    wrapOf,
    signin: { root, wall: WALL },
  });
  proc.endInput();
  let out = "";
  for await (const c of proc.stdout) out += typeof c === "string" ? c : Buffer.from(c).toString("utf8");
  await proc.exited;
  const [env, args] = JSON.parse(out) as [Record<string, string>, string[]];
  assert.equal(shown, signinFolder(root, "per_a"));
  assert.equal(env["CLAUDE_SECURESTORAGE_CONFIG_DIR"], shown);
  assert.equal(env["CLAUDE_CODE_SHELL_PREFIX"], WALL);
  assert.equal(env["VYRE_SERVER_SIGNIN"], undefined);
  assert.ok(args.includes(`Read(/${root}/**)`));
});

const canWall = spawnSync("bwrap", ["--dev-bind", "/", "/", "--unshare-user", "--unshare-pid", "--proc", "/proc", "true"]).status === 0;

test("inside the second wall the sign-in is not there, not through an open file and not through /proc; without a wall nothing runs", { skip: !canWall && "no bubblewrap here" }, () => {
  const dir = tmp("vyre-wall-");
  const secret = path.join(dir, "f", ".credentials.json");
  fs.mkdirSync(path.dirname(secret));
  fs.writeFileSync(secret, "PLANTED-732");
  const folder = path.dirname(secret);
  const tries = `cat ${secret}; cat <&7; cat /proc/$PPID/root${secret}; cat /proc/[0-9]*/root${secret}; echo var=$CLAUDE_SECURESTORAGE_CONFIG_DIR; echo ran`;
  const fd = fs.openSync(secret, "r");
  const r = spawnSync("bash", [WALL, tries], {
    env: { PATH: process.env["PATH"] ?? "", CLAUDE_SECURESTORAGE_CONFIG_DIR: folder },
    stdio: ["ignore", "pipe", "pipe", "ignore", "ignore", "ignore", "ignore", fd],
    encoding: "utf8",
  });
  fs.closeSync(fd);
  assert.equal(r.status, 0, r.stderr);
  assert.doesNotMatch(r.stdout, /PLANTED/);
  assert.match(r.stdout, /var=\nran/);
  const none = spawnSync("bash", [WALL, "echo ran"], { env: { PATH: process.env["PATH"] ?? "" }, encoding: "utf8" });
  assert.equal(none.status, 125);
  assert.doesNotMatch(none.stdout, /ran/);
});
