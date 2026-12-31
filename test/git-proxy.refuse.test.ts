// The Vyre git proxy against real git: every way a push or a request is turned away or held back (a no, no answer, Never, mixed refs, deleting, a wrong token, a push that cannot be read), and large ones.
// @reads /host/src/seams/git-proxy.ts
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { landed, REPO, T, withWorld, world } from "./git-world-kit.ts";
import type { World } from "./git-world-kit.ts";

test("a no leaves GitHub untouched and git says so", T, () =>
  withWorld({}, async (w) => {
    const dir = await w.clone();
    await w.commit(dir, "m.txt");
    const before = w.gh.ref(REPO, "refs/heads/main");
    const push = w.run(dir, "push", "origin", "HEAD:main");
    w.deny(await w.waitHeld());
    const r = await push;
    assert.notEqual(r.code, 0);
    assert.match(r.out, /rejected/, r.out);
    assert.match(r.out, /The push to main was not approved/);
    assert.equal(w.gh.ref(REPO, "refs/heads/main"), before);
    assert.equal(landed(w), 0, "no push reached GitHub with a write token");
  }),
);

test("no answer in time leaves GitHub untouched and git says so", T, () =>
  withWorld({ parkMs: 700 }, async (w) => {
    const dir = await w.clone();
    await w.commit(dir, "m.txt");
    const before = w.gh.ref(REPO, "refs/heads/main");
    const r = await w.run(dir, "push", "origin", "HEAD:main");
    assert.notEqual(r.code, 0);
    assert.match(r.out, /Nobody answered/);
    assert.equal(w.gh.ref(REPO, "refs/heads/main"), before);
    assert.equal(landed(w), 0);
  }),
);

test("Never refuses in the person's words", T, () =>
  withWorld({ modes: { push_default: "never" } }, async (w) => {
    const dir = await w.clone();
    await w.commit(dir, "m.txt");
    const r = await w.run(dir, "push", "origin", "HEAD:main");
    assert.notEqual(r.code, 0);
    assert.match(
      r.out,
      /You set GitHub to never let anything push to the default branch\. Change it in Settings, GitHub\./,
    );
    assert.equal(w.held().length, 0, "nothing to ask: the answer is already no");
    assert.equal(landed(w), 0);
    // and a branch still goes through under the same settings
    await w.run(dir, "checkout", "-b", "ok");
    await w.commit(dir, "b.txt");
    assert.equal((await w.run(dir, "push", "origin", "ok")).code, 0);
  }),
);

test("mixed refs are all or nothing: a held default branch keeps the branch off too", T, () =>
  withWorld({}, async (w) => {
    const dir = await w.clone();
    await w.run(dir, "checkout", "-b", "feat");
    const sha = await w.commit(dir, "f.txt");
    const before = w.gh.ref(REPO, "refs/heads/main");
    const push = w.run(dir, "push", "origin", "feat", "feat:main");
    w.deny(await w.waitHeld());
    const r = await push;
    assert.notEqual(r.code, 0);
    assert.equal(w.gh.ref(REPO, "refs/heads/feat"), null, "the branch did not land either");
    assert.equal(w.gh.ref(REPO, "refs/heads/main"), before);
    assert.equal(landed(w), 0);
    // the same push, approved: both land
    const again = w.run(dir, "push", "origin", "feat", "feat:main");
    const second = await w.waitHeld(2);
    w.approve(second);
    assert.equal((await again).code, 0);
    assert.equal(w.gh.ref(REPO, "refs/heads/feat"), sha);
    assert.equal(w.gh.ref(REPO, "refs/heads/main"), sha);
  }),
);

