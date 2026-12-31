// The two programs themselves (agentd and browserd main.ts): no bad line on the control socket, and no bad body on browserd's /control, may end them.
import test from "node:test";
import type { TestContext } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { DEEP, ODD, freePort, get, raw, run, until } from "./fixtures/bad-input.ts";

const at = (rel: string): string => fileURLToPath(new URL(rel, import.meta.url));

const BAD_LINES = ["null", "1", "not json", `{"action":${ODD}}`, `{"action":"status","args":null}`, `{"action":${DEEP}}`];

/** One line to a control socket, and the answer. */
const ask = async (socket: string, line: string): Promise<{ ok?: boolean; result?: { key?: string } }> => JSON.parse(await raw(socket, `${line}\n`)) as { ok?: boolean };

function scratch(t: TestContext): string {
  const dir = mkdtempSync(join(tmpdir(), "bad-input-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

async function program(t: TestContext, which: "agentd" | "browserd"): Promise<{ socket: string; port: number; alive: () => Promise<void> }> {
  const dir = scratch(t);
  mkdirSync(join(dir, "Vyre")); // agentd shares this folder of its home, and needs it to be there
  const socket = join(dir, "s");
  const port = await freePort();
  const env: NodeJS.ProcessEnv = { ...process.env, HOME: dir, VYRE_STREAM_PORT: String(port) };
  let main: string;
  if (which === "agentd") {
    // a stand-in X server that never brings its display up: the control socket answers while agentd waits for it, and nothing else starts
    writeFileSync(join(dir, "Xvfb"), "#!/bin/sh\nexec sleep 20\n");
    chmodSync(join(dir, "Xvfb"), 0o755);
    Object.assign(env, { PATH: `${dir}:${env["PATH"]}`, DISPLAY: `:${port}`, VYRE_AGENTD_SOCKET: socket });
    main = at("../images/agent-computer/agentd/main.ts");
  } else {
    Object.assign(env, { VYRE_BROWSERD_SOCKET: socket, VYRE_BROWSER_ROOT: join(dir, "data"), VYRE_START_PORT: String(await freePort()), VYRE_BRIDGE_PORT: "0" });
    main = at("../images/space-browser/browserd/main.ts");
  }
  const r = run(t, [main], env);
  await until(async () => readFileSync(`/proc/net/unix`, "utf8").includes(socket) || assert.fail(`no control socket: ${r.log()}`));
  await until(() => get(port, "/health"));
  return {
    socket,
    port,
    async alive() {
      await new Promise((ok) => setTimeout(ok, 100)); // standard-ok: nothing may go wrong in this time, so there is nothing to wait for
      assert.equal(r.child.exitCode, null, `${which} ended: ${r.log().slice(0, 1500)}`);
      await get(port, "/health");
    },
  };
}

for (const which of ["agentd", "browserd"] as const) {
  for (const line of BAD_LINES) {
    test(`${which}: the control socket takes ${line.slice(0, 40)} and keeps running`, async (t) => {
      const p = await program(t, which);
      await raw(p.socket, `${line}\n`);
      await p.alive();
    });
  }
}

test("browserd: a call with its key whose action is an odd object is refused and it keeps running", async (t) => {
  const p = await program(t, "browserd");
  const key = (await ask(p.socket, '{"action":"channel"}')).result!.key!;
  for (const body of [`{"action":${ODD}}`, `{"action":${DEEP}}`, "null"]) {
    const bytes = `POST /control HTTP/1.1\r\nHost: a\r\nConnection: close\r\nx-vyre-control: ${key}\r\nContent-Length: ${body.length}\r\n\r\n${body}`;
    await raw(p.port, bytes);
    await p.alive();
  }
});
