// Part 3 of 3: whoever is kept out of a private chat, run or agent gets the same answer as for one that is not there (private-answers-kit.ts).
import test from "node:test";
import { answersAlike } from "./private-answers-kit.ts";

test("a private chat, run or agent answers like one that is not there, whatever is asked (part 3 of 3)", { timeout: 115_000 }, () => answersAlike(3));