test("deleting the default branch is held even when the settings say Always", T, () =>
  withWorld({ modes: { push_default: "always" } }, async (w) => {
    const dir = await w.clone();
    // a push to main under Always goes through with no question
    const sha = await w.commit(dir, "m.txt");
    assert.equal((await w.run(dir, "push", "origin", "HEAD:main")).code, 0);
    assert.equal(w.gh.ref(REPO, "refs/heads/main"), sha);
    assert.equal(w.held().length, 0);
    // a delete waits
    const del = w.run(dir, "push", "origin", ":main");
    const taskId = await w.waitHeld();
    assert.equal(w.holds.get(taskId)!.action, "push_default");
    assert.equal(w.posts.length, 1);
    assert.equal(
      (w.posts[0]!["blocks"] as Array<{ data: Record<string, unknown> }>)[0]!.data["title"]
        ?.toString()
        .replace(/ \(was [0-9a-f]{7}\)/, ""),
      "Delete main on vyre-ai/website",
    );
    assert.equal(w.gh.ref(REPO, "refs/heads/main"), sha, "still there while it waits");
    w.deny(taskId);
    assert.notEqual((await del).code, 0);
    assert.equal(w.gh.ref(REPO, "refs/heads/main"), sha);
    // a yes lets it through
    const again = w.run(dir, "push", "origin", ":main");
    const second = await w.waitHeld(2);
    w.approve(second);
    assert.equal((await again).code, 0);
    assert.equal(w.gh.ref(REPO, "refs/heads/main"), null);
  }),
);

test("the default branch is what GitHub calls it, not what the client says", T, () =>
  withWorld({ branch: "trunk" }, async (w) => {
    const dir = await w.clone();
    await w.run(dir, "checkout", "-b", "main");
    await w.commit(dir, "a.txt");
    assert.equal(
      (await w.run(dir, "push", "origin", "main")).code,
      0,
      "a branch named main is a branch when trunk is the default",
    );
    assert.equal(w.held().length, 0);
    const t = await w.run(dir, "checkout", "trunk");
    assert.equal(t.code, 0, t.out);
    await w.commit(dir, "t.txt");
    const push = w.run(dir, "push", "origin", "trunk");
    const taskId = await w.waitHeld();
    assert.equal(w.holds.get(taskId)!.action, "push_default");
    w.approve(taskId);
    assert.equal((await push).code, 0);
  }),
);

test("a large pack is streamed through", T, () =>
  withWorld({}, async (w) => {
    const dir = await w.clone();
    await w.run(dir, "checkout", "-b", "big");
    fs.writeFileSync(path.join(dir, "big.bin"), (await import("node:crypto")).randomBytes(12 * 1024 * 1024));
    await w.run(dir, "add", ".");
    assert.equal((await w.run(dir, "commit", "-m", "big")).code, 0);
    const r = await w.run(dir, "push", "origin", "big");
    assert.equal(r.code, 0, r.out);
    assert.ok(w.gh.ref(REPO, "refs/heads/big"));
    const back = await w.run(
      w.tmp,
      "clone",
      "--branch",
      "big",
      `https://github.com/${REPO}.git`,
      path.join(w.tmp, "again"),
    );
    assert.equal(back.code, 0, back.out);
    assert.equal(fs.statSync(path.join(w.tmp, "again", "big.bin")).size, 12 * 1024 * 1024);
  }),
);

test(
  "a large push to the default branch waits with its pack unsent, then lands after the yes or is dropped after the no",
  T,
  () =>
    withWorld({}, async (w) => {
      const dir = await w.clone();
      fs.writeFileSync(path.join(dir, "big.bin"), (await import("node:crypto")).randomBytes(10 * 1024 * 1024));
      await w.run(dir, "add", ".");
      assert.equal((await w.run(dir, "commit", "-m", "big")).code, 0);
      const sha = (await w.run(dir, "rev-parse", "HEAD")).out.trim();
      const before = w.gh.ref(REPO, "refs/heads/main");
      const no = w.run(dir, "push", "origin", "HEAD:main");
      w.deny(await w.waitHeld());
      const denied = await no;
      assert.notEqual(denied.code, 0);
      assert.match(denied.out, /not approved/);
      assert.equal(w.gh.ref(REPO, "refs/heads/main"), before);
      const yes = w.run(dir, "push", "origin", "HEAD:main");
      const second = await w.waitHeld(2);
      await w.pastRequestTimeout();
      assert.equal(w.gh.ref(REPO, "refs/heads/main"), before, "the pack waits too");
      w.approve(second);
      const r = await yes;
      assert.equal(r.code, 0, r.out);
      assert.equal(w.gh.ref(REPO, "refs/heads/main"), sha);
      assert.equal(landed(w), 1);
    }),
);

