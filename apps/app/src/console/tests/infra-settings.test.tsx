import test from "node:test";
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import { ConsoleDataProvider } from "../shell/data.tsx";
import { createSampleConsole } from "../shell/sample.ts";
import { Updates, SpaceProfile, serverLine, updateQuestion, MACHINE_ASKED } from "../pages/InfrastructureSettings.tsx";
const draw = (element: React.ReactElement, rows: Record<string, unknown>): string => {
  const base = createSampleConsole().data;
  return renderToStaticMarkup(
    <ConsoleDataProvider
      value={{
        ...base,
        screens: {
          ...base.screens,
          capQuery: (cap: string) => {
            const value = { status: "ready", data: rows[cap] };
            return { subscribe: () => () => undefined, getSnapshot: () => value };
          },
        } as never,
      }}
    >
      {element}
    </ConsoleDataProvider>,
  );
};
test("Updates shows observed version and failure, review action and history without claiming success", () => {
  const html = draw(<Updates />, {
    "updates.status": { current: "1.0.0", channel: "stable", available: "1.1.0", lastResult: "failed" },
    "updates.history": { updates: [{ from: "0.9.0", to: "1.0.0", at: 1, result: "failed", seconds: 12 }] },
  });
  assert.match(html, /1.0.0/);
  assert.match(html, /failed/);
  assert.match(html, /Review update/);
  assert.match(html, /Check for updates/);
  assert.doesNotMatch(html, /Update completed/);
});
test("Space profile displays actual fingerprint and has no Save buttons", () => {
  const html = draw(<SpaceProfile />, {
    "spaces.get": {
      space: {
        id: "spc_fixture",
        name: "Fixture Team",
        legalName: "Fixture Legal",
        owner: "usr_other",
        kind: "team",
        fingerprint: "ab12 cd34",
        address: { mode: "relay", host: "fixture.vyre.test" },
        defaults: {},
        createdAt: 1,
      },
    },
  });
  assert.match(html, /ab12 cd34/);
  assert.match(html, /fixture.vyre.test/);
  assert.doesNotMatch(html, /infra-space-save|Save defaults/);
  assert.match(html, /Defaults for new members/);
  assert.doesNotMatch(html, /Delete this Space/);
});
test("Updates on a server its machine updates shows one plain line, and no way back from here", () => {
  const html = draw(<Updates />, {
    "updates.status": { current: "1.0.0", channel: "stable", available: "1.1.0", server: "went-back" },
    "updates.history": { updates: [{ from: "0.9.0", to: "1.0.0", at: 1, result: "ok", seconds: 12 }] },
  });
  assert.match(html, /The update did not work, so the server went back/);
  assert.match(html, /Review update/);
  assert.doesNotMatch(html, /Review rollback|No update recorded|updated outside Vyre/);
});
test("Updates says it was switched off on the server", () => {
  const html = draw(<Updates />, {
    "updates.status": { current: "1.0.0", channel: "stable", managedElsewhere: true, server: "off" },
    "updates.history": { updates: [] },
  });
  assert.match(html, /Updates are switched off on the server/);
});
test("the words for the server machine are plain, say what happens and have no long dashes", () => {
  const states = ["updating", "done", "went-back", "unreachable", "failed", "off", "custom"] as const;
  const lines = states.map((s) => serverLine(s));
  for (const line of lines) assert.ok(line);
  assert.equal(new Set(lines).size, states.length);
  assert.equal(serverLine("idle"), null);
  const question = updateQuestion("1.0.0", "1.1.0", true);
  assert.match(question, /1\.0\.0 to 1\.1\.0/);
  assert.match(question, /backs up.*restarts.*few minutes/);
  assert.match(MACHINE_ASKED, /asked.*few minutes.*restarts/);
  assert.doesNotMatch([question, MACHINE_ASKED, ...lines].join(" "), /\u2014|daemon|container|vyre-server|wish/);
  assert.match(updateQuestion("1.0.0", "1.1.0", false), /rolls back if the new version fails/);
});
