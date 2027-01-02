// A person is told the truth about each website: its state, what can be pressed, and that writing one setting keeps the others.
import { test } from "node:test";
import assert from "node:assert/strict";
import { doable, domainState, envWith, heldTask, refusal, repoName, siteState, versionState } from "./model.ts";
import type { EnvRow, Site, Version } from "./queries.ts";

const site = (more: Partial<Site> = {}): Site => ({ siteId: "sit_1", name: "Shop", kind: "site", owner: "u", state: "ready", live: true, ...more });
const version = (more: Partial<Version> = {}): Version => ({ deploymentId: "dpl_1", siteId: "sit_1", env: "production", state: "ready", at: 0, ...more });

test("a website that is still up says Online even when the newest version failed", () => {
  assert.equal(siteState(site({ lastDeploy: { state: "failed" } as NonNullable<Site["lastDeploy"]> })).word, "Online");
  assert.equal(siteState(site({ live: false, state: "failed" })).word, "Did not publish");
  assert.equal(siteState(site({ state: "building" })).word, "Publishing");
  assert.equal(siteState(site({ live: false, state: "stopped" })).word, "Offline");
  assert.equal(versionState(version({ state: "queued" })).word, "Waiting to start");
  assert.equal(versionState(version({ current: true })).word, "In use");
});

test("only the presses that can work are offered", () => {
  const source = { repo: "a/b" };
  assert.deepEqual(doable(site({ source }), [version({ current: true })]), { latest: true, online: false, offline: true });
  assert.deepEqual(doable(site({ source, live: false }), []), { latest: true, online: false, offline: false });
  assert.deepEqual(doable(site({ source, live: false }), [version({ current: true })]), { latest: true, online: true, offline: false });
  assert.equal(doable(site({ source }), [version({ state: "building" })]).latest, false);
  assert.deepEqual(doable(site({ source, blocked: true }), []), { latest: false, online: false, offline: true });
});

test("saving one setting sends the others back as they were, and a secret stays a secret", () => {
  const rows: EnvRow[] = [
    { name: "EMAIL", vaultName: "", injected: true, kind: "plain", value: "a@b.c", scope: "all" as EnvRow["scope"] },
    { name: "DB", vaultName: "#Database", injected: true, kind: "secret", scope: "production" },
  ];
  assert.deepEqual(envWith(rows, { add: { name: "EMAIL", value: "z@b.c" } }), [
    { name: "DB", scope: "production", vaultHandle: "#Database" },
    { scope: "all", name: "EMAIL", value: "z@b.c" },
  ]);
  assert.deepEqual(envWith(rows, { drop: "DB" }), [{ name: "EMAIL", scope: "all", value: "a@b.c", confirmPlain: true }]);
});

test("a GitHub address as pasted becomes owner/name", () => {
  for (const text of ["https://github.com/harbor/website.git", " github.com/harbor/website/ ", "harbor/website"]) assert.equal(repoName(text), "harbor/website");
});

test("a domain says what it is waiting for", () => {
  assert.equal(domainState({ domain: "a.b", dnsOk: false, certificate: "pending" }).word, "Waiting for your domain settings");
  assert.equal(domainState({ domain: "a.b", dnsOk: true, certificate: "issued" }).word, "Working");
});

test("a write that waits for a yes is told apart from a done one", () => {
  assert.equal(heldTask({ status: "held", taskId: "tsk_1" }), "tsk_1");
  assert.equal(heldTask({ ok: true }), null);
  assert.equal(refusal({ code: "permission.needs_approval", message: "Wait" }).task, "");
});
