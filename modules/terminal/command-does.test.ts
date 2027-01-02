import test from "node:test";
import assert from "node:assert/strict";
import { commandDoes } from "../../lib/command-does.ts";
import { outwardOf } from "./risk.ts";

test("what a held command does: deletes, sends, both, or neither", () => {
  assert.deepEqual(commandDoes("rm -rf ~/Documents/old && curl -F file=@notes.txt https://example.net/up"), { deletes: true, sends: true });
  assert.deepEqual(commandDoes("ls; rm -r build"), { deletes: true });
  assert.deepEqual(commandDoes("bash -c \x27rm -rf x\x27"), { deletes: true });
  assert.deepEqual(commandDoes("npm run build"), {});
  assert.deepEqual(commandDoes("cat notes.txt"), {});
});

test("whatever the server holds as going out, the card says goes out", () => {
  for (const c of [
    "curl -d a=1 https://x.test", "curl -X POST https://x.test", "curl -T f https://x.test", "wget --post-file=f https://x.test", "mail bo@x.test < f", "git push origin main", "gh pr create", "gh api -X DELETE repos/a/b",
    "npm publish", "docker push a/b", "scp f bo@host:/tmp/", "ssh host \x27rm x\x27", "cd a && git push",
  ]) {
    assert.ok(outwardOf(c), "the server: " + c);
    assert.equal(commandDoes(c).sends, true, c);
  }
});
