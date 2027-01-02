// The line that tells an agent which folder its chat is in (folder-line.ts).
import test from "node:test";
import assert from "node:assert/strict";
import { folderLine } from "../folder-line.ts";

const line = (mount: string | null | "unreadable") => {
  const read = async (cap: string): Promise<unknown> => {
    if (cap === "files.folder.get") return { folder: { name: "site", source: mount === null ? {} : { mountId: "mnt_1" } } };
    if (cap === "mounts.get") {
      if (mount === "unreadable") throw new Error("down");
      return { mount: { kind: mount } };
    }
    if (cap === "files.list") return { files: [], folders: [] };
    throw new Error(`unexpected read ${cap}`);
  };
  return folderLine(read as never, "fld_1", "usr_1", String);
};

test("a folder on the person's computer is never called empty, and the agent is sent to look in its work folder", async () => {
  for (const mount of ["local", "unreadable"] as const) {
    const said = (await line(mount))!;
    assert.match(said, /folder "site"/);
    assert.match(said, /on their computer: it is your work folder/);
    assert.match(said, /Do not use files_list/);
    assert.doesNotMatch(said, /empty/);
  }
});

test("a folder on the server, or a cloud one, with nothing in it is said to be empty", async () => {
  for (const mount of [null, "drive"]) assert.match((await line(mount))!, /It is empty so far/);
});