// ---- the door itself, with raw requests

async function raw(
  w: World,
  method: string,
  p: string,
  o: { auth?: string | null; headers?: Record<string, string>; body?: Buffer } = {},
): Promise<{ status: number; text: string }> {
  return new Promise((done, fail) => {
    const headers: Record<string, string> = { ...(o.headers ?? {}) };
    const auth = o.auth === undefined ? `Basic ${Buffer.from(`vyre:${w.token}`).toString("base64")}` : o.auth;
    if (auth) headers["authorization"] = auth;
    const req = http.request(w.base + p, { method, headers, agent: false }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => done({ status: res.statusCode ?? 0, text: Buffer.concat(chunks).toString("latin1") }));
    });
    req.on("error", fail);
    if (o.body) req.write(o.body);
    req.end();
  });
}
const pkt = (s: string): Buffer =>
  Buffer.concat([Buffer.from((s.length + 4).toString(16).padStart(4, "0")), Buffer.from(s)]);
const A = "a".repeat(40),
  B = "b".repeat(40);
const PUSH = { "content-type": "application/x-git-receive-pack-request" };

test("a request with no token, a wrong token, an ended token or another repository is turned away", T, () =>
  withWorld({ scope: [REPO] }, async (w) => {
    const adv = `/git/github/${REPO}.git/info/refs?service=git-upload-pack`;
    assert.equal((await raw(w, "GET", adv, { auth: null })).status, 401);
    assert.equal(
      (await raw(w, "GET", adv, { auth: `Basic ${Buffer.from("vyre:vgp_nope").toString("base64")}` })).status,
      401,
    );
    assert.equal(
      (await raw(w, "GET", adv, { auth: `Basic ${Buffer.from(`vyre:ghs_${"x".repeat(30)}`).toString("base64")}` }))
        .status,
      401,
      "a GitHub token is not a session",
    );
    assert.equal((await raw(w, "GET", adv)).status, 200);
    assert.equal((await raw(w, "GET", `/git/github/${REPO}.git/info/refs?service=git-receive-pack`)).status, 200);
    // another private repository asks the person first, and their no holds for the start of a push and for a push sent straight at the door
    const start = raw(w, "GET", "/git/github/other-org/secret.git/info/refs?service=git-receive-pack");
    w.deny(await w.waitHeld());
    assert.equal((await start).status, 403);
    assert.match((await start).text, /not approved/);
    const straight = raw(w, "POST", "/git/github/other-org/secret.git/git-receive-pack", {
      headers: PUSH,
      body: Buffer.concat([pkt(`${A} ${B} refs/heads/x\0 report-status`), Buffer.from("0000")]),
    });
    w.deny(await w.waitHeld(2));
    const told = await straight;
    assert.match(told.text, /ng refs\/heads\/x .*not approved/, "git shows a reason only when it comes in its own report");
    assert.equal(
      w.gh.seen.some((s) => s.path.includes("other-org") && s.kind !== "none"),
      false,
      "no credential went to another repository",
    );
    assert.equal((await raw(w, "GET", "/git/github/a/b/c.git/info/refs?service=git-upload-pack")).status, 404);
    w.proxy.port.revoke(w.token);
    assert.equal((await raw(w, "GET", adv)).status, 401, "revoked");
    assert.equal(w.proxy.live(), 0);
  }),
);

