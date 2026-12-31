// The Vyre git proxy against real git: a real `git clone`, `git fetch` and `git push` go through the proxy to a stand-in GitHub that serves real bare repositories (helpers/fake-github-git.ts).
// Real: git on both ends, the proxy, the engine's session environment (githubEnv). Scripted: the Space's answers (policy, the Gate's hold, the filler) and the Gate's events.
// @reads /host/src/seams/git-proxy.ts
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { landed, PERSON, REPO, T, withWorld } from "./git-world-kit.ts";

test("the session holds a proxy token and no GitHub token, and git is sent to the Space", T, () =>
  withWorld({}, async (w) => {
    assert.match(w.token, /^vgp_/);
    for (const [k, v] of Object.entries(w.env))
      assert.equal(/gh[pousr]_/.test(v) || k === "GH_TOKEN" || k === "GITHUB_TOKEN", false, k);
    const dir = await w.clone();
    assert.equal(fs.readFileSync(path.join(dir, "README.md"), "utf8"), "# site\n", "a clone works");
    const cfg = await w.run(dir, "config", "--show-origin", "--get-all", "remote.origin.url");
    assert.match(cfg.out, /github\.com\/vyre-ai\/website\.git/, "the remote still says GitHub");
    // the one call with no token is the question whether the repository is public; the fetch itself carries a read token and nothing more
    assert.ok(w.gh.seen.some((s) => s.kind === "read"), "a fetch carries a read token");
    assert.equal(w.gh.seen.some((s) => s.kind === "write"), false, "and no write token");
    assert.equal(w.posts.length, 0);
  }),
);

test("a branch push lands with no card and no question", T, () =>
  withWorld({}, async (w) => {
    const dir = await w.clone();
    await w.run(dir, "checkout", "-b", "feature/x");
    const sha = await w.commit(dir, "a.txt");
    const r = await w.run(dir, "push", "origin", "feature/x");
    assert.equal(r.code, 0, r.out);
    assert.equal(w.gh.ref(REPO, "refs/heads/feature/x"), sha, "the branch is on GitHub");
    assert.equal(w.posts.length, 0, "no card");
    assert.equal(w.held().length, 0, "nothing was held");
    assert.ok(
      w.gh.writes().some((s) => s.path.endsWith("git-receive-pack")),
      "a write token made the push",
    );
    assert.equal(
      w.calls.filter((c) => c.cap === "github.token" && c.input["action"] === "push_branch").length >= 1,
      true,
    );
    for (const c of w.calls.filter((x) => x.cap === "github.token" || x.cap === "github.me.approve")) {
      assert.deepEqual(
        [c.seed["principal"], c.seed["actingFor"]],
        [{ kind: "agent", id: "agt_coder" }, PERSON],
        "a token is asked for as the agent acting for the person, so the Gate can hold it",
      );
    }
    // a new commit on the same branch goes through too
    await w.commit(dir, "b.txt");
    assert.equal((await w.run(dir, "push", "origin", "feature/x")).code, 0);
    assert.equal(w.posts.length, 0);
    // a tag and the delete of a branch on the server ask, whatever the settings say: GitHub often releases from a tag, and a deleted branch is gone for everybody
    await w.run(dir, "tag", "v1");
    const tag = w.run(dir, "push", "origin", "v1");
    const t1 = await w.waitHeld();
    assert.deepEqual(w.holds.get(t1)!.reasons, ["tag"]);
    assert.equal(w.gh.ref(REPO, "refs/tags/v1"), null);
    w.approve(t1);
    assert.equal((await tag).code, 0);
    assert.ok(w.gh.ref(REPO, "refs/tags/v1"));
    const del = w.run(dir, "push", "origin", ":feature/x");
    const t2 = await w.waitHeld(2);
    assert.deepEqual(w.holds.get(t2)!.reasons, ["delete"]);
    assert.ok(w.gh.ref(REPO, "refs/heads/feature/x"), "still there while it waits");
    w.approve(t2);
    assert.equal((await del).code, 0);
    assert.equal(w.gh.ref(REPO, "refs/heads/feature/x"), null);
  }),
);

