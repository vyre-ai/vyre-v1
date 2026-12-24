import test from "node:test";
import assert from "node:assert/strict";
import { readSent, registryCaps, screenFiles } from "./lint/sent-declared.ts";

/** What the full read finds and a person looked at: nothing is lost there. Each one says why. A new one is looked at first, and then repaired or written here. */
const LOOKED_AT: Record<string, string> = {
  "projects.members.set principal.kind apps/app/src/places/chats/menus/actions-b.ts": "no screen calls it, only a test",
  "projects.members.set principal.id apps/app/src/places/chats/menus/actions-b.ts": "no screen calls it, only a test",
  "members.accept keys.formerKey apps/app/src/shell/session/desktop.ts": "carryBundle takes it off before it is sent, only the type is wide",
  "access.groups.list kind apps/app/src/console/objects/pickers.tsx": "kind goes only with the action for people",
  "access.roles.list kind apps/app/src/console/objects/pickers.tsx": "kind goes only with the action for people",
  "agents.resume reason apps/app/src/console/pages/Agents.tsx": "a reason goes only with a pause",
  "access.principals.list scope apps/app/src/console/pages/comms/RecipientPicker.tsx": "each kind of recipient has its own input",
  "access.groups.list kind apps/app/src/console/pages/comms/RecipientPicker.tsx": "each kind of recipient has its own input",
  "access.groups.list scope apps/app/src/console/pages/comms/RecipientPicker.tsx": "each kind of recipient has its own input",
  "access.groups.list status apps/app/src/console/pages/comms/RecipientPicker.tsx": "each kind of recipient has its own input",
  "mail.mailbox.list q apps/app/src/console/pages/comms/RecipientPicker.tsx": "each kind of recipient has its own input",
  "mail.mailbox.list status apps/app/src/console/pages/comms/RecipientPicker.tsx": "each kind of recipient has its own input",
  "access.roles.create roleId apps/app/src/console/pages/Roles.tsx": "a new role has no id, a changed one has",
  "access.roles.update cloneFrom apps/app/src/console/pages/Roles.tsx": "only a new role is made from another",
  "notifications.mute.clear minutes apps/app/src/places/chats/menus/actions.ts": "minutes go only with setting a mute",
  "files.restore_version type ui/src/HistoryTab/index.tsx": "restoreInput adds the type only for a record",
  "automations.restore_version type ui/src/HistoryTab/index.tsx": "restoreInput adds the type only for a record",
  "memory.restore_version type ui/src/HistoryTab/index.tsx": "restoreInput adds the type only for a record",
  "kits.restore_version type ui/src/HistoryTab/index.tsx": "restoreInput adds the type only for a record",
  "agents.restore_version type ui/src/HistoryTab/index.tsx": "restoreInput adds the type only for a record",
};

// @nocache: it reads every screen, and no import says so (process.cwd() below is what makes a join pick it for any change). It stands here and not in scripts/lint, because the small rules run everything there and this takes about 15 seconds; every join runs it
test("sent-declared: no screen sends a detail its action does not declare", () => {
  const { caps: real, defs } = registryCaps(process.cwd());
  const r = readSent(screenFiles(process.cwd()), real, defs);
  assert.ok(r.sites > 3000, `only ${r.sites} places were read`);
  const found = [...r.lost, ...r.perhaps].filter((l) => !(`${l.cap} ${l.field} ${l.file}` in LOOKED_AT));
  assert.deepEqual(
    found.map((l) => `${l.file}:${l.line} sends ${l.field}, and ${l.cap} does not declare it: the server drops it without an error`),
    [],
  );
});
