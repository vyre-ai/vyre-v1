// The card that asks somebody for access says which thing it is about: the person who decides reads the name they know, not "this folder".
import assert from "node:assert/strict";
import { test } from "node:test";
import { boot, connect, seededDir, waitFor } from "./memory-live-kit.ts";
import { goesOn, session } from "./private-answers-kit.ts";
import { closedProject } from "./project-closed-answers.kit.ts";
import { okAs, providerFetch } from "./vault-turn-asker-kit.ts";

process.env["VYRE_DEV_LICENSE"] = "1"; // a project needs a licensed Space; a development build takes this

const KINDS = ["project", "record", "folder", "file", "channel"] as const;

test("the card for a request names the thing, for whoever decides", { timeout: 115_000 }, async () => {
  const d = await boot(seededDir(), goesOn, undefined, { providerFetch, session } as never);
  try {
    await connect(d);
    const { targets } = await closedProject(d);
    const all = targets as Record<string, Array<[string, string]>>;
    for (const kind of KINDS)
      for (const [, id] of all[kind] ?? [])
        await okAs(d, "usr_noah", "access.request", {
          resource: { type: kind, id },
          level: "view",
          idempotencyKey: `ask_${id}`,
        });
    const asked = KINDS.reduce((n, kind) => n + (all[kind]?.length ?? 0), 0);
    const cards = async (): Promise<string[]> =>
      ((await okAs(d, "usr_olivia", "tasks.list", { scope: "all" })).tasks as Array<{ title: string }>)
        .map((t) => t.title)
        .filter((t) => t.includes("asks for"));
    await waitFor(async () => ((await cards()).length === asked ? true : null), 20_000);
    for (const title of await cards()) assert.doesNotMatch(title, /access to (this |\w{3}_)/, title);
  } finally {
    await d.stop();
  }
});
