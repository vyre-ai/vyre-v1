// The Vyre git proxy against real git: which repositories a chat may open, and the pushes that always ask (overwritten history, automatic jobs, no clear answer).
// @reads /host/src/seams/git-proxy.ts
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { other, OTHER, REPO, SAID, T, withWorld } from "./git-world-kit.ts";

test("a public repository is cloned without a question and without a sign-in, and a push to it asks", T, () =>
  withWorld({ open: [OTHER] }, async (w) => {
    w.chat.connected = false;
    const r = await other(w);
    assert.equal(r.code, 0, r.out);
    assert.equal(w.held().length, 0);
    assert.ok(
      w.gh.seen.every((s) => s.kind === "none"),
      "no token of the person went out",
    );
    const dir = path.join(w.tmp, "other");
    await w.run(dir, "checkout", "-b", "idea");
    const sha = await w.commit(dir, "a.txt");
    const refused = await w.run(dir, "push", "origin", "idea");
    assert.notEqual(refused.code, 0);
    assert.match(refused.out, /Your GitHub is not connected/);
    w.chat.connected = true;
    const push = w.run(dir, "push", "origin", "idea");
    const id = await w.waitHeld();
    assert.deepEqual(w.holds.get(id)!.reasons, ["public"]);
    assert.match(JSON.stringify(w.posts[0]), /which anybody can read/);
    assert.equal(w.gh.ref(OTHER, "refs/heads/idea"), null);
    w.approve(id);
    assert.equal((await push).code, 0);
    assert.equal(w.gh.ref(OTHER, "refs/heads/idea"), sha);
  }),
);

test("a private repository outside the project asks once in this chat, and a no opens nothing", T, () =>
  withWorld({}, async (w) => {
    const no = other(w, "no");
    w.deny(await w.waitHeld());
    assert.notEqual((await no).code, 0);
    assert.equal(
      w.gh.seen.some((s) => s.path.includes(OTHER) && s.kind !== "none"),
      false,
      "no token was used for it",
    );
    const yes = other(w);
    const id = await w.waitHeld(2);
    assert.match(JSON.stringify(w.posts[1]), /Let this chat use other-org\/tools/);
    w.approve(id);
    const r = await yes;
    assert.equal(r.code, 0, r.out);
    // the same chat goes on without a second question
    assert.equal((await w.run(path.join(w.tmp, "other"), "fetch")).code, 0);
    assert.equal((await other(w, "again")).code, 0);
    assert.equal(w.held().length, 2);
    // somebody new in the chat was not part of that yes
    w.chat.members.push("usr_tom");
    const third = other(w, "third");
    w.deny(await w.waitHeld(3));
    assert.notEqual((await third).code, 0);
  }),
);

test("a repository the person named in the chat is open, one that somebody or something else named is not", T, () =>
  withWorld({}, async (w) => {
    w.chat.said = [SAID(`please look at https://github.com/${OTHER}`)];
    const r = await other(w);
    assert.equal(r.code, 0, r.out);
    assert.equal(w.held().length, 0);
    for (const [i, said] of [
      SAID(OTHER, { author: { kind: "agent", id: "agt_coder" } }),
      SAID(OTHER, { author: { kind: "person", id: "usr_tom" } }),
      SAID(OTHER, { blocks: [{ type: "helper" }] }),
      SAID(OTHER, { via: { kind: "automation" } }),
      SAID(`${OTHER}-two`),
    ].entries()) {
      w.chat.said = [said];
      const c = other(w, `n${i}`);
      w.deny(await w.waitHeld(i + 1));
      assert.notEqual((await c).code, 0, JSON.stringify(said));
    }
    // in a chat with other people a name is not enough: they would read it too
    w.chat.said = [SAID(OTHER)];
    w.chat.members.push("usr_tom");
    const shared = other(w, "shared");
    w.deny(await w.waitHeld(6));
    assert.notEqual((await shared).code, 0);
  }),
);

test("an address in the project folder opens nothing: the chat asks, however it got there", T, () =>
  withWorld({}, async (w) => {
    // the folder lists both repositories as its remotes, and nobody has named either one in the chat
    w.chat.said = [];
    const c = other(w);
    w.deny(await w.waitHeld());
    assert.notEqual((await c).code, 0);
    assert.match(JSON.stringify(w.posts[0]), /Let this chat use other-org\/tools/);
  }),
);

test("a person who can not open the chat any more gets nothing private from it, not even a push already approved", T, () =>
  withWorld({}, async (w) => {
    const dir = await w.clone();
    await w.commit(dir, "m.txt");
    const before = w.gh.ref(REPO, "refs/heads/main");
    const push = w.run(dir, "push", "origin", "HEAD:main");
    const id = await w.waitHeld();
    w.chat.gone = true;
    w.approve(id);
    const r = await push;
    assert.notEqual(r.code, 0);
    assert.match(r.out, /can not be opened any more/);
    assert.equal(w.gh.ref(REPO, "refs/heads/main"), before);
    assert.notEqual((await w.run(dir, "fetch")).code, 0);
  }),
);

