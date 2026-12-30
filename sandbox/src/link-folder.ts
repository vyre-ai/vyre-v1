// The part of a person's scratch folder that holds what Vyre itself needs there: the program that checks a command, and its socket. The scratch folder is the agent's to write, this part is not:
// whoever could change the program could answer every check with yes. Every sandbox shows it read only over the scratch folder, and does not start when it is missing.
import fs from "node:fs";

export const linkFolder = (scratch: string): string => `${scratch.replace(/[\\/]+$/, "")}/vyre-link`;

/** Makes the folder. A link or a file left under its name is taken away and never followed: the server writes in here. */
export function makeLinkFolder(scratch: string): string {
  const dir = linkFolder(scratch);
  const there = fs.lstatSync(dir, { throwIfNoEntry: false });
  if (there !== undefined && !there.isDirectory()) fs.unlinkSync(dir);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}
