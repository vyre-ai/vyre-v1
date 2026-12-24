// Console > Permissions, adding an exception: choosing "Ask an admin" keeps the sheet open and says what the choice does. It crashed the sheet (24 Dec 2026).
import test from "node:test";
import assert from "node:assert/strict";
import { find, installDom, mount, press, textOf } from "../../../../../ui/src/testing/dom.ts";
import { ConsoleDataProvider } from "../shell/data.tsx";
import { AddExceptionSheet, PERMS } from "../pages/exceptions.tsx";
import { dataWith } from "./sheet-helper.tsx";

test("Ask an admin can be chosen for a member", async () => {
  const restore = installDom();
  try {
    const { createRoot } = await import("test-renderer");
    const root = await mount(
      createRoot,
      <ConsoleDataProvider
        value={dataWith(
          {
            "access.principals.list": {
              principals: [{ id: "usr_maya", name: "Maya Chen", kind: "person", roles: ["rol_member"] }],
            },
            "access.groups.list": { groups: [] },
          },
          {},
        )}
      >
        <AddExceptionSheet
          preset={{ who: "person:usr_maya", what: `area:${PERMS[0]!.area}` }}
          onClose={() => undefined}
          onDone={() => undefined}
        />
      </ConsoleDataProvider>,
    );
    await press(find(root, "seg-ask"));
    assert.match(textOf(root), /Maya sees .* read-only and can ask an admin for it\./);
  } finally {
    restore();
  }
});
