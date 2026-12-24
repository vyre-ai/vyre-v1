import test from "node:test";
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import { PersonLifecycle, defaultRemovalPlan, privateAgentsLine, removalImpact } from "../pages/PersonLifecycle.tsx";
import { PersonReset } from "../pages/PersonReset.tsx";
import { ConsoleDataProvider } from "../shell/data.tsx";
import { createSampleConsole } from "../shell/sample.ts";
const preview = {
  items: [
    {
      kind: "files" as const,
      count: 2,
      defaultAction: "reassign" as const,
      options: ["reassign" as const, "retain" as const],
      reassignTo: "usr_owner",
      sample: [],
    },
  ],
  exportUntil: 1790000000000,
};
function draw(child: React.ReactNode, owner = false, status = "active"): string {
  const base = createSampleConsole().data;
  const rows: Record<string, unknown> = {
    "access.principals.get": { principal: { id: "usr_target", kind: "person", name: "Ada", status, roles: [] } },
    "spaces.get": {
      space: { owner: owner ? "usr_target" : "usr_other", name: "Test Space", address: { host: "team.example.com" } },
    },
    "identity.reset_preview": { hasRecoveryCode: true, losses: [{ kind: "vault_mine", count: 2 }] },
  };
  return renderToStaticMarkup(
    <ConsoleDataProvider
      value={{
        ...base,
        screens: {
          ...base.screens,
          capQuery: (cap: string) => {
            const state = { status: "ready", data: rows[cap] };
            return { subscribe: () => () => undefined, getSnapshot: () => state };
          },
        } as never,
      }}
    >
      {child}
    </ConsoleDataProvider>,
  );
}
test("removal plan carries only backend offered defaults and named reassign target; impact states account/device effects", () => {
  assert.deepEqual(defaultRemovalPlan(preview), [{ kind: "files", action: "reassign", to: "usr_owner" }]);
  assert.deepEqual(preview.items[0]!.options, ["reassign", "retain"]);
  const impact = removalImpact("Ada", preview);
  for (const text of ["2 owned items", "roles", "group memberships", "device sessions", "cannot be undone"])
    assert.ok(impact.includes(text), text);
});
test("the plan says how many private agents pause, and nothing when none does", () => {
  assert.equal(privateAgentsLine({ ...preview, pausesPrivateAgents: 2 }), "Pauses 2 private agents");
  assert.equal(privateAgentsLine({ ...preview, pausesPrivateAgents: 1 }), "Pauses 1 private agent");
  assert.equal(privateAgentsLine(preview), "");
});
test("canonical Owner and own-account protection do not rely on guessed role names", () => {
  const html = draw(<PersonLifecycle personId="usr_target" refresh={() => undefined} />, true);
  assert.match(html, /Transfer Space ownership/);
  assert.doesNotMatch(html, /person-remove-review|person-reset-open|Confirm suspension/);
});
test("suspended people have actual reactivation and removed people require a new invitation", () => {
  assert.match(
    draw(<PersonLifecycle personId="usr_target" refresh={() => undefined} />, false, "suspended"),
    /person-reactivate/,
  );
  const removed = draw(<PersonLifecycle personId="usr_target" refresh={() => undefined} />, false, "removed");
  assert.match(removed, /Invite them again/);
  assert.doesNotMatch(removed, /person-reactivate|person-remove-review/);
});
test("reset preview reports private-data loss without issuing or retaining a code during render", () => {
  const html = draw(<PersonReset personId="usr_target" name="Ada" onClose={() => undefined} />);
  for (const text of [
    "Private Vault items",
    "2 items may become unreadable",
    "Saved recovery code",
    "Review reset impact",
  ])
    assert.ok(html.includes(text), text);
  assert.doesNotMatch(html, /person-reset-code|rst_|localStorage|resetCode=/);
});
