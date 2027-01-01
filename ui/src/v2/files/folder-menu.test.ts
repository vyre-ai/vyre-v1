import assert from "node:assert/strict";
import test from "node:test";
import { folderMenuHtml } from "./folder-menu.ts";

test("a folder of this computer is offered only where one can be chosen", () => {
  assert.match(folderMenuHtml(0, 0, "", false, true), /data-act="computer-folder" role="menuitem"><span>A folder on this computer</);
  assert.doesNotMatch(folderMenuHtml(0, 0, ""), /computer-folder/);
});

test("opened from the message box, the menu also offers who answers and the AI account", () => {
  const menu = folderMenuHtml(0, 0, "", true, false, { who: "", ai: "" });
  assert.match(menu, /data-act="box-who" role="menuitem"><span>Choose who answers</);
  assert.match(menu, /data-k="ai" role="menuitem"><span>AI accounts</);
  assert.match(menu, /<span>Open a folder</);
  assert.doesNotMatch(folderMenuHtml(0, 0, ""), /box-who/);
});
