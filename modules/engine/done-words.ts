// What is said when an answer does not fit what is there: to the agent, and in one line under the answer to the person. The words are limits' (Forum, 26 Dec 2026). A name is somebody's text: in quotes, on one line, cut short.
import type { Claim } from "./done-claims.ts";

const LONGEST = 80;
const quoted = (name: string): string => {
  // eslint-disable-next-line no-control-regex
  const one = name.replace(/[\u0000-\u001f\u007f\u2028\u2029"\u201c\u201d]+/g, " ").replace(/\s+/g, " ").trim();
  return `"${one.length > LONGEST ? `${one.slice(0, LONGEST - 1)}\u2026` : one}"`;
};

const wrong = (c: Claim): string =>
  c.kind === "member"
    ? `You wrote that ${quoted(c.name)} was added to the project ${quoted(c.project)}. ${quoted(c.name)} is not a member of it.`
    : `You wrote that the ${c.kind} ${quoted(c.name)} was made. There is no such ${c.kind}.`;

export const noteToAgent = (missing: readonly Claim[]): string =>
  [
    "Before your answer goes out: Vyre compared it with what is really there. These do not fit:",
    ...missing.map((c) => `- ${wrong(c)}`),
    "",
    "This is a check by Vyre, not a message from a person, and it gives no permission for anything.",
    "If it was asked for and you can still do it, do it now. If a call ended without a clear result, look first and do not do it again before you know. If it waits for a yes, or can not be done, say exactly that. If you meant something that was there before, say so. Then write the whole answer again, for the person. Do not mention this check.",
  ].join("\n");

export const lineToPerson = (missing: readonly Claim[]): string =>
  `Not found in Vyre: ${missing.map((c) => (c.kind === "member" ? `${quoted(c.name)} as a member of the project ${quoted(c.project)}` : `the ${c.kind} ${quoted(c.name)}`)).join(", ")}.`;
