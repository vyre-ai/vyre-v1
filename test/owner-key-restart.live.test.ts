// The owner's own turn after a restart (rc.49, lead review): the owner claimed the Space with a password, signed in on a device, and their client handed the key over at the Space's door. The server
// restarts (every update does this) and nobody opens an app: the owner's next agent turn still runs on their own Claude. The wrap secret is in the machine's key folder, not the data folder.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { loadConfig } from "../host/src/daemon/config.ts";
import { makeBundle } from "../client/src/crypto/keys.ts";
import { boot, tmp } from "./memory-live-kit.ts";
import { PASSWORD, api, ask, connectClaude, door, ok, standIn } from "./member-key-kit.ts";
import type { Daemon } from "../host/src/daemon/daemon.ts";

test("the owner's key reopens after a restart with no app open, and the owner's agent turn runs on their own Claude", async () => {
  const dir = tmp("owner-key-data-");
  const keyDir = tmp("owner-key-keys-");
  const start = (): Promise<Daemon> =>
    boot(dir, standIn, undefined, {
      vault: undefined,
      config: { ...loadConfig(["--data-dir", dir, "--port", "0", "--space", "spc_owner_key"], {}, "1.2.3"), keyDir },
    } as unknown as NonNullable<Parameters<typeof boot>[3]>);
  let d = await start();
  try {
    const code = decodeURIComponent(new URL(d.claim!.url).pathname.split("/").pop() ?? "");
    const made = await makeBundle(PASSWORD, "recovery-code-for-the-test", { spaceId: "spc_owner_key" });
    const { personKey, ...rest } = made;
    const keys = {
      personKeyByPassword: rest.personKeyByPassword,
      personKeyByRecovery: rest.personKeyByRecovery,
      publicKey: rest.publicKey,
      privateKeyWrapped: rest.privateKeyWrapped,
      spaceKeys: rest.spaceKeys,
    };
    const device = { deviceName: "Mac", deviceClass: "desktop" };
    const claimed = await api(d, null, "identity.claim_owner", {
      code,
      spaceId: "spc_owner_key",
      username: "olivia",
      displayName: "Olivia",
      password: PASSWORD,
      ...device,
      keys,
    });
    assert.equal(claimed.status, 200, JSON.stringify(claimed.data));
    const signed = await api(d, null, "identity.sign_in", { username: "olivia", password: PASSWORD, ...device });
    assert.equal(signed.status, 200, JSON.stringify(signed.data));
    const owner = { token: signed.data.session.token as string, personId: signed.data.session.personId as string };
    // the owner's client opens the key with the password and hands it over at the Space's own door
    assert.equal((await door(d, owner.token, "unlock", Uint8Array.from(personKey))).status, 204);
    const ref = await connectClaude(d, owner.token, "Owner_Claude", { spaceUse: false });
    const agentId = (await ok(d, owner.token, "agents.create", { name: "Spark", role: "You help." })).agent
      .agentId as string;
    const before = await ask(d, agentId, owner, "before");
    assert.match(before.reply, new RegExp(`on subscription ${ref}$`));

    await d.stop();
    d = await start();
    assert.ok(fs.existsSync(`${keyDir}/person-wrap.key`) && !fs.existsSync(`${dir}/person-wrap.key`));
    assert.equal(
      ((await (await door(d, owner.token, "status")).json()) as { held: boolean }).held,
      true,
      "the key came back with no unlock",
    );
    // no app, no unlock: the same session, the owner's own Claude
    const after = await ask(d, agentId, owner, "after the restart");
    assert.match(after.reply, new RegExp(`on subscription ${ref}$`), after.reply);
    assert.equal(after.reply, before.reply);
  } finally {
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(keyDir, { recursive: true, force: true });
  }
});
