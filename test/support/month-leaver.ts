// Somebody who leaves in the middle of a played month: Mia made Nora for the team. Noah and the owner go on with Nora, and Mia goes.
import type { Month, Turn } from "./month.ts";

const DAY = 86_400_000;
type Call = <T>(cap: string, input: Record<string, unknown>) => Promise<T>;
type CallAs = <T>(who: string, cap: string, input: Record<string, unknown>) => Promise<T>;
type Started = { thread: { threadId: string } };
export interface Team {
  nora: string;
  secret: string;
  noah: string;
  mia: string;
  day: number;
  crash: boolean;
  left: boolean;
  noahs: string[];
  mias: string[];
}
export const newTeam = (): Team => ({
  nora: "",
  secret: "",
  noah: "",
  mia: "",
  day: 0,
  crash: false,
  left: false,
  noahs: [],
  mias: [],
});

/** Mia's two agents, the chats, and three daily lists: two of Mia's and one of the owner's. */
export async function setUpTeam(team: Team, ok: Call, as: CallAs): Promise<void> {
  // a plan pays only for its owner, and this server opens only the owner Vault: one shared key pays for Noah and Mia
  const shared = await ok<{ folder: { id: string } }>("vault.folders.create", { name: "Team AI", scope: "shared" });
  await ok("providers.add", {
    providerKey: "anthropic",
    connection: "api_key",
    apiKey: "sk-ant-api03-TESTsecretVALUE0123456789abcdefXYZ", // secret-scan: fake
    name: "Team Claude",
    scope: "shared",
    folderId: shared.folder.id,
  });
  team.nora = (
    await as<{ agent: { agentId: string } }>("usr_mia", "agents.create", {
      name: "Nora",
      role: "You help the team.",
    })
  ).agent.agentId;
  team.secret = (
    await as<{ agent: { agentId: string } }>("usr_mia", "agents.create", { name: "Diary", role: "Only for Mia." })
  ).agent.agentId;
  await as("usr_mia", "access.share", {
    resource: { type: "agent", id: team.nora },
    subject: { kind: "role", id: "rol_member" },
    level: "use",
  });
  team.noah = (await as<Started>("usr_noah", "chat.start", { kind: "chat", agentIds: [team.nora] })).thread.threadId;
  team.mia = (await as<Started>("usr_mia", "chat.start", { kind: "chat", agentIds: [team.nora] })).thread.threadId;
  await as("usr_mia", "agents.routine.save", {
    agentId: team.secret,
    title: "Diary",
    cron: "0 9 * * *",
    prompt: "DIARY",
  });
  await as("usr_mia", "agents.routine.save", {
    agentId: team.nora,
    title: "Mia list",
    cron: "0 9 * * *",
    prompt: "MIALIST",
  });
  await ok("agents.routine.save", {
    agentId: team.nora,
    title: "Owner list",
    cron: "0 9 * * *",
    prompt: "OWNERLIST",
  });
}

export interface Fire {
  due: number;
  state: string;
  note: string | null;
  missed: number;
  done: boolean;
  /** the turn that did it */
  turn: string | null;
}
/** Every time a list was started: for which morning, how many missed ones it stands for, and if its turn ended. */
export const listFires = (m: Month, title: string): Fire[] => {
  const linked = m.rows("SELECT 1 FROM sqlite_master WHERE name = 'engine_routine_turns'").length > 0;
  return m
    .rows<{
      due: number;
      state: string;
      note: string | null;
      reasons: string | null;
      turn: string | null;
      ran: string | null;
    }>(
      `SELECT f.scheduled_for AS due, f.state AS state, f.skip_reason AS note, f.reasons AS reasons, ${linked ? "(SELECT t.state FROM engine_routine_turns t WHERE t.run_id = f.run_id)" : "NULL"} AS turn,
         ${linked ? "(SELECT q.turn_id FROM engine_routine_turns t JOIN engine_thread_queue q ON q.thread_id = t.thread_id AND q.qseq = t.qseq WHERE t.run_id = f.run_id)" : "NULL"} AS ran
         FROM scheduler_api_fires f JOIN agents_routine_wake w ON w.scheduleId = f.schedule_id JOIN agents_routine r ON r.id = w.routineId WHERE r.title = ? ORDER BY f.scheduled_for`,
      title,
    )
    .map((f) => ({
      due: f.due,
      state: f.state,
      note: f.note,
      missed: (JSON.parse(f.reasons ?? "{}") as { missed?: number }).missed ?? 0,
      done: f.turn === "done",
      turn: f.ran,
    }));
};