// ---- what a person can not take back

test("overwriting history asks even under Always, on a branch and on the default branch, and says so", T, () =>
  withWorld({ modes: { push_default: "always" } }, async (w) => {
    const dir = await w.clone();
    await w.run(dir, "checkout", "-b", "feat");
    const one = await w.commit(dir, "a.txt");
    assert.equal((await w.run(dir, "push", "origin", "feat")).code, 0);
    await w.run(dir, "reset", "--hard", "HEAD~1");
    const two = await w.commit(dir, "b.txt");
    const forced = w.run(dir, "push", "--force", "origin", "feat");
    const t1 = await w.waitHeld();
    assert.deepEqual(w.holds.get(t1)!.reasons, ["forced"]);
    assert.match(JSON.stringify(w.posts[0]), /overwriting history/);
    assert.equal(w.gh.ref(REPO, "refs/heads/feat"), one, "nothing lost while it waits");
    w.approve(t1);
    assert.equal((await forced).code, 0);
    assert.equal(w.gh.ref(REPO, "refs/heads/feat"), two);
    // only going back, with no new commit to send
    await w.run(dir, "reset", "--hard", "HEAD~1");
    const back = w.run(dir, "push", "--force", "origin", "feat");
    const t2 = await w.waitHeld(2);
    assert.deepEqual(w.holds.get(t2)!.reasons, ["forced"]);
    w.deny(t2);
    assert.notEqual((await back).code, 0);
    assert.equal(w.gh.ref(REPO, "refs/heads/feat"), two);
    // a history with no common start, over the default branch
    const main = w.gh.ref(REPO, "refs/heads/main");
    await w.run(dir, "checkout", "--orphan", "fresh");
    await w.commit(dir, "c.txt");
    const over = w.run(dir, "push", "--force", "origin", "fresh:main");
    const t3 = await w.waitHeld(3);
    assert.deepEqual(w.holds.get(t3)!.reasons, ["forced"]);
    w.deny(t3);
    assert.notEqual((await over).code, 0);
    assert.equal(w.gh.ref(REPO, "refs/heads/main"), main);
  }),
);

test("a push that changes the automatic jobs asks, and later pushes that leave them alone do not", T, () =>
  withWorld({}, async (w) => {
    const dir = await w.clone();
    await w.run(dir, "checkout", "-b", "ci");
    fs.mkdirSync(path.join(dir, ".github", "workflows"), { recursive: true });
    await w.commit(dir, ".github/workflows/ci.yml", "on: push\n");
    const push = w.run(dir, "push", "origin", "ci");
    const id = await w.waitHeld();
    assert.deepEqual(w.holds.get(id)!.reasons, ["jobs"]);
    assert.match(JSON.stringify(w.posts[0]), /changing its automatic jobs/);
    w.approve(id);
    assert.equal((await push).code, 0);
    // changed in one commit and taken out in the next: GitHub runs what the branch ends with, so nothing changes. A branch that ends at the one between does change it, and asks
    await w.run(dir, "checkout", "-b", "sly", "origin/main");
    fs.mkdirSync(path.join(dir, ".github", "workflows"), { recursive: true });
    const between = await w.commit(dir, ".github/workflows/x.yml", "on: push\n");
    await w.run(dir, "rm", "-r", ".github");
    await w.commit(dir, "z.txt");
    const gone = await w.run(dir, "push", "origin", "sly");
    assert.equal(gone.code, 0, gone.out);
    assert.equal(w.held().length, 1);
    const sly = w.run(dir, "push", "origin", `${between}:refs/heads/between`);
    const t2 = await w.waitHeld(2);
    assert.deepEqual(w.holds.get(t2)!.reasons, ["jobs"]);
    w.deny(t2);
    assert.notEqual((await sly).code, 0);
    // ordinary work beside it
    await w.run(dir, "checkout", "-b", "plain", "origin/main");
    await w.commit(dir, "p.txt");
    const plain = await w.run(dir, "push", "origin", "plain");
    assert.equal(plain.code, 0, plain.out);
    assert.equal(w.held().length, 2);
  }),
);

test("a push GitHub gives no clear answer about asks, and says it could not be checked", T, () =>
  withWorld({}, async (w) => {
    const dir = await w.clone();
    await w.run(dir, "checkout", "-b", "feat");
    await w.commit(dir, "a.txt");
    assert.equal((await w.run(dir, "push", "origin", "feat")).code, 0);
    await w.run(dir, "reset", "--hard", "HEAD~1");
    await w.commit(dir, "b.txt");
    w.gh.failApi.on = true;
    const push = w.run(dir, "push", "--force", "origin", "feat");
    const id = await w.waitHeld();
    assert.ok(w.holds.get(id)!.reasons!.includes("unknown"), JSON.stringify(w.holds.get(id)));
    w.deny(id);
    assert.notEqual((await push).code, 0);
  }),
);