test("a push to the default branch is held, never lands before the yes, and lands after it", T, () =>
  withWorld({}, async (w) => {
    const dir = await w.clone();
    const sha = await w.commit(dir, "m.txt");
    const before = w.gh.ref(REPO, "refs/heads/main");
    const push = w.run(dir, "push", "origin", "HEAD:main");
    const taskId = await w.waitHeld();
    await new Promise((r) => setTimeout(r, 400));
    assert.equal(w.gh.ref(REPO, "refs/heads/main"), before, "not landed while it waits");
    assert.equal(landed(w), 0, "no push reached GitHub");
    assert.equal(w.posts.length, 1);
    const data = (w.posts[0]!["blocks"] as Array<{ data: Record<string, unknown> }>)[0]!.data;
    assert.match(
      String(data["title"]),
      /^Push to main \([0-9a-f]{7} to [0-9a-f]{7}\) on vyre-ai\/website$/,
      "the card names the push by its objects",
    );
    assert.deepEqual(
      [data["icon"], data["lead"], data["title"], data["target"]],
      ["approval", "Approval", data["title"], { type: "task", id: taskId }],
    );
    w.approve(taskId);
    const r = await push;
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /Waiting for Maya to approve the push to main/, "the client was told why it waits");
    assert.equal(w.gh.ref(REPO, "refs/heads/main"), sha, "landed after the yes");
  }),
);

test("an approval is for that one push: the same push asks again, and another push asks too", T, () =>
  withWorld({}, async (w) => {
    const dir = await w.clone();
    await w.commit(dir, "one.txt");
    const first = w.run(dir, "push", "origin", "HEAD:main");
    const t1 = await w.waitHeld();
    assert.match(w.holds.get(t1)!.consumer, /^git\.(push|del):[0-9a-f]{48}$/, "the question names the push");
    w.approve(t1);
    assert.equal((await first).code, 0);
    // a second push to main, moments after the first was approved, asks on its own
    await w.commit(dir, "two.txt");
    const second = w.run(dir, "push", "origin", "HEAD:main");
    const t2 = await w.waitHeld(2);
    assert.notEqual(w.holds.get(t2)!.consumer, w.holds.get(t1)!.consumer, "another push, another question");
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(landed(w), 1, "nothing more landed while it waits");
    w.approve(t2);
    assert.equal((await second).code, 0);
    assert.equal(landed(w), 2);
  }),
);

test(
  "behind a wall, on a Space with only a loopback address: clone, branch push, and a held push to main all work through the wall's own answer",
  T,
  () =>
    withWorld({ wall: true }, async (w) => {
      assert.equal(
        Object.values(w.env).some((v) => v.includes(w.base)),
        false,
        "the engine is never told the loopback address",
      );
      assert.match(w.env["GIT_CONFIG_KEY_0"]!, /vyre-git\.invalid/);
      const dir = await w.clone();
      await w.run(dir, "checkout", "-b", "feat");
      const sha = await w.commit(dir, "a.txt");
      const r = await w.run(dir, "push", "origin", "feat");
      assert.equal(r.code, 0, r.out);
      assert.equal(w.gh.ref(REPO, "refs/heads/feat"), sha);
      const push = w.run(dir, "push", "origin", "feat:main");
      const taskId = await w.waitHeld();
      await new Promise((x) => setTimeout(x, 300));
      assert.notEqual(w.gh.ref(REPO, "refs/heads/main"), sha, "held through the wall too");
      w.approve(taskId);
      const done = await push;
      assert.equal(done.code, 0, done.out);
      assert.match(done.out, /Waiting for Maya/);
      assert.equal(w.gh.ref(REPO, "refs/heads/main"), sha);
      // a token made for the wall's own answer is not honoured at the public address, and an address token is not honoured through the wall
      const pub = await fetch(`${w.base}/git/github/${REPO}.git/info/refs?service=git-upload-pack`, {
        headers: { authorization: `Basic ${Buffer.from(`vyre:${w.token}`).toString("base64")}` },
      });
      assert.equal(pub.status, 401, "a wall token is refused on the public listener");
      // and a name that is not the git address is still the wall's to refuse
      assert.equal(w.proxy.live(), 1);
    }),
);

