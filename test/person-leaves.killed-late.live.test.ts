// Somebody is removed on a real server that is killed late in the removal. What must hold: test/support/person-leaves-killed.ts
import { leavesKilled } from "./support/person-leaves-killed.ts";

leavesKilled("leave-chat", "their channel changes hands");
leavesKilled("leave-last", "the removal is announced");
