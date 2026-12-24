// One month of work for four agents, played from a seed: the same seed gives the same days, so a month that lost something can be played again.
//   Lena looks after a goal every day, Dex one every Monday, Mira answers a person who writes now and then, Tomo gets pieces of work handed over and has a routine every Monday.
//   The server is killed at a bad moment on some days, and once stays away for three days. Days 10 to 12 the first AI plan is full and a second one is there; days 18 to 20 both are full, a Monday among them.
import { call, connect, newAgent, personKey, signIn, waitFor } from "../memory-live-kit.ts";
import { Month } from "./month.ts";
import { checkMonth, DAY, DAYS, HOUR, NONE_LEFT, type Goal, type Wake } from "./month-check.ts";
import { checkTeam, listFires, newTeam, setUpTeam } from "./month-leaver.ts";
import { whoPays } from "./month-paid.ts";

/** mulberry32: a row of numbers from 0 to 1 that is the same for the same seed. */
function dice(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

interface Started {
  thread: { threadId: string };
}

export interface Played {
  /** what happened, day by day, for the reader of a red run */
  log: string[];
  /** every fault: the test wants none */
  faults: string[];
}

/** `back`: the owner signs in again this many days after a restart; left out, never. */
export async function playMonth(dir: string, seed: number, kills = 2, leaves = false, back?: number): Promise<Played> {
  const roll = dice(seed);
  const log: string[] = [];
  const faults: string[] = [];
  const m = new Month(dir, 250);
  const paid = whoPays(m);
  const key = personKey();
  let signDay = Infinity;
  let keys = 0;
  const goals: Goal[] = [];
  const say = (line: string): void => void log.push(`${new Date(m.now()).toISOString().slice(5, 16)} ${line}`);
  /** As a careful caller: no answer means the same call again with the same key, once the server is back. */
  const lost: Array<() => Promise<void>> = [];
  const ok = async <T>(cap: string, input: Record<string, unknown>): Promise<T> => {
    const r = await call(m.d, cap, { idempotencyKey: `mp-${++keys}`, ...input });
    if (r.status !== 200) throw new Error(`${cap}: ${JSON.stringify(r.data).slice(0, 400)}`);
    return r.data as T;
  };
  /** The same call as one of the seeded people. */
  const as = async <T>(who: string, cap: string, input: Record<string, unknown>, key = `mp-${++keys}`): Promise<T> => {
    const r = await fetch(`${m.d.url}/v1/${cap.replaceAll(".", "/")}`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${who}` },
      body: JSON.stringify({ idempotencyKey: key, ...input }),
    });
    const body = (await r.json()) as { data?: unknown };
    if (r.status !== 200) throw new Error(`${who} ${cap}: ${r.status} ${JSON.stringify(body).slice(0, 300)}`);
    return body.data as T;
  };
  const send = async (cap: string, input: Record<string, unknown>): Promise<void> => {
    const key = `mp-${++keys}`;
    const go = async (): Promise<void> => {
      const r = await call(m.d, cap, { idempotencyKey: key, ...input }).catch(() => null);
      if (r === null) lost.push(go);
      else if (r.status !== 200) faults.push(`${cap} was refused: ${JSON.stringify(r.data).slice(0, 300)}`);
    };
    await go();
  };
  /** Work that waits for a full plan is at rest until the plan opens, and so is the check-in it belongs to. */
  const busy = (): string[] => {
    const queue = m.rows<{ thread_id: string; state: string; held_until: number | null }>(
      "SELECT thread_id, state, held_until FROM engine_thread_queue WHERE state IN ('queued', 'running')",
    );
    const parked = queue.filter((q) => q.state === "queued" && (q.held_until ?? 0) > m.now());
    const resting = new Set(goals.filter((g) => parked.some((q) => q.thread_id === g.threadId)).map((g) => g.id));
    return [
      ...queue.filter((q) => !parked.includes(q)).map((q) => `turn ${q.state}`),
      ...m
        .rows<Wake>(
          "SELECT * FROM goals_wake WHERE state IN ('sent', 'claimed') OR (state = 'pending' AND due_at <= ?)",
          m.now(),
        )
        .filter((w) => !resting.has(w.goal_id))
        .map((w) => `wake ${w.reason} ${w.state}`),
    ];
  };
  /** Until nothing is being done: twice in a row, because one thing leads to the next. */
  const settle = async (ms: number): Promise<string[]> => {
    const end = Date.now() + ms;
    let calm = 0;
    for (;;) {
      const b = busy();
      calm = b.length === 0 ? calm + 1 : 0;
      if (calm >= 4 || Date.now() > end) return b;
      await new Promise((r) => setTimeout(r, 50));
    }
  };

  await m.start();
  try {
    await connect(m.d, key);
    const flow = await ok<{ flowId: string }>("providers.subscription_start", { providerKey: "codex" });
    const box = await ok<{ folder: { id: string } }>("vault.folders.create", { name: "Second plan", scope: "mine" });
    await ok("vault.item.put", {
      folderId: box.folder.id,
      name: "Second_plan",
      kind: "ai_subscription",
      fields: [{ key: "credentials", value: "TESTsecretSECONDPLAN0123456789", secret: true }], // secret-scan: fake
    });
    const second = await ok<{ provider: { id: string } }>("providers.subscription_complete", { flowId: flow.flowId });
    await ok("providers.set_space_use", { providerId: second.provider.id, allow: true });
    const [lena, dex, mira, tomo] = [
      await newAgent(m.d, "Lena"),
      await newAgent(m.d, "Dex"),
      await newAgent(m.d, "Mira"),
      await newAgent(m.d, "Tomo"),
    ];
    const goal = async (title: string, lead: string, rhythm: Record<string, unknown>): Promise<Goal> =>
      (
        await ok<{ goal: Goal }>("goals.create", {
          title,
          finish: {
            kind: "number",
            line: `${title} reach 5`,
            target: 5,
            unit: "registrations",
            source: { kind: "records", type: "contact", label: title },
          },
          deadline: m.now() + 60 * DAY,
          leadAgentId: lead,
          rhythm,
          quiet: null,
          zone: "UTC",
          stuckAfter: 20,
          budget: { turns: 5_000 },
        })
      ).goal;
    const daily = await goal("Lab 9 registrations", lena.id, { every: "day", at: "09:00" });
    const weekly = await goal("Lab 10 registrations", dex.id, { every: "week", at: "09:00", day: 1 });
    goals.push(daily, weekly);
    await ok("agents.routine.save", {
      agentId: tomo.id,
      title: "Monday list",
      cron: "0 9 * * 1",
      prompt: "Write the list.",
    });
    const chat = (await ok<Started>("chat.start", { kind: "chat", agentIds: [mira.id] })).thread.threadId;
    const desk = (await ok<Started>("chat.start", { kind: "chat", agentIds: [lena.id] })).thread.threadId;
    await waitFor(
      async () => (m.turns().filter((t) => t.what === "end" && t.wakeId).length >= 2 ? true : null),
      15_000,
    );
    await settle(5_000);
    const accounts = (await ok<{ accounts: Array<{ ref: string }> }>("engine.accounts.list", {})).accounts;
    const first = m.turns()[0]!.ref;
    if (accounts.length !== 2) faults.push(`two plans were connected, ${accounts.length} can be used`);

    const day0 = Math.floor(m.now() / DAY) * DAY;
    const morning = (d: number): number => day0 + d * DAY + 9 * HOUR;
    // the server stays away for three days after this one: early or late in the month, so the days with full plans are always played
    const away = [3, 4, 5, 22, 23, 24][Math.floor(roll() * 6)]!;
    const killDays = new Set<number>([away]);
    while (killDays.size < kills) {
      const d = 3 + Math.floor(roll() * 22);
      if (d < away || d > away + 3) killDays.add(d);
    }
    const down = new Set<number>();
    const unseen = new Set<number>();
    const locked: Array<{ from: number; until: number }> = [];
    const messages: Array<{ body: string; agent: string; day: number }> = [];

    // ---- somebody who leaves: Mia made Nora for the team. Noah and the owner go on with Nora, and Mia goes
    const team = newTeam();
    const write = async (who: string, threadId: string, body: string): Promise<void> => {
      const key = `mp-${++keys}`;
      const go = async (): Promise<void> => {
        try {
          await as(who, "chat.post", { threadId, body, mentions: [{ kind: "agent", id: team.nora }] }, key);
        } catch (e) {
          if (/: 4[0-9][0-9] /.test(String(e))) faults.push(`refused: ${String(e)}`);
          else lost.push(go);
        }
      };
      await go();
    };
    if (leaves) {
      await setUpTeam(team, ok, as);
      // odd months: while every plan is full; even months: on a day the server dies right after
      team.crash = seed % 2 === 0;
      team.day = team.crash ? [...killDays].find((d) => d !== away)! : NONE_LEFT.from + 1;
      say(
        `Mia leaves on day ${team.day}${team.crash ? ", and the server dies right after" : ", while all plans are full"}`,
      );
    }

    for (let day = 1; day <= DAYS; day++) {
      const began = Date.now();
      const at = morning(day);
      if (day === 10) m.full({ [first]: morning(12) + 6 * HOUR });
      if (day === NONE_LEFT.from) m.full({ "*": morning(NONE_LEFT.until) - 9 * HOUR + NONE_LEFT.hour * HOUR });
      m.goTo(at + 500);
      const doing: Array<Promise<void>> = [];
      if (day >= Math.min(signDay, DAYS - 3) && signDay < Infinity) {
        await signIn(m.d, key);
        paid.signedIn();
        signDay = Infinity;
        locked.at(-1)!.until = day;
        say("the owner signed in again");
      }
      const wants = roll();
      if (day < DAYS - 1 && (wants < 0.4 || day === NONE_LEFT.from + 1)) {
        const body = `message-${day}-end`;
        messages.push({ body, agent: mira.id, day });
        doing.push(send("chat.post", { threadId: chat, body, mentions: [{ kind: "agent", id: mira.id }] }));
      }
      if (day < DAYS - 1 && (wants > 0.6 || day === NONE_LEFT.from + 1)) {
        const body = `piece-${day}-end`;
        messages.push({ body, agent: tomo.id, day });
        doing.push(send("chat.handoff", { threadId: desk, toAgentId: tomo.id, note: body }));
      }
      if (leaves) {
        // Noah writes on the days around it and now and then, Mia on her last two days
        if (day < DAYS - 1 && (Math.abs(day - team.day) <= 2 || day % 7 === 0)) {
          team.noahs.push(`noah-${day}-end`);
          doing.push(write("usr_noah", team.noah, `noah-${day}-end`));
        }
        if (!team.left && team.day - day <= 1) {
          team.mias.push(`mia-${day}-end`);
          await write("usr_mia", team.mia, `mia-${day}-end`);
        }
        if (!team.left && day === team.day) {
          team.left = true;
          const go = as("usr_mia", "spaces.leave", { confirm: true }).then(
            () => say("Mia has left"),
            (e: unknown) => {
              say(`leaving got no answer: ${String(e).slice(0, 200)}`);
              // she presses it again once the server is back; "you are not here any more" is an answer too
              lost.push(async () => {
                await as("usr_mia", "spaces.leave", { confirm: true }).then(
                  () => say("Mia left at the second press"),
                  (e2: unknown) => say(`second press: ${String(e2).slice(0, 200)}`),
                );
              });
            },
          );
          if (team.crash) doing.push(go);
          else await go;
        }
      }
      if (killDays.has(day)) {
        const after = Math.round(roll() * 1_500);
        await new Promise((r) => setTimeout(r, after));
        const was = busy();
        if (
          day === away &&
          m.rows("SELECT 1 FROM goals_wake WHERE goal_id = ? AND created_at >= ?", daily.id, at).length === 0
        )
          unseen.add(day);
        await m.kill();
        await Promise.all(doing);
        say(`killed ${after} ms into day ${day}, while: ${was.join(", ") || "nothing"}`);
        if (day === away) {
          for (let i = 1; i <= 3; i++) if (day + i <= DAYS) down.add(day + i);
          m.goTo(morning(day + 3) + 2 * HOUR);
        }
        paid.look();
        paid.down();
        await m.start();
        if (back === 0) {
          await signIn(m.d, key);
          paid.signedIn();
        } else if (back !== undefined) {
          const from = day === away ? day + 3 : day;
          signDay = from + back;
          if (locked.at(-1)?.until !== Infinity) locked.push({ from, until: Infinity });
        }
        for (const again of lost.splice(0)) await again();
        if (day === away) day = Math.min(DAYS, day + 3);
      } else {
        await Promise.all(doing);
        // the server's clock looks once a second: wait until today's check-in was made, and on a Monday the second the routine needs
        // on a busy machine that takes longer: going on before it looked skips the day, and that is the fault of the replay
        const until = Date.now() + 20_000;
        const unmade = (): boolean =>
          m.rows("SELECT 1 FROM goals_wake WHERE goal_id = ? AND created_at >= ?", daily.id, at).length === 0;
        while (Date.now() < until && unmade()) await new Promise((r) => setTimeout(r, 40));
        if (unmade()) say(`day ${day}: no check-in was made in 20 s`);
        if (new Date(at).getUTCDay() === 1) await new Promise((r) => setTimeout(r, 1_200));
      }
      // the clock of the daily list looks once a second: a day may not go on before today was started, or Vyre rightly makes one run for two missed days
      if (leaves) {
        const seen = Date.now() + 15_000;
        const open = (): number => {
          const due = m.rows(
            "SELECT 1 FROM agents_routine WHERE title = 'Owner list' AND nextRunAt <= ?",
            m.now(),
          ).length;
          if (day >= NONE_LEFT.from && day <= NONE_LEFT.until) return due; // its turn waits for a plan
          return due + listFires(m, "Owner list").filter((f) => f.due >= at && f.state !== "skipped" && !f.done).length;
        };
        while (Date.now() < seen && open() > 0) await new Promise((r) => setTimeout(r, 40));
        if (open() > 0) say(`day ${day}: a routine was still not started after 15 s`);
      }
      let left = await settle(4_000);
      let rounds = 0;
      // what failed for a moment is tried again after 1, 5 and 20 minutes; what was taken and never answered after 45
      for (const min of [2, 6, 21, 46, 60]) {
        if (
          left.length === 0 &&
          // a goal whose AI could not be used looks again after an hour and a minute: that hour is played too
          m.rows(
            "SELECT 1 FROM goals_wake WHERE (state = 'pending' AND due_at <= ?) OR (state = 'waiting' AND due_at <= ?)",
            m.now() + HOUR,
            m.now() + 2 * HOUR,
          ).length === 0
        )
          break;
        rounds++;
        for (const b of m.rows(
          "SELECT w.goal_id, w.due_at, b.* FROM goals_wake w LEFT JOIN goals_block b ON b.goal_id = w.goal_id WHERE w.state = 'waiting'",
        ))
          say(`  goal waits: ${JSON.stringify(b).slice(0, 420)}`);
        m.goTo(m.now() + min * 60_000);
        await new Promise((r) => setTimeout(r, 200));
        left = await settle(3_000);
      }
      // a held goal may have been asked again in the last of those rounds: what still runs gets its time
      if (left.length > 0) left = await settle(10_000);
      paid.look();
      if (Date.now() - began > 2_500) say(`day ${day} took ${Date.now() - began} ms, ${rounds} waits`);
      if (left.length > 0) {
        // the month stops here: what hangs now hangs until the end, and a red run says where it began
        faults.push(`day ${day} did not come to rest: ${left.join(", ")}`);
        for (const q of m.rows("SELECT * FROM engine_thread_queue WHERE state IN ('queued', 'running')"))
          say(`  hangs: ${JSON.stringify(q).slice(0, 400)}`);
        return { log, faults };
      }
      if (day === NONE_LEFT.from + 1) {
        for (const g of [daily]) {
          const now = (await ok<{ goal: Goal }>("goals.get", { goalId: g.id })).goal;
          if (now.status !== "waiting")
            faults.push(`all plans are full and the goal says "${now.status}", not that it waits`);
        }
      }
      if (day === NONE_LEFT.until) {
        m.goTo(morning(day) + (NONE_LEFT.hour - 9) * HOUR + 5 * 60_000);
        // a plan is open again: wait for the goal and the queue to notice, not for a fixed moment. On a busy machine their clocks look later
        const late = (): number =>
          // a check-in may be due a few seconds after the plan opens; going to the next morning before it would make two reports there
          m.rows("SELECT 1 FROM goals_wake WHERE state IN ('waiting', 'pending') AND due_at <= ?", m.now() + 15_000)
            .length +
          m.rows("SELECT 1 FROM engine_thread_queue WHERE state = 'queued' AND held_until <= ?", m.now()).length;
        const noticed = Date.now() + 20_000;
        while (late() > 0 && Date.now() < noticed) await new Promise((r) => setTimeout(r, 40));
        if (late() > 0) faults.push("a plan was open again and what waited for it did not go on");
        // what has started must also end before the next morning, or its report counts for that day
        const open = await settle(20_000);
        if (open.length > 0) faults.push(`day ${day}, after a plan opened, did not come to rest: ${open.join(", ")}`);
      }
    }

    const turns = m.turns();
    await checkMonth({
      m,
      turns,
      daily,
      weekly,
      leads: { daily: lena.id, weekly: dex.id },
      tomo: tomo.id,
      chat,
      first,
      messages,
      down,
      unseen,
      locked,
      morning,
      goal: async (goalId) => (await ok<{ goal: Goal }>("goals.get", { goalId })).goal,
      say,
      faults,
    });
    if (leaves && back !== undefined)
      paid.check({
        turns,
        threads: [daily.threadId, weekly.threadId, chat, desk],
        own: accounts.map((a) => a.ref),
        say,
        faults,
      });
    if (leaves) checkTeam(team, m, { morning, days: DAYS, turns, say, faults });
    return { log, faults };
  } finally {
    await m.kill();
  }
}