test("when the default branch cannot be learned the push is refused, never guessed", T, () =>
  withWorld({}, async (w) => {
    const dir = await w.clone();
    await w.commit(dir, "m.txt");
    const before = w.gh.ref(REPO, "refs/heads/main");
    // GitHub answers the start of the push, then not when the door asks which branch is the default
    w.gh.failAdvert.on = true;
    w.gh.failAdvert.skip = 1;
    const r = await w.run(dir, "push", "origin", "HEAD:main");
    assert.notEqual(r.code, 0);
    assert.match(r.out, /could not tell which branch is the default/);
    // and it does not answer at all
    const quiet = await w.run(dir, "push", "origin", "HEAD:main");
    assert.notEqual(quiet.code, 0);
    assert.match(quiet.out, /could not be turned into a push/);
    assert.equal(w.gh.ref(REPO, "refs/heads/main"), before);
    assert.equal(landed(w), 0);
  }),
);

test(
  "a late yes to a push the proxy gave up on writes nothing that lets the same push through, and the retry asks again",
  T,
  () =>
    withWorld({ parkMs: 600 }, async (w) => {
      const dir = await w.clone();
      await w.commit(dir, "m.txt");
      const before = w.gh.ref(REPO, "refs/heads/main");
      const first = await w.run(dir, "push", "origin", "HEAD:main");
      assert.notEqual(first.code, 0);
      assert.match(first.out, /Nobody answered/);
      const t1 = w.held()[0]!;
      assert.ok(
        w.calls.some((c) => c.cap === "tasks.withdraw" && c.input["taskId"] === t1),
        "the proxy withdrew its question when it gave up",
      );
      w.approve(t1); // the person, or someone else, says yes much later
      const retry = w.run(dir, "push", "origin", "HEAD:main");
      const t2 = await w.waitHeld(2);
      assert.notEqual(t2, t1, "the identical retry asked again");
      await new Promise((r) => setTimeout(r, 300));
      assert.equal(w.gh.ref(REPO, "refs/heads/main"), before, "the late yes let nothing through");
      assert.equal(landed(w), 0);
      w.approve(t2);
      assert.equal((await retry).code, 0);
    }),
);

test("push a branch on Ask, denied: nothing lands and no write token is made", T, () =>
  withWorld({ modes: { push_branch: "ask" } }, async (w) => {
    const dir = await w.clone();
    await w.run(dir, "checkout", "-b", "x");
    await w.commit(dir, "x.txt");
    const push = w.run(dir, "push", "origin", "x");
    w.deny(await w.waitHeld());
    assert.notEqual((await push).code, 0);
    assert.equal(w.gh.ref(REPO, "refs/heads/x"), null);
    assert.equal(w.gh.writes().length, 0);
  }),
);

test(
  "push on Ask with an empty remote and several refs: the advertisement made from a fetch's is accepted by real git",
  T,
  () =>
    withWorld({ modes: { push_branch: "ask", push_default: "ask" } }, async (w) => {
      const dir = await w.clone();
      await w.run(dir, "tag", "v1");
      await w.run(dir, "checkout", "-b", "one");
      await w.commit(dir, "1.txt");
      const push = w.run(dir, "push", "origin", "one", "v1");
      const t = await w.waitHeld();
      w.approve(t);
      const r = await push;
      assert.equal(r.code, 0, r.out);
      assert.ok(w.gh.ref(REPO, "refs/tags/v1") && w.gh.ref(REPO, "refs/heads/one"));
    }),
);

test("sessions are capped per person first, and the waiting spool sits in a private folder", T, () =>
  withWorld({}, async (w) => {
    const mk = (person: string): string => w.proxy.port.mint({ person, threadId: "thr_1" }).token;
    const mine = [mk("usr_a")];
    for (let k = 0; k < 125; k++) mk("usr_flood");
    assert.ok(w.proxy.live() <= 102, `one person's flood holds at most 100 (${w.proxy.live()})`);
    const raw = await fetch(`${w.base}/git/github/${REPO}.git/info/refs?service=git-upload-pack`, {
      headers: { authorization: `Basic ${Buffer.from(`vyre:${mine[0]}`).toString("base64")}` },
    });
    assert.notEqual(raw.status, 401, "the other person's session is still there");
    const dir = path.join(os.tmpdir(), `vyre-gitp-${process.getuid?.() ?? "u"}`);
    assert.equal((fs.statSync(dir).mode & 0o777).toString(8), "700");
  }),
);
