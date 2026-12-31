// `vyre login` with a code made by a person, on a real daemon: the computer gets its own session, commands use it, it is listed with their devices, and `vyre logout` ends it at the server.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { boot, seededDir } from "./memory-live-kit.ts";
import { api, door, join, standIn } from "./member-key-kit.ts";
import { main } from "../host/src/cli/index.ts";
import { callCap, resolveTarget } from "../host/src/cli/client.ts";
import { processIo } from "../host/src/cli/io.ts";
import type { CliIo } from "../host/src/cli/io.ts";

test("a person signs a computer in with a code, uses it, and signs it out", { timeout: 120_000 }, async () => {
  const dir = seededDir();
  const mine = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-login-"));
  const d = await boot(dir, standIn, undefined, { vault: undefined } as unknown as Parameters<typeof boot>[3]);
  try {
    const ada = await join(d, "ada", undefined, "Member");
    await door(d, ada.token, "unlock", ada.personKey);
    const made = await api(d, ada.token, "identity.pair_create", { purpose: "daemon", idempotencyKey: "pc-1" });
    const code = (made.data as { code: string }).code;
    let out = "";
    let err = "";
    const io: CliIo = { ...processIo(), env: {}, out: (t) => void (out += t), err: (t) => void (err += t), ask: async () => code };
    assert.equal(await main(["login", d.url, "--data-dir", mine], io), 0, err);
    assert.match(out, /Signed in to/);
    assert.equal(fs.statSync(path.join(mine, "login.json")).mode & 0o777, 0o600);

    const target = resolveTarget(io, new Map([["data-dir", mine]]))!;
    const devices = await callCap(io, target, "devices.mine", {});
    assert.ok(devices.ok, JSON.stringify(devices));
    const rows = (devices.ok ? (devices.data as { devices: { name: string; current: boolean }[] }).devices : []).filter((x) => x.current);
    assert.equal(rows.length, 1);
    assert.match(rows[0]!.name, /^Terminal on /);

    assert.equal(await main(["logout", "--data-dir", mine], io), 0, err);
    assert.ok(!fs.existsSync(path.join(mine, "login.json")));
    const after = await callCap(io, target, "devices.mine", {});
    assert.equal(after.ok ? 200 : after.status, 401, "the session ended at the server");
  } finally {
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(mine, { recursive: true, force: true });
  }
});