test("a push that cannot be read exactly is refused before GitHub hears of it", T, () =>
  withWorld({}, async (w) => {
    const url = `/git/github/${REPO}.git/git-receive-pack`;
    const refs = (): number => w.gh.seen.filter((s) => s.path.endsWith("/git-receive-pack")).length;
    const cases: Array<[string, Buffer, Record<string, string>, number]> = [
      ["not pkt-lines", Buffer.from("hello world, not a push"), PUSH, 400],
      ["a bad length", Buffer.from("zz00whatever"), PUSH, 400],
      ["a flush with a body behind it", Buffer.from("0000junk"), PUSH, 400],
      [
        "a bad ref",
        Buffer.concat([pkt(`${A} ${B} refs/heads/../main\0 report-status`), Buffer.from("0000")]),
        PUSH,
        400,
      ],
      [
        "a bad object name",
        Buffer.concat([pkt(`${A} xyz refs/heads/x\0 report-status`), Buffer.from("0000")]),
        PUSH,
        400,
      ],
      ["a push certificate", Buffer.concat([pkt("push-cert\0 push-cert=1"), Buffer.from("0000")]), PUSH, 400],
      ["a compressed body", Buffer.from("anything"), { ...PUSH, "content-encoding": "gzip" }, 415],
      ["the wrong kind of body", Buffer.from("anything"), { "content-type": "text/plain" }, 415],
      [
        "a list that never ends",
        Buffer.concat(
          Array.from({ length: 2000 }, (_, i) =>
            pkt(i === 0 ? `${A} ${B} refs/heads/f0\0 report-status` : `${A} ${B} refs/heads/f${i}`),
          ),
        ),
        PUSH,
        413,
      ],
      ["a body that ends in the list", pkt(`${A} ${B} refs/heads/x\0 report-status`), PUSH, 400],
    ];
    for (const [name, body, headers, status] of cases) {
      const r = await raw(w, "POST", url, { headers, body }).catch((e) => ({
        status: -1,
        text: `${name}: ${String(e)}`,
      }));
      assert.equal(r.status, status, `${name}: ${r.text}`);
    }
    const probe = await raw(w, "POST", url, { headers: PUSH, body: Buffer.from("0000") });
    assert.deepEqual(
      [probe.status, probe.text],
      [200, ""],
      "the lone flush git sends ahead of a large push is answered here",
    );
    assert.equal(refs(), 0, "none reached GitHub");
    assert.equal(landed(w), 0);
    assert.equal(w.held().length, 0);
  }),
);

test("push a branch on Ask: nothing is asked at the start, the push is held, and it lands after the yes", T, () =>
  withWorld({ modes: { push_branch: "ask" } }, async (w) => {
    const dir = await w.clone();
    await w.run(dir, "checkout", "-b", "x");
    const sha = await w.commit(dir, "x.txt");
    const push = w.run(dir, "push", "origin", "x");
    const taskId = await w.waitHeld();
    assert.equal(w.holds.get(taskId)!.action, "push_branch", "the question is about the push itself");
    assert.equal(w.holds.size, 1, "nobody was asked at the start of the push");
    assert.equal(w.gh.writes().length, 0, "no write token has reached GitHub, not even for the advertisement");
    assert.equal(w.gh.ref(REPO, "refs/heads/x"), null);
    w.approve(taskId);
    const r = await push;
    assert.equal(r.code, 0, r.out);
    assert.equal(w.gh.ref(REPO, "refs/heads/x"), sha, "landed after the yes");
    // the yes was for that push: another branch push asks again, even inside ten minutes
    await w.commit(dir, "y.txt");
    const second = w.run(dir, "push", "origin", "x:y");
    const t2 = await w.waitHeld(2);
    assert.notEqual(w.holds.get(t2)!.consumer, w.holds.get(taskId)!.consumer);
    w.approve(t2);
    assert.equal((await second).code, 0);
  }),
);
