// Loaded into every thread of the server under test (node --import): the event log writes from a worker of its own.
// Once the file "kill-at" is in the folder VYRE_KILL_DIR, the server kills itself (SIGKILL) at the write that file
// names, before the write is made:
//   queue  the agent is about to be lined up for a message the engine has just noted
//   claimed the server has claimed the chat, and the first work in it is about to begin
//   event  a saved message is about to be announced
//   answer an agent's finished answer is about to be written into the chat
//   post   a saved Forum post is about to be announced
//   post-start the agent a post names is about to be noted as started
//   task-half a new task is written, and what tells the others of it is about to be
//   task-owed a task or its change is written, and its news is about to be kept with it
//   task   a saved task is about to be announced
//   handed work handed on to an agent has its thread, and the job (its words hold "cut here") is about to be posted in it
// and while somebody is being removed:
//   leave-device the first of their devices is about to be ended
//   leave-helper the helper they shared is about to get its new owner
//   leave-chat   the last of what they own is about to change hands
//   leave-last   the removal is about to be announced, with everything else done
// and for the agent of somebody who left:
//   agent-rests  it is paused, and that is about to be announced
//   agent-moved  the next person has it and it works again, and that is about to be announced
// and for a heart on an answer:
//   heart-kept   its lesson is written, and the heart is about to be told which one it is
// and while a channel becomes a project (channel-to-project.killed.live.test.ts says what each moment is):
//   move-folder, move-record, move-project, move-told, move-done
//   move-heir    what somebody who is gone left half made is the next person's, and that is about to be remembered
// and while somebody who has things in a closed project is removed (project-closed-maker-removed.live.test.ts):
//   heir-files   the next person may open their files, and that they own them is about to be written
import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";

const file = path.join(process.env["VYRE_KILL_DIR"] ?? "", "kill-at");
const POINTS: Record<string, { sql: string; holds?: string; starts?: string; last?: number }> = {
  queue: { sql: "INSERT INTO engine_thread_queue" },
  claimed: { sql: "UPDATE engine_thread_queue SET state = ?", starts: "running" },
  event: { sql: "INSERT INTO events (seq", holds: '"type":"message.received"' },
  post: { sql: "INSERT INTO events (seq", holds: '"type":"forum.posted"' },
  "post-start": { sql: "INSERT INTO engine_forum_wakes", starts: "agt_" },
  "task-half": { sql: "INSERT INTO tasks_history" },
  "task-owed": { sql: "INSERT INTO host_owed_event", holds: "task." },
  task: { sql: "INSERT INTO events (seq", holds: '"type":"task.created"' },
  "leave-device": { sql: "INSERT INTO events (seq", holds: '"type":"device.revoked"' },
  "leave-helper": { sql: 'UPDATE agents_agent SET "ownerId"' },
  "leave-chat": { sql: 'UPDATE chat_channel SET createdBy' },
  "leave-last": { sql: "INSERT INTO events (seq", holds: '"type":"member.removed"' },
  "agent-rests": { sql: "INSERT INTO events (seq", holds: '"type":"agent.paused"' },
  "agent-moved": { sql: "INSERT INTO events (seq", holds: '"type":"agent.owner_changed"' },
  "heart-kept": { sql: "UPDATE memory_hearts SET fact_id" },
  "move-folder": { sql: "INSERT INTO projects_from_channel", starts: "fld_", last: 0 },
  "move-record": { sql: "INSERT INTO projects_from_channel", starts: "rec_", last: 0 },
  "move-project": { sql: "INSERT INTO projects_project" },
  "move-told": { sql: "INSERT INTO events (seq", holds: '"type":"project.created"' },
  "move-heir": { sql: "UPDATE projects_project SET createdBy" },
  "heir-files": { sql: "UPDATE files_file SET \"owner\"" },
  "move-done": { sql: "INSERT INTO projects_from_channel", last: 1 },
  handed: { sql: "INSERT INTO chat_message (", holds: "cut here" },
  answer: { sql: "INSERT INTO chat_message (", starts: "agt_" }, // the author is an agent
};
const prepare = DatabaseSync.prototype.prepare;
DatabaseSync.prototype.prepare = function (this: DatabaseSync, sql: string, ...rest: []) {
  const st = prepare.call(this, sql, ...rest);
  // several points can be the same statement, told apart by what is written
  const here = Object.entries(POINTS).filter(([, p]) => sql.startsWith(p.sql));
  if (here.length === 0) return st;
  // a statement is prepared once and used again, so the moment is each time it runs
  const run = st.run.bind(st);
  st.run = ((...args: Parameters<typeof run>) => {
    const asked = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
    const point = here.find(([name]) => name === asked)?.[1];
    const holds = point?.holds === undefined || args.some((a) => String(a).includes(point.holds!));
    const starts = point?.starts === undefined || args.some((a) => String(a).startsWith(point.starts!));
    const last = point?.last === undefined || args.at(-1) === point.last;
    if (point && holds && starts && last) process.kill(process.pid, "SIGKILL");
    return run(...args);
  }) as typeof st.run;
  return st;
};
