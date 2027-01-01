import assert from "node:assert/strict";
import test from "node:test";
import { folderMenuHtml } from "./folder-menu.ts";

test("a folder of this computer is offered only where one can be chosen", () => {
  assert.match(folderMenuHtml(0, 0, "", false, true), /data-act="computer-folder" role="menuitem"><span>A folder on this computer</);
  assert.doesNotMatch(folderMenuHtml(0, 0, ""), /computer-folder/);
});