interface Played {
  morning: (day: number) => number;
  days: number;
  turns: Turn[];
  say: (line: string) => void;
  faults: string[];
}
/** What must be true at the end: Mia is gone and nothing of Mia's ran, and Nora, Noah and the owner's list went on. */
export function checkTeam(team: Team, m: Month, { morning, days, turns, say, faults }: Played): void {
  const done = turns.filter((t) => t.what === "end");
  const count = (sql: string, ...a: string[]): number => m.rows<{ n: number }>(sql, ...a)[0]!.n;
  const gone = morning(team.day) + 6 * 60_000;
  const [who] = m.rows<{ status: string }>("SELECT status FROM access_principals WHERE id = 'usr_mia'");
  const row = (id: string): { ownerId: string; paused: number } =>
    m.rows<{ ownerId: string; paused: number }>("SELECT ownerId, paused FROM agents_agent WHERE id = ?", id)[0]!;
  say(`Mia is ${who?.status}; Nora ${JSON.stringify(row(team.nora))}; Diary ${JSON.stringify(row(team.secret))}`);
  if (who?.status === "active") faults.push("Mia left and is still active");
  if (row(team.nora).ownerId !== "usr_olivia" || row(team.nora).paused)
    faults.push(`Nora did not go on: ${JSON.stringify(row(team.nora))}`);
  if (!row(team.secret).paused) faults.push("Mia's private agent is not paused");
  for (const b of team.noahs) {
    const n = count(
      "SELECT COUNT(*) AS n FROM chat_message WHERE kind = 'agent' AND author = ? AND body LIKE ?",
      team.nora,
      `%[${b}]%`,
    );
    if (n !== 1) {
      faults.push(`${b} was answered ${n} times`);
      for (const t of turns.filter((t) => t.asked.includes(b)))
        say(`  tried ${b}: ${t.what} on ${t.ref} at ${new Date(t.at).toISOString()}`);
    }
  }
  for (const b of team.mias) {
    const tries = turns.filter((t) => t.asked.includes(b));
    say(
      `${b}: ${tries.map((t) => `${t.what} ${new Date(t.at).toISOString().slice(5, 16)}`).join(", ") || "never started"}`,
    );
    if (tries.some((t) => t.what !== "full" && t.at > gone)) faults.push(`${b} ran after Mia had left`);
  }
  // a routine's turn does not carry its words: it is known by the chat it ran in, and whose it was
  const chats = m.rows<{ thread_id: string; agent_id: string; owner: string }>(
    "SELECT thread_id, agent_id, owner FROM engine_routine_turns",
  );
  const of = (agent: string, owner: string) =>
    done.filter((t) => chats.some((c) => c.thread_id === t.thread && c.agent_id === agent && c.owner === owner));
  const lists3 = {
    diary: of(team.secret, "usr_mia"),
    mia: of(team.nora, "usr_mia"),
    owner: of(team.nora, "usr_olivia"),
  };
  for (const [name, l] of Object.entries(lists3)) {
    const late = l.filter((t) => t.at > gone);
    say(`routine ${name}: ${l.length - late.length} before she left, ${late.length} after`);
    if (name !== "owner" && late.length > 0)
      faults.push(
        `Mia's routine (${name}) ran ${late.length} times after she had left, first ${new Date(late[0]!.at).toISOString()}`,
      );
    if (l.length === 0) faults.push(`the ${name} routine never ran, so this month proves nothing about it`);
  }
  // every morning has one start that ended, or is one of the mornings a later start says it stands for; and no start did the work twice
  const fires = listFires(m, "Owner list");
  say(
    `the owner's list: ${fires.map((f) => `${Math.round((f.due - morning(0)) / DAY)}${f.missed ? `+${f.missed}` : ""}${f.done ? "" : `(${f.state}, not done: ${f.note ?? "-"})`}`).join(" ")}`,
  );
  for (let day = 1; day <= days; day++) {
    const by = fires.filter((f) => f.due <= morning(day) && morning(day) <= f.due + f.missed * DAY);
    if (by.length !== 1) faults.push(`the owner's list on Nora was started ${by.length} times for day ${day}`);
    else if (!by[0]!.done)
      faults.push(
        `the owner's list on Nora was started for day ${day} and never done: ${by[0]!.state}, ${by[0]!.note ?? "no reason"}`,
      );
  }
  const ran = lists3.owner.length;
  const whole = fires.filter((f) => f.done).length;
  // a kill right after a turn ended, before its answer was kept, lets it run once more (redone in month.ts); nothing else may
  const again = lists3.owner.filter((t, i, l) => l[i + 1] !== undefined && m.redone(t, l[i + 1]!)).length;
  if (ran < whole || ran > whole + again)
    faults.push(
      `the owner's list did its work ${ran} times for ${whole} starts, ${again} cut off by a kill: ${lists3.owner.map((t) => `${new Date(t.at).toISOString().slice(5, 19)} ${t.turn}`).join(", ")}`,
    );
  let was: Turn | undefined;
  for (const t of done.filter((x) => x.thread === team.noah)) {
    const at = was?.count ?? 0;
    if (t.count !== at + 1 && !(t.count === at && m.redone(was, t)))
      faults.push(`Noah's chat: came back at ${t.count} after ${at}`);
    was = t;
  }
}
