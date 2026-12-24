// Somebody is removed on a real server that is killed early in the removal. What must hold: test/support/person-leaves-killed.ts
import { leavesKilled } from "./support/person-leaves-killed.ts";

leavesKilled("leave-device", "their first device is ended");
leavesKilled("leave-helper", "the helper they shared gets its new owner");
