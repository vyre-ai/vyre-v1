// One matter, one agent (lib/matter.ts): what the door asks before a message from an agent leaves. Who the agent is, who the message really goes to, and the words the other agent reads.
import { ITSELF, SOMEONE, addressKey, holdsMatter, namedMatter, writingLine, type Matter } from "../../../lib/matter.ts";
import type { CtxSeed, GateHook } from "../invoke.ts";

export interface MatterDeps {
  call(cap: string, input: unknown, trace?: CtxSeed["trace"]): Promise<unknown>;
  callAs?(cap: string, input: unknown, person: string): Promise<unknown>;
}

/** The agent behind a call: the caller itself, the one it runs for, or the one that filled this step of an automation. */
const agentBehind = (seed: CtxSeed): string | undefined =>
  seed.principal.kind === "agent" ? seed.principal.id : (seed.forAgent ?? seed.step?.chosen?.agentId ?? seed.step?.wrote?.agentId);

export function createMatterHook(d: MatterDeps): NonNullable<GateHook["matter"]> {
  /** Every key a recipient is known by: the address, and the contact it belongs to, so an email and a text to one person meet. */
  const keys = async (address: string, seed: CtxSeed): Promise<string[]> => {
    const key = addressKey(address);
    const got = (await d.call("contacts.resolve", address.includes("@") ? { email: key } : { phone: address }, seed.trace).catch(() => null)) as {
      sure?: { recordId?: string }[];
    } | null;
    const record = got?.sure?.[0]?.recordId;
    return record === undefined ? [key] : [key, record];
  };
  /** The other agent's name, only for a person who may see that agent. */
  const named = async (agentId: string, person: string | undefined): Promise<string> => {
    if (!d.callAs || !person?.startsWith("usr_")) return SOMEONE;
    const got = (await d.callAs("agents.get", { agentId }, person).catch(() => null)) as { agent?: { name?: string } } | null;
    return got?.agent?.name ?? SOMEONE;
  };

  return {
    async take(cap, input, seed, o) {
      const agentId = agentBehind(seed);
      if (agentId === undefined || !holdsMatter(cap, o.depth)) return null;
      // mail can go out with other people and another subject than the call names: the mail module says what will leave
      const matter = cap.startsWith("mail.") ? ((await d.call("mail.matter", { send: input }, seed.trace)) as Matter) : namedMatter(input);
      if (matter.to.length === 0) return null;
      const person = seed.principal.kind === "person" ? seed.principal.id : seed.actingFor;
      const got = (await d.call(
        "gate.matter.take",
        {
          people: await Promise.all(matter.to.map((a) => keys(a, seed))),
          subjects: matter.subjects,
          agentId,
          ...(seed.thread ? { threadId: seed.thread } : {}),
          ...(person?.startsWith("usr_") ? { person } : {}),
          ...(matter.sendAt === undefined ? {} : { sendAt: matter.sendAt }),
          ...(o.yes ? { yes: true } : {}),
          ...(o.peek ? { peek: true } : {}),
        },
        seed.trace,
      )) as { result: "ok" | "asks" | "taken"; attempt?: string; agentId?: string; address?: string };
      if (got.agentId === undefined) return { result: got.result, ...(got.attempt ? { attempt: got.attempt } : {}) };
      const who = got.agentId === agentId ? ITSELF : await named(got.agentId, person);
      // the address as the call wrote it, not the key it is kept under
      const to = matter.to.find((a) => addressKey(a) === got.address) ?? got.address ?? "this person";
      return {
        result: got.result,
        ...(got.attempt ? { attempt: got.attempt } : {}),
        words: got.result === "taken" ? `${who} is already writing to ${to} about this.` : writingLine(who, to),
      };
    },
    async settle(attempt, outcome, seed, taskId) {
      await d.call("gate.matter.settle", { attempt, outcome, ...(taskId === undefined ? {} : { taskId }) }, seed.trace);
    },
  };
}
