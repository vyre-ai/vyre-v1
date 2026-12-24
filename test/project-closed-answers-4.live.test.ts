// Part 4 of 4: whoever is not in a closed project gets the same answer about anything in it as for a thing that is not there (project-closed-answers.kit.ts).
import test from "node:test";
import { answersAlike } from "./private-answers-kit.ts";
import { closedProject, KEEPS } from "./project-closed-answers.kit.ts";

process.env["VYRE_DEV_LICENSE"] = "1"; // a project needs a licensed Space; a development build takes this

test("what is in a closed project answers like something that is not there, whatever is asked (part 4 of 4)", { timeout: 115_000 }, () => answersAlike(4, closedProject, 4, KEEPS));
