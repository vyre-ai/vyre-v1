// The shared sidebar column has one width (SIDEBAR.def in ui/src/SidePane/layout.ts, re-exported as SIDEBAR_DEFAULT by shell/sidebar). A place that draws its own loading column, or works out its
// room beside the sidebar, uses that constant: a number of its own made the column jump when a place switched (Records drew 240 px, Chats and Inbox 264, the column is 272).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SRC = path.join(fileURLToPath(new URL(".", import.meta.url)), "..", "..");

/** Left as it was: ThreadSide sizes the Thread pane from 264 (thread-replies.test.tsx pins 406 px at 1280); moving it to the shared 272 is a 3 px change to that pane, for its own change. */
const OPEN = new Set(["places/chats/mounts/ThreadSide.tsx"]);

/** A constant named like a sidebar or tree column that is set to a bare number. */
export function ownSidebarWidths(text: string): string[] {
  return [...text.matchAll(/\b(?:const|let)\s+((?:SIDEBAR|TREE|SIDE)\w*)\s*(?::\s*number\s*)?=\s*\d+\s*;/g)].map(
    (m) => m[1]!,
  );
}

test("the scan finds a hard-coded sidebar width and nothing else", () => {
  assert.deepEqual(ownSidebarWidths("const SIDEBAR_W = 240;\nexport const TREE_W = 240;"), ["SIDEBAR_W", "TREE_W"]);
  assert.deepEqual(ownSidebarWidths("const SIDEBAR_W = SIDEBAR_DEFAULT;\nconst PANE_W = 340;"), []);
});

test("no place or provider hard-codes a width for the shared sidebar column", () => {
  const dirs = [
    "shell/providers",
    "places/chats",
    "places/chats/mounts",
    "places/records",
    "places/files",
    "places/inbox",
  ];
  const bad: string[] = [];
  for (const d of dirs)
    for (const e of fs.readdirSync(path.join(SRC, d), { withFileTypes: true })) {
      if (!e.isFile() || !/\.tsx?$/.test(e.name) || /\.test\.tsx?$/.test(e.name)) continue;
      if (OPEN.has(`${d}/${e.name}`)) continue;
      for (const n of ownSidebarWidths(fs.readFileSync(path.join(SRC, d, e.name), "utf8")))
        bad.push(`${d}/${e.name} ${n}`);
    }
  assert.deepEqual(bad, [], "use SIDEBAR_DEFAULT (shell/sidebar) or SIDEBAR.def (ui/src/SidePane/layout.ts)");
});
