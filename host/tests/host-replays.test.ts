// HOST_REPLAYS names the only host calls whose nested calls are settled by the host itself. A new name changes who may delete or send without asking, so it must show up in review: this list is exact.
import test from "node:test";
import assert from "node:assert/strict";
import { HOST_REPLAYS } from "../../lib/trust.ts";

test("HOST_REPLAYS holds exactly the replay of erasures after a restore", () => {
  assert.deepEqual([...HOST_REPLAYS].sort(), ["governance.tombstones.reapply"]);
});
