// The brief an automation gives an agent is written for the agent. A person reads it as the job in one line and the rest closed. Both chat screens use this.

/** Lines written for the agent alone: how to hand the work in, and the ids behind what started it. */
const CODE_LINE = /^(Automation: |Started by: |What started it: |(Inputs|Fields):$)/;
const ID_FIELD = /"(?:\w*I|i)d":"[a-z]{3,4}_[0-9a-z]{8,}",?/g;
const ID = /\s*\(?\b[a-z]{3,4}_[0-9a-z]{8,}\b\)?/g;

/** The job as the message itself names it, beside the brief. */
export const jobOf = (blocks: readonly { type: string; data?: unknown }[]): string => {
  const goal = (blocks.find((b) => b.type === "job_brief")?.data as { goal?: unknown } | undefined)?.goal;
  return typeof goal === "string" ? goal.trim() : "";
};

/** `goal` comes with the message and is never looked for in the text: the text holds other people's words, which can be written to look like the job. */
export function readBrief(body: string, goal: string): { goal: string; details: string } {
  if (!goal) return { goal: body.trim(), details: "" };
  const head = `## Goal\n${goal}`;
  let rest = body.startsWith(head) ? body.slice(head.length) : body;
  const finish = rest.lastIndexOf("\n\n## Finish\n");
  if (finish >= 0) rest = rest.slice(0, finish);
  const details = rest
    .split("\n")
    .filter((l) => !CODE_LINE.test(l) && !l.includes("task_submit"))
    .map((l) => l.replace(/^#{2,3} /, "").replace(ID_FIELD, "").replace(ID, ""))
    .join("\n")
    // a heading with nothing left under it, and the gaps the dropped lines leave
    .replace(/(^|\n\n)Context(?=\n\n|\s*$)/g, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return { goal, details };
}
