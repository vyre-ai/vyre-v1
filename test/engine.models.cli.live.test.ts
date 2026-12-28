// A subscription account lists its models by asking the engine itself (live-models.ts, opener.models), so a model that came out after the release shows up by itself. On the real daemon, the real
// opener, the real Vault read and the fake claude: the account owner and a member each get the engine own list, not the one shipped with the release.
import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { connectClaude, door, join, ok } from "./member-key-kit.ts";
import { boot, call, connect, hostLog, seededDir } from "./support/live.ts";

const FAKE_CLI = fileURLToPath(new URL("../host/tests/fixtures/fake-cli-driver/fake-cli.mjs", import.meta.url));
const cli = { command: { claude: [process.execPath, FAKE_CLI, "claude"] }, programRead: [path.dirname(FAKE_CLI)] };

test("a model the release does not know is listed, because the engine says it has it", { timeout: 120_000 }, async () => {
  const d = await boot(seededDir(), null, { engineCli: cli });
  try {
    await connect(d);
    const got = (await call(d, "engine.models.list", { refresh: true, wait: true })).data as {
      models: Array<{ model: string; title: string }>;
      listed?: { source: string; failed: boolean };
    };
    assert.equal(got.listed?.failed, false, `the engine was asked and answered; ${hostLog(d)}`);
    assert.equal(got.listed?.source, "live");
    assert.equal(got.models.find((m) => m.model === "claude-newest-9")?.title, "Newest 9", JSON.stringify(got.models));
  } finally {
    await d.stop();
  }
});

// A member's sign-in is a Mine item only they may read: the list is asked as them, so it is read.
test("a member gets the engine's own list for their own account", { timeout: 120_000 }, async () => {
  const d = await boot(seededDir(), null, { engineCli: cli });
  try {
    await connect(d);
    const rhoda = await join(d, "rhoda");
    assert.equal((await door(d, rhoda.token, "unlock", rhoda.personKey)).status, 204);
    const accountRef = await connectClaude(d, rhoda.token, "Rhoda_Claude");
    const got = await ok(d, rhoda.token, "engine.models.list", { accountRef, refresh: true, wait: true });
    assert.equal(got.listed?.failed, false, hostLog(d));
    assert.equal(got.listed?.source, "live");
    assert.ok((got.models as Array<{ model: string }>).some((m) => m.model === "claude-newest-9"));
  } finally {
    await d.stop();
  }
});
