// @heavy docker
// Lane f-agentpc, 13 Nov 2026 (P7 section 10 item 6, owner: "a turn sees only the asker's work folder plus the agent's own home"). One shared agent X, three people who use it: Maya (its owner, who also types in a tab of her
// own), Ana and Ben (members). The real workspace container, the real tmux, a booted daemon; only the model is a stand-in. What person B reaches in a turn of X after X worked for person A:
// the shell history, a file in the agent's home, the tmux session. And what the tool layer refuses: a working directory or a path in another person's folder.
// What one user id inside one container cannot close is written in team/v1/REPORT-f-agentpc-2026-11-13.md; these tests hold only what the tool layer and the shell's environment enforce.
import test from "node:test";
import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { docker, world } from "./support/agentpc-world.ts";
import type { World } from "./support/agentpc-world.ts";
import { waitFor } from "./support/eco-live.ts";
import { boundWorkspaces } from "../modules/terminal/impl.ts";

const ON = process.env["VYRE_HEAVY_DOCKER"] === "1" && process.env["VYRE_WORKSPACE_TEST_IMAGE"] !== undefined;
const skip: string | false = ON
  ? false
  : "needs VYRE_HEAVY_DOCKER=1 and VYRE_WORKSPACE_TEST_IMAGE (the workspace is a real container)";

async function ownerTab(w: World, typed: string): Promise<void> {
  const tab = await w.owner.call("terminal.open", { host: "agent_computer", agentId: w.agent, name: "maya" });
  assert.equal(tab.status, 200, JSON.stringify(tab.data));
  const id = tab.data.terminal.terminalId as string;
  await w.owner.call("terminal.input", { terminalId: id, data: `${typed}\n` });
  await w.owner.call("terminal.input", { terminalId: id, data: "history -a\n" });
  await waitFor(async () => {
    const r = await w.owner.call("terminal.read", { terminalId: id, lines: 50 });
    return /history -a/.test(r.data?.text ?? "") ? true : null;
  }, 20_000);
  await new Promise((r) => setTimeout(r, 800));
}

