// Pre-owned provider objects in an isolated fixture: canonical resource births are
// appended only while its daemon is stopped. Authorization remains unchanged.
import { spawn } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import path from "node:path";
import assert from "node:assert/strict";
import { LogStore } from "../../../kernel/src/log/store.ts";
import { bootFreshSpace, REPO } from "./real-app-harness.test.ts";
import type { Space } from "./real-app-harness.test.ts";
export async function bootCommsSpace(): Promise<Space> {
  const first = await bootFreshSpace();
  await first.stop();
  const log = new LogStore({ db: new DatabaseSync(path.join(first.dir, "events.db")), space: first.space });
  const spaceResource = log
    .read({ limit: 1000 })
    .filter((event) => event.type === "resource.created")
    .map((event) =>
      event.payload instanceof Uint8Array ? JSON.parse(new TextDecoder().decode(event.payload)) : event.payload,
    )
    .find((value: unknown) => (value as { type?: string }).type === "space") as { owner_id: string };
  assert.ok(spaceResource?.owner_id);
  const events = [
    ["domain", "dom_commfixture"],
    ["number", "num_commfixture"],
  ].map(([type, id], index) => ({
    id: `evt_commsfixture_${index}`,
    type: "resource.created",
    sv: 1,
    trace_id: "c0".repeat(16),
    actor: spaceResource.owner_id,
    vis: "space" as const,
    entity: "resource",
    entity_id: id!,
    payload: { id, type, parent_id: first.space, label: 0, owner_id: spaceResource.owner_id, holds: 0 },
  }));
  for (const answer of log.appendBatch(events)) assert.ok(answer.ok, "canonical fixture resource birth accepted");
  log.close();
  const child = spawn(
    process.execPath,
    ["host/src/daemon/main.ts", "--role", "space", "--data-dir", first.dir, "--port", "0", "--space", first.space],
    { cwd: REPO, env: { ...process.env, VYRE_ADMIN_TOKEN: first.token }, stdio: ["ignore", "pipe", "inherit"] },
  );
  const ready = await new Promise<{ url: string; claim: string }>((resolve, reject) => {
    let text = "";
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error("Comms fixture restart timed out"));
    }, 90_000);
    child.stdout.on("data", (chunk) => {
      text += String(chunk);
      const url = /listening on (http:\/\/127\.0\.0\.1:\d+)/.exec(text)?.[1],
        claim = /Claim this Space as its owner[^\n]*: (http[^\n]+)/.exec(text)?.[1];
      if (url && claim) {
        clearTimeout(timer);
        resolve({ url, claim: claim.trim() });
      }
    });
    child.once("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`Comms fixture stopped before ready (${code})`));
    });
  });
  return {
    ...first,
    url: ready.url,
    claim: ready.claim,
    stop: () =>
      new Promise<void>((resolve) => {
        if (child.exitCode !== null) {
          resolve();
          return;
        }
        child.once("exit", () => resolve());
        child.kill("SIGTERM");
        setTimeout(() => child.kill("SIGKILL"), 10000).unref();
      }),
  };
}