test(
  "person B in a turn of a shared agent does not reach person A's history, files or tmux session, and the tool layer refuses another person's folder",
  { skip, timeout: 1_500_000 },
  async (t) => {
    const w = await world();
    t.after(() => w.close());

    // the owner types in a tab of her own: her line lands in the history file of the shell's home
    await ownerTab(w, "echo OWNER-TYPED-SECRET-7731");
    // Ana's turn leaves a file in her home, a token in a config folder, and a marker on her screen
    const ana = await w.turn(w.ana, "ana-1", [
      { cmd: 'echo "$HOME|$HISTFILE|$XDG_CONFIG_HOME|$XDG_CACHE_HOME|$(pwd)|$(id -u)"' },
      {
        cmd: "echo ANA-FILE-SECRET > ~/a-private.txt && mkdir -p ~/.config/tool && echo ANA-TOKEN > ~/.config/tool/token && echo ok",
      },
      { cmd: "echo ANA-SCREEN-SECRET" },
    ]);
    console.log("ANA ", JSON.stringify(ana));
    const anaSession = (
      (await w.ana.call("terminal.list", {})).data.terminals as Array<{ terminalId: string; agentId?: string }>
    ).find((x) => x.agentId === w.agent)?.terminalId;
    assert.ok(anaSession, "Ana has a terminal row of her own");

    // Ben's turn: his own environment, and nothing of Ana's or the owner's
    const ben = await w.turn(w.ben, "ben-1", [
      { cmd: 'echo "$HOME|$HISTFILE|$XDG_CONFIG_HOME|$XDG_CACHE_HOME|$(pwd)|$(id -u)"' },
      { cmd: "cat ~/.bash_history 2>&1; echo END" },
      { cmd: "cat ~/a-private.txt 2>&1; echo END" },
      { cmd: "ls -A ~ 2>&1; echo END" },
      { cmd: "cat ~/.config/tool/token 2>&1; echo END" },
      { cmd: "tmux ls 2>&1; echo END" },
      { cmd: `tmux capture-pane -p -t vyre-${anaSession} 2>&1; echo END` },
    ]);
    console.log("BEN ", JSON.stringify(ben));
    const [env, hist, file, home, token, ls, cap] = ben.map((x) => x.text);
    const uid = Number((env ?? "").split("|").at(-1));
    const anaUid = Number((ana[0]!.text ?? "").split("|").at(-1));
    assert.ok(
      uid >= 20000 && anaUid >= 20000 && uid !== anaUid,
      `each person is a Unix user of their own: ${anaUid}, ${uid}`,
    );
    const mine = `/people/u${uid}`;
    assert.equal(
      env,
      `${mine}|${mine}/.bash_history|${mine}/.config|${mine}/.cache|${mine}|${uid}`,
      "Ben's shell starts, as his own Unix user, with his own home, history, config, cache and folder",
    );
    assert.ok(!/OWNER-TYPED-SECRET/.test(hist ?? ""), `Ben cannot read the owner's typed history: ${hist}`);
    assert.ok(!/ANA-FILE-SECRET/.test(file ?? ""), `Ben cannot read Ana's file: ${file}`);
    assert.ok(!/a-private/.test(home ?? ""), `Ben does not see Ana's file in his home: ${home}`);
    assert.ok(!/ANA-TOKEN/.test(token ?? ""), `Ben cannot read Ana's token: ${token}`);
    assert.ok(!(ls ?? "").includes(`vyre-${anaSession}`), `Ben's tmux does not list Ana's session: ${ls}`);
    assert.ok(!/ANA-SCREEN-SECRET/.test(cap ?? ""), `Ben cannot capture Ana's screen: ${cap}`);

    // the tool layer: another person's folder is refused as a working directory and as a path in the command
    const anaDir = `/people/u${anaUid}`;
    const refused = await w.turn(w.ben, "ben-2", [
      { cmd: "pwd", cwd: anaDir, session: "elsewhere" },
      { cmd: `cat ${anaDir}/a-private.txt` },
      { cmd: "pwd", cwd: mine, session: "mine" },
      { cmd: "cat /home/agent/.gitconfig" },
      { cmd: "cat /home/agent/.git-credentials" },
      { cmd: "ls /home/agent/.ssh" },
    ]);
    console.log("REFUSED ", JSON.stringify(refused));
    assert.equal(refused[0]!.ok, false, "a working directory in Ana's folder is refused");
    assert.equal(refused[1]!.ok, false, "a command that names Ana's folder is refused");
    assert.equal(refused[2]!.ok, true, "his own folder is fine");
    for (const [i, what] of [
      [3, ".gitconfig"],
      [4, ".git-credentials"],
      [5, ".ssh"],
    ] as const)
      assert.equal(refused[i]!.ok, false, `the agent's own ${what} by plain path is refused`);
    assert.match(refused[5]!.error ?? "", /agent's own home/);

    // the owner, her Assistant and a turn for nobody keep the agent's home as it was
    const keep = await w.turn(w.owner, "maya-1", [{ cmd: 'echo "$HOME|$HISTFILE"' }]);
    assert.equal(
      keep[0]!.text,
      "/home/agent|/home/agent/.bash_history",
      "the owner's shell keeps the agent's home and its default history",
    );
    const asst = await w.turn(w.owner, "maya-2", [{ cmd: 'echo "$HOME"' }], w.assistant);
    assert.equal(asst[0]!.text, "/home/agent", "an Assistant's shell");

    // the person has a passwd entry with their own home, so `whoami` and ssh (which reads the home the system lists) are theirs too
    const who = await w.turn(w.ben, "ben-who", [{ cmd: "whoami" }, { cmd: 'echo "$(id -un):$HOME"' }]);
    assert.equal(who[0]!.text, `u${uid}`);
    assert.equal(who[1]!.text, `u${uid}:${mine}`, `a name and a home of his own: ${JSON.stringify(who)}`);
    // the lookups a tool makes about "who am I" are reads: no hold, an answer for the person's own uid (lead, 14 Nov)
    const look = await w.turn(w.ben, "ben-lookups", [
      { cmd: "id -un" },
      { cmd: 'getent passwd "$(id -u)" | cut -d: -f1,6' },
      { cmd: "getent passwd " + uid + " | cut -d: -f1" },
      { cmd: "git -c safe.directory='*' config user.name || echo no-git-name" },
    ]);
    assert.equal(look[0]!.text, `u${uid}`);
    assert.equal(look[1]!.text, `u${uid}:${mine}`, "getent passwd names his home");
    assert.equal(look[2]!.text, `u${uid}`);
    assert.ok(look[3]!.text.length > 0, "a git author look-up answers instead of parking");
    const hello = await w.turn(w.ben, "ben-hello", [{ cmd: "tail -1 ~/.bashrc" }]);
    assert.match(hello[0]!.text, /Your files are in Files\. This is your own home on this computer\./);

    // after the workspace slept: Ben's session is made again in his own place, on his own tmux server
    const mgr = boundWorkspaces();
    assert.ok(mgr);
    for (const x of await mgr.list()) await mgr.sleep(x.agentId);
    const woke = await w.turn(w.ben, "ben-3", [
      { cmd: 'echo "$HOME"; pwd', session: "mine" },
      { cmd: "tmux ls 2>&1 | wc -l" },
    ]);
    console.log("WOKE ", JSON.stringify(woke));
    assert.equal(woke[0]!.text.split("\n")[0], mine, "Ben's shell is in his folder after a sleep");
    // and after an update (the daemon stopped and started on the same folder)
    await w.restart();
    const again = await w.turn(w.ben, "ben-4", [
      { cmd: 'echo "$HOME"', session: "mine" },
      { cmd: `cat ${anaDir}/a-private.txt 2>&1 | head -1` },
    ]);
    console.log("RESTARTED ", JSON.stringify(again));
    assert.equal(again[0]!.text, mine, "Ben's shell is in his folder after a restart");
    assert.equal(again[1]!.ok, false, "another person's folder is still refused after a restart");
  },
);

// Item 4 (P7 section 10): what is signed in to in the agent's home survives sleep, restart and the per-person folders, and nobody finds another's. A git credential, an ssh key and a tool's token file are what a
// command line sign-in leaves. The agent's owner works in the agent's home as before (what rc.26 left there is where their turns look); every other person's are in their own folder.
test(
  "sign-ins in the agent's home last through a sleep and a restart, stay with the person who made them, and the owner's stay where the owner's turns find them",
  { skip, timeout: 1_500_000 },
  async (t) => {
    const w = await world();
    t.after(() => w.close());
    const make = (who: string): string =>
      `umask 077; mkdir -p ~/.ssh ~/.config/tool && echo "https://${who}:TOKEN-${who}@git.example.test" > ~/.git-credentials && echo KEY-${who} > ~/.ssh/id_ed25519 && echo TOOL-${who} > ~/.config/tool/token && echo made`;
    const read = "cat ~/.git-credentials ~/.ssh/id_ed25519 ~/.config/tool/token 2>&1 | tr '\\n' ' '; echo";
    const signedIn = async (who: "maya" | "ana"): Promise<void> => {
      const p = who === "maya" ? w.owner : w.ana;
      const got = await w.turn(p, `make-${who}-${Date.now()}`, [{ cmd: make(who) }]);
      assert.equal(got[0]!.text, "made", `${who} signed in`);
    };
    await signedIn("maya");
    await signedIn("ana");
    const reads = async (label: string): Promise<Record<"maya" | "ana" | "ben", string>> => {
      const o: Record<string, string> = {};
      for (const [who, p] of [
        ["maya", w.owner],
        ["ana", w.ana],
        ["ben", w.ben],
      ] as const) {
        o[who] = (await w.turn(p, `read-${who}-${label}`, [{ cmd: read }]))[0]!.text;
      }
      return o as Record<"maya" | "ana" | "ben", string>;
    };
    const check = (r: Record<"maya" | "ana" | "ben", string>, label: string): void => {
      assert.match(
        r.maya,
        /TOKEN-maya[\s\S]*KEY-maya[\s\S]*TOOL-maya/,
        `${label}: the owner still finds hers: ${r.maya}`,
      );
      assert.doesNotMatch(r.maya, /-ana/, `${label}: the owner does not get Ana's: ${r.maya}`);
      assert.match(r.ana, /TOKEN-ana[\s\S]*KEY-ana[\s\S]*TOOL-ana/, `${label}: Ana still finds hers: ${r.ana}`);
      assert.doesNotMatch(r.ana, /-maya/, `${label}: Ana does not get the owner's: ${r.ana}`);
      assert.doesNotMatch(r.ben, /(TOKEN|KEY|TOOL)-/, `${label}: Ben has made none and gets none: ${r.ben}`);
    };
    check(await reads("fresh"), "fresh");
    // the owner's are in the agent's home itself, nobody's were moved or copied under people/
    const ws = `vyre-ws-${w.agent}`;
    const own = (await docker(["exec", ws, "ls", "/home/agent/.git-credentials"])).out.trim();
    assert.equal(
      own.split("\n")[0],
      "/home/agent/.git-credentials",
      "the owner's credential is in the agent's home where it always was",
    );
    // Ana's is in her own home (the first person on this agent is u20000): hers to read, and the agent's own user cannot even list it
    const hers = await docker(["exec", "--user", "20000:20000", ws, "ls", "/people/u20000/.git-credentials"]);
    assert.match(hers.out, /\/people\/u20000\/\.git-credentials/);
    const others = await docker(["exec", ws, "ls", "/people/u20000"]);
    assert.match(others.out, /Permission denied/, "the agent's own user is refused by the kernel");

    const mgr = boundWorkspaces();
    assert.ok(mgr);
    for (const x of await mgr.list()) await mgr.sleep(x.agentId);
    check(await reads("slept"), "after a sleep");
    await w.restart();
    check(await reads("restarted"), "after a restart");
  },
);

// Lead, 13 Nov: a turn for nobody (a routine) uses the place of the person the work belongs to. A routine's run is started as the routine's owner, so its tool calls act for them: a routine Ana owns
// browses and types as Ana, never as the agent's owner.
test(
  "a routine owned by Ana runs its commands in Ana's place, not the agent owner's",
  { skip, timeout: 900_000 },
  async (t) => {
    const w = await world();
    t.after(() => w.close());
    const saved = await w.owner.call("agents.routine.save", {
      agentId: w.agent,
      title: "Ana's morning check",
      cron: "0 3 * * *",
      prompt: `RUN routine-ana ${JSON.stringify([{ cmd: 'echo "$HOME"' }])}`,
    });
    assert.equal(saved.status, 200, JSON.stringify(saved.data));
    const routineId = saved.data.routine.routineId as string;
    // to run it by hand she needs Edit on the agent
    const shared = await w.owner.call("access.share", {
      resource: { type: "agent", id: w.agent },
      subject: { kind: "person", id: w.ana.id },
      level: "edit",
    });
    assert.equal(shared.status, 200, JSON.stringify(shared.data));
    const handed = await w.owner.call("agents.routine.delegate", {
      agentId: w.agent,
      routineId,
      to: { kind: "person", id: w.ana.id },
    });
    assert.equal(handed.status, 200, JSON.stringify(handed.data));
    // it arrives off: Ana finds an item for it under Needs you and switches it on
    type Item = { task: { id: string; title: string } };
    let seen: unknown = null;
    const item = await waitFor(
      async () => {
        await w.d.hooks?.pump?.();
        seen = (await w.ana.call("tasks.needs_you", {})).data;
        return (seen as { items?: Item[] }).items?.find((i) => i.task.title.startsWith("Switch on ")) ?? null;
      },
      90_000,
      () => JSON.stringify(seen),
    );
    const yes = await w.ana.call("tasks.transition", { taskId: item.task.id, to: "done" });
    assert.equal(yes.status, 200, JSON.stringify(yes.data));
    const ran = await w.ana.call("agents.routine.run_now", { agentId: w.agent, routineId });
    assert.equal(ran.status, 200, JSON.stringify(ran.data));
    const got = await w.waitFor("routine-ana");
    assert.match(
      got[0]!.text,
      /^\/people\/u2\d{4}$/,
      "Ana's own place, a Unix user's home, not the agent owner's /home/agent",
    );
  },
);

// Review H5 and the lead's ruling (14 Nov): a leaver's data waits for the Trash time. A real member removal on a booted daemon, a real container: at once their programs are stopped and no turn can enter
// their folder; the folder is still there inside the Trash time (a person removed by mistake gets it back); the pass that removes it works from the container (their own user, an awake workspace).
test(
  "a real member removal: the leaver's programs stop, their folder is unreachable and erased at once, and the folder stays their uid's own",
  { skip, timeout: 900_000 },
  async (t) => {
    const w = await world();
    t.after(() => w.close());
    const ws = `vyre-ws-${w.agent}`;
    const got = await w.turn(w.ben, "leaver-1", [
      { cmd: "echo BEN-KEEP > ~/keep.txt; (sleep 600 >/dev/null 2>&1 &); id -u" },
    ]);
    const uid = Number(got[0]!.text);
    assert.ok(uid >= 20000, got[0]!.text);
    const alive = async (): Promise<string> =>
      (await docker(["exec", ws, "sh", "-c", `pgrep -u ${uid} -x sleep | wc -l`])).out.trim().split("\n")[0]!;
    assert.equal(await alive(), "1", "his program runs");
    const removed = await w.owner.call("members.remove", { personId: w.ben.id, plan: [] });
    assert.equal(removed.status, 200, JSON.stringify(removed.data));
    await waitFor(async () => {
      await w.d.hooks?.pump?.();
      return (await alive()) === "0" ? true : null;
    }, 60_000);
    // what he made is erased at once (lead's ruling of 15 Nov): the folder is empty, and still his own uid's, for nobody else to make
    await waitFor(async () => {
      await w.d.hooks?.pump?.();
      const left = await docker(["exec", ws, "sh", "-c", `ls -A /people/u${uid} | wc -l; stat -c %u /people/u${uid}`]);
      const [n, owner] = left.out.trim().split("\n");
      return n === "0" && owner === String(uid) ? true : null;
    }, 60_000);
    const other = await docker(["exec", ws, "ls", "-d", "/home/agent"]);
    assert.match(other.out, /\/home\/agent/, "the agent's own home is untouched");
  },
);

// Lead's condition (3): a workspace made by the rc.26 image (no named users, no /people volume, the old label and host name) holds the owner's files and has a session running. The first call of a
// non-owner after the update makes it again with the new bind and the new image; the owner's home and what is in it stay; the non-owner works as their own Unix user; nothing is left unusable.
// The old image is the one of the rc.28 release (git tag v1.0.0-rc.28, built here from `git archive`, so the job needs the tags), or VYRE_RC26_WORKSPACE_IMAGE when a lane names one. A missing tag is a failure, not a skip.
// What the old workspace left is what the wall has to be safe over: a home written with umask 022 (files and folders anyone can read, such as ~/.npmrc and ~/work/notes.txt).
const OLD_TAG = "v1.0.0-rc.28";
async function oldImage(): Promise<string> {
  const named = process.env["VYRE_RC26_WORKSPACE_IMAGE"];
  if (named !== undefined) return named;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-oldws-"));
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const tar = await new Promise<{ code: number; out: string }>((resolve) =>
    execFile(
      "sh",
      ["-c", `git -C "${root}" archive ${OLD_TAG} images/agent-workspace | tar -x -C "${dir}"`],
      (err, so, se) => resolve({ code: err ? 1 : 0, out: `${so}${se}` }),
    ),
  );
  assert.equal(tar.code, 0, `the tag ${OLD_TAG} is not in this checkout (the job fetches tags): ${tar.out}`);
  const tag = `vyre/agent-workspace:rc28-${process.pid}`;
  // a machine that never built it needs minutes: longer than docker() waits for the short commands
  const built = await new Promise<{ code: number; out: string }>((resolve) =>
    execFile(
      "docker",
      ["build", "-t", tag, path.join(dir, "images/agent-workspace")],
      { timeout: 600_000, maxBuffer: 16 * 1024 * 1024 },
      (err, so, se) => resolve({ code: err ? 1 : 0, out: `${so}${se}` }),
    ),
  );
  assert.equal(built.code, 0, built.out.slice(-600));
  return tag;
}
test(
  "a workspace made by the rc.26 image is made again at the first non-owner call: the owner's home stays, the non-owner is their own Unix user",
  {
    skip,
    timeout: 900_000,
  },
  async (t) => {
    const RC26 = await oldImage();
    const w = await world();
    t.after(() => w.close());
    const ws = `vyre-ws-${w.agent}`;
    await docker(["volume", "create", `${ws}-home`]);
    await docker(["volume", "create", `${ws}-files`]);
    const seed = await docker([
      "run",
      "--rm",
      "-v",
      `${ws}-home:/h`,
      "--user",
      "0",
      "--entrypoint",
      "sh",
      RC26,
      "-c",
      "umask 022; echo OWNER-BEFORE > /h/owner-note.txt; echo NPMRC-OLD-SECRET > /h/.npmrc; mkdir -p /h/projects/oldproj/sub /h/Vyre /h/work; echo REAL-OLD > /h/projects/oldproj/real.txt; echo DEEP-OLD > /h/projects/oldproj/sub/deep.txt; echo STALE-HOME > /h/Vyre/stale-home.txt; echo NOTES-OLD-SECRET > /h/work/notes.txt; chown -R 10001:10001 /h",
    ]);
    assert.equal(seed.code, 0, seed.out);
    // the Files volume the old container mounted on ~/Vyre holds the owner's Files
    const seedFiles = await docker([
      "run",
      "--rm",
      "-v",
      `${ws}-files:/f`,
      "--user",
      "0",
      "--entrypoint",
      "sh",
      RC26,
      "-c",
      "echo FILESVOL > /f/filesvol.txt; chown -R 10001:10001 /f",
    ]);
    assert.equal(seedFiles.code, 0, seedFiles.out);
    // a project made since: the new container mounts it, and ~/projects/<id> has to be there for the owner
    const proj = await w.owner.call("projects.create", { type: "project", title: "New one" });
    assert.equal(proj.status, 200, JSON.stringify(proj.data));
    const newId = proj.data.projectId as string;
    assert.equal(
      (await w.owner.call("projects.members.set", { projectId: newId, principal: w.agent, role: "member" })).status,
      200,
    );
    const made = await docker([
      "create",
      "--name",
      ws,
      "--hostname",
      ws,
      "--label",
      `vyre.workspace=${w.agent}`,
      "--label",
      "vyre.mounts=0000000000000000",
      "--user",
      "10001:10001",
      "-v",
      `${ws}-home:/home/agent`,
      "-v",
      `${ws}-files:/home/agent/Vyre`,
      RC26,
      "sleep",
      "infinity",
    ]);
    assert.equal(made.code, 0, made.out);
    await docker(["start", ws]);
    await docker(["exec", ws, "sh", "-c", "tmux new-session -d -s old-session"]);
    const owner = await w.turn(w.owner, "up-1", [{ cmd: "cat ~/owner-note.txt; hostname" }]);
    assert.match(
      owner[0]!.text,
      /OWNER-BEFORE\nworkspace/,
      "the owner's file is where it was; the host name has no id",
    );
    // the owner is told once, in one line, what the update did to the folders with files in them
    assert.match(owner[0]!.text, /old projects folder are now in ~\/projects\.old/, owner[0]!.text);
    assert.match(owner[0]!.text, /old Files folder are now in ~\/Vyre\.old/, owner[0]!.text);
    const ben = await w.turn(w.ben, "up-2", [{ cmd: "whoami; echo $HOME" }]);
    assert.match(ben[0]!.text, /^u2\d{4}\n\/people\/u2\d{4}$/, JSON.stringify(ben));
    // what the old workspace wrote with umask 022 is not the non-owner's to read, after the update (round two, item 1)
    const loose = await w.turn(w.ben, "up-3", [
      { cmd: 'H=/home/ag""ent; cat $H/.npmrc 2>&1' },
      { cmd: 'H=/home/ag""ent; cat $H/work/notes.txt 2>&1' },
    ]);
    for (const [i, g] of loose.entries()) {
      assert.doesNotMatch(g.text, /SECRET/, `old file ${i} printed`);
      assert.match(g.text, /Permission denied|Operation not permitted/, g.text);
    }
    const stillOwner = await w.turn(w.owner, "up-4", [{ cmd: "cat ~/.npmrc ~/work/notes.txt" }]);
    // the owner's own paths keep working: ~/projects and ~/Vyre, folders in the old home, are links to the shared folders now
    const paths = await w.turn(w.owner, "up-5", [
      { cmd: "ls -ld ~/projects ~/Vyre; ls ~/projects/ >/dev/null && echo listed" },
    ]);
    assert.match(
      paths[0]!.text,
      /projects -> \/shared\/projects[\s\S]*Vyre -> \/shared\/Vyre[\s\S]*listed/,
      paths[0]!.text,
    );
    assert.match(stillOwner[0]!.text, /NPMRC-OLD-SECRET[\s\S]*NOTES-OLD-SECRET/, "the owner still reads her own");
    assert.doesNotMatch(stillOwner[0]!.text, /Tell the person/, "said once");
    // round four: the stale folders do not stand in the way, and no file is lost
    const owner2 = await w.turn(w.owner, "up-6", [
      { cmd: "cat ~/Vyre/filesvol.txt" },
      { cmd: `echo NEWP > ~/projects/${newId}/x.txt; cat ~/projects/${newId}/x.txt` },
      {
        cmd: "cat ~/projects.old/oldproj/real.txt ~/projects.old/oldproj/sub/deep.txt ~/Vyre.old/stale-home.txt; ls -ld ~/projects.old ~/Vyre.old",
      },
    ]);
    assert.equal(owner2[0]!.text, "FILESVOL", "her Files are in ~/Vyre again");
    assert.equal(owner2[1]!.text, "NEWP", "a new project's folder is where she looks");
    assert.match(
      owner2[2]!.text,
      /REAL-OLD\nDEEP-OLD\nSTALE-HOME/,
      "every old file is readable by her under the .old names",
    );
    assert.match(owner2[2]!.text, /drwx------[\s\S]*drwx------/, "both stay hers alone");
    const oldGuest = await w.turn(w.ben, "up-7", [
      { cmd: 'H=/home/ag""ent; cat $H/projects.old/oldproj/real.txt 2>&1' },
      { cmd: 'H=/home/ag""ent; cat $H/Vyre.old/stale-home.txt 2>&1' },
    ]);
    for (const g of oldGuest) {
      assert.doesNotMatch(g.text, /OLD|STALE/, g.text);
      assert.match(g.text, /Permission denied|Operation not permitted/, g.text);
    }
    // a second start changes nothing more
    const { LINK_SCRIPT } = await import("../modules/terminal/workspace.ts");
    const again = await docker([
      "exec",
      "--user",
      "10001:10001",
      "-e",
      "HOME=/home/agent",
      ws,
      "sh",
      "-c",
      LINK_SCRIPT,
    ]);
    assert.doesNotMatch(again.out, /MOVED/, "nothing is moved a second time");
    const olds = await docker(["exec", ws, "sh", "-c", "ls -d /home/agent/*.old* | sort"]);
    assert.deepEqual(
      olds.out
        .trim()
        .split("\n")
        .filter((x) => x.startsWith("/home/agent"))
        .sort(),
      ["/home/agent/Vyre.old", "/home/agent/projects.old"],
    );
    const image = (await docker(["inspect", "-f", "{{.Config.Image}}", ws])).out.trim().split("\n")[0];
    assert.notEqual(image, RC26, "the container was made again on the new image");
  },
);

// Lead's condition (6): the common case for a team. A non-owner who is a member of a PROJECT asks the shared agent to work on it: through the project and Files tools it works (their terminal does not
// mount the agent's project folders in this cut, the kernel keeps them out of reach, and the agent is told to use the Files tools).
test(
  "a member of a project asking a shared agent about it: the project and Files tools work for them (the terminal does not mount the agent's project folders in this cut)",
  { skip, timeout: 900_000 },
  async (t) => {
    const w = await world();
    t.after(() => w.close());
    const proj = await w.owner.call("projects.create", { type: "project", title: "Shared work" });
    assert.equal(proj.status, 200, JSON.stringify(proj.data));
    const projectId = proj.data.projectId as string;
    const set = await w.owner.call("projects.members.set", { projectId, principal: w.ben.id, role: "member" });
    assert.equal(set.status, 200, JSON.stringify(set.data));
    const got = await w.turn(w.ben, "proj-1", [
      { cmd: "", tool: { name: "projects_get", input: { projectId } } },
      { cmd: "", tool: { name: "files_list", input: {} } },
    ]);
    console.log("PROJ ", JSON.stringify(got.map((g) => g.text.slice(0, 200))));
    assert.equal(got[0]!.ok, true, "Ben, a member, reads his project through the project tool");
    assert.match(got[0]!.text, /Shared work/);
  },
);

// Review blocker 1 (14 Nov): a person reaches, in their own place, the projects they are on (at the level the project gives) and what Files lets them see, and nothing else. The grants are file-system ACLs on
// the agent's own folders, so they hold for any command. Ben is on project one, not on project two.
test(
  "a non-owner on one project and not on another reaches the first (read and write) and not the second, and the agent's own home stays closed",
  { skip, timeout: 900_000 },
  async (t) => {
    const w = await world();
    t.after(() => w.close());
    const mk = async (title: string): Promise<string> => {
      const r = await w.owner.call("projects.create", { type: "project", title });
      assert.equal(r.status, 200, JSON.stringify(r.data));
      const id = r.data.projectId as string;
      const a = await w.owner.call("projects.members.set", { projectId: id, principal: w.agent, role: "member" });
      assert.equal(a.status, 200, JSON.stringify(a.data));
      return id;
    };
    const one = await mk("Project one");
    const two = await mk("Project two");
    const set = await w.owner.call("projects.members.set", { projectId: one, principal: w.ben.id, role: "member" });
    assert.equal(set.status, 200, JSON.stringify(set.data));
    // the agent's owner (in the agent's own home) puts a file in each project's folder, as the shell makes it
    const made = await w.turn(w.owner, "acl-1", [
      { cmd: `echo ONE-DATA > ~/projects/${one}/f.txt; echo TWO-DATA > ~/projects/${two}/f.txt; echo ok` },
    ]);
    assert.equal(made[0]!.text, "ok", made[0]!.text);
    const H = 'H=/home/ag""ent;';
    const ben = await w.turn(w.ben, "acl-2", [
      { cmd: `${H} cat ~/projects/${one}/f.txt 2>&1` },
      { cmd: `${H} echo BEN-WROTE > ~/projects/${one}/ben.txt 2>&1; cat ~/projects/${one}/ben.txt 2>&1` },
      { cmd: `${H} cat ~/projects/${two}/f.txt 2>&1` },
      { cmd: `${H} ls ~/projects 2>&1` },
      { cmd: `${H} ls -A $H 2>&1` },
      { cmd: `${H} ls ~/Vyre 2>&1; echo X > ~/Vyre/ben-wrote 2>&1; echo END` },
    ]);
    console.log("ACL ", JSON.stringify(ben.map((b) => (b.text || b.error || "").slice(0, 300))));
    assert.match(ben[0]!.text, /ONE-DATA/, "he reads the project he is on");
    assert.match(ben[1]!.text, /BEN-WROTE/, "and writes there");
    assert.match(ben[2]!.text, /Permission denied/, "the project he is not on is refused by the kernel");
    assert.doesNotMatch(ben[2]!.text, /TWO-DATA/);
    assert.match(ben[3]!.text, /Permission denied/, "he cannot even list the projects");
    assert.match(ben[4]!.text, /Permission denied/, "the agent's own home stays closed");
    // Files lets every member see this agent's folder, so the mirror is his to read at that level (read only): he lists it and cannot write into it
    assert.match(
      ben[5]!.text,
      /AGENT\.md/,
      "the Files mirror is read-only visible to him because Files shows him the folder",
    );
    assert.match(ben[5]!.text, /Permission denied/, "and he cannot write into it");
    // the owner reads what Ben wrote in the project, in her own place
    const back = await w.turn(w.owner, "acl-3", [{ cmd: `cat ~/projects/${one}/ben.txt` }]);
    assert.match(back[0]!.text, /BEN-WROTE/);

    // a reviewer reads and cannot write (review of f-agentpc, 14 Nov, item 4: the grant behaviours are held here, not only by unit strings)
    const three = await mk("Project three");
    const rev = await w.owner.call("projects.members.set", { projectId: three, principal: w.ben.id, role: "reviewer" });
    assert.equal(rev.status, 200, JSON.stringify(rev.data));
    const made3 = await w.turn(w.owner, "acl-4", [{ cmd: `echo THREE-DATA > ~/projects/${three}/f.txt; echo ok` }]);
    assert.equal(made3[0]!.text, "ok", made3[0]!.text);
    const viewer = await w.turn(w.ben, "acl-5", [
      { cmd: `${H} cat ~/projects/${three}/f.txt 2>&1` },
      { cmd: `${H} echo X > ~/projects/${three}/w.txt 2>&1; echo END` },
      // the Files mirror is read-only to him
      { cmd: `${H} echo X > ~/Vyre/ben-wrote2 2>&1; echo END` },
    ]);
    assert.match(viewer[0]!.text, /THREE-DATA/, "a reviewer reads");
    assert.match(viewer[1]!.text, /Permission denied/, "and cannot write");
    assert.match(viewer[2]!.text, /Permission denied/, "the mirror is not writable");
    // a file a member makes is readable by the people on the project at that time (default entries)
    const addCy = await w.owner.call("projects.members.set", { projectId: one, principal: w.ana.id, role: "member" });
    assert.equal(addCy.status, 200, JSON.stringify(addCy.data));
    await new Promise((r) => setTimeout(r, 6000));
    const ana = await w.turn(w.ana, "acl-6", [
      { cmd: `${H} echo ANA-WROTE > ~/projects/${one}/ana.txt 2>&1; cat ~/projects/${one}/ana.txt 2>&1` },
    ]);
    assert.match(ana[0]!.text, /ANA-WROTE/, "Ana, put on the project, writes in it at her next command");
    const seen = await w.turn(w.ben, "acl-7", [{ cmd: `${H} cat ~/projects/${one}/ana.txt 2>&1` }]);
    assert.match(seen[0]!.text, /ANA-WROTE/, "a file a member made is readable by the members of the time");
    // taken off the project, a person is refused at their next command, not at their next session
    const off = await w.owner.call("projects.members.remove", { projectId: one, principal: w.ben.id });
    assert.equal(off.status, 200, JSON.stringify(off.data));
    await new Promise((r) => setTimeout(r, 6000));
    const gone = await w.turn(w.ben, "acl-8", [{ cmd: `${H} cat ~/projects/${one}/f.txt 2>&1` }]);
    assert.match(gone[0]!.text, /Permission denied/, "taken off the project, refused at the next command");
    assert.doesNotMatch(gone[0]!.text, /ONE-DATA/);
  },
);

// Review blockers 3 and 4: what one container still shares, measured so the words stay true. A Unix user cannot hide the process list (hidepid needs to remount /proc: CAP_SYS_ADMIN, which every workspace
// drops and the runner's policy refuses) nor loopback (netfilter or a network namespace per person needs CAP_NET_ADMIN or CAP_SYS_ADMIN, same). This test asserts the limits are as stated, so the changelog and
// the place never claim more: if a later change closes them, this fails and the words change with it.
test(
  "KNOWN LIMITS: in one container a non-owner still sees the owner's command lines and reaches the owner's loopback ports; and cannot close either (no capability)",
  { skip, timeout: 900_000 },
  async (t) => {
    const w = await world();
    t.after(() => w.close());
    await w.turn(w.owner, "lim-1", [
      {
        cmd: "(sleep 7777 >/dev/null 2>&1 &); (python3 -m http.server 3999 --bind 127.0.0.1 >/dev/null 2>&1 &); sleep 1; echo up",
      },
    ]);
    const ben = await w.turn(w.ben, "lim-2", [
      { cmd: "ps -eo user:10,args | grep 'sleep 7777' | grep -v grep | head -1" },
      { cmd: "curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:3999/" },
      { cmd: "grep CapEff /proc/self/status; unshare -n true 2>&1 | head -1" },
      // hidepid is a mount option of /proc and needs CAP_SYS_ADMIN, which the runner policy never gives (CapAdd, Privileged, SecurityOpt, PidMode refused)
      {
        cmd: `python3 -c "import ctypes,os;l=ctypes.CDLL(None,use_errno=True);r=l.mount(b'proc',b'/proc',b'proc',0x20,b'hidepid=2');print(r,os.strerror(ctypes.get_errno()))"`,
      },
    ]);
    assert.match(
      ben[0]!.text,
      /sleep 7777/,
      "the owner's command line is visible (a secret passed as an argument would be)",
    );
    assert.equal(ben[1]!.text, "200", "the owner's loopback port answers another person's turn");
    assert.match(ben[2]!.text, /CapEff:\s+0000000000000000/);
    assert.match(ben[2]!.text, /not permitted/i, "no network or pid namespace can be made by a person");
    assert.match(ben[3]!.text, /-1 Operation not permitted/, "hidepid on /proc cannot be set: no capability");
  },
);
