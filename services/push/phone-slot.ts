// One object for each phone: which ticket is live for each server, the messages already seen, and how often the phone was rung (counted for the phone, whoever rings). The runtime runs one request at a time here, so
// check and record can not be split by a second send.

export interface SlotState {
  storage: {
    get<T>(key: string): Promise<T | undefined>;
    put(key: string, value: unknown): Promise<void>;
    delete(key: string): Promise<boolean>;
  };
}

interface Live {
  id: string;
  /** nonce to the time until which its message would still be accepted */
  seen: Record<string, number>;
}

type Op =
  | { op: "open"; server: string; id: string }
  | { op: "close"; server: string; id?: string }
  | { op: "admit"; server: string; id: string; nonce: string; until: number; now: number };

export const SENDS_PER_MINUTE = 30;

const reply = (status: number, body: Record<string, unknown> = {}): Response =>
  new Response(JSON.stringify(body), { status });

export class PhoneSlot {
  private readonly state: SlotState;
  constructor(state: SlotState) {
    this.state = state;
  }

  async fetch(req: Request): Promise<Response> {
    const op = (await req.json()) as Op;
    const store = this.state.storage;
    const key = `server:${op.server}`;
    if (op.op === "open") {
      await store.put(key, { id: op.id, seen: {} } satisfies Live);
      return reply(200);
    }
    const live = await store.get<Live>(key);
    if (op.op === "close") {
      // the phone closes whatever is live; a server only the ticket it holds
      if (live && (op.id === undefined || op.id === live.id)) await store.delete(key);
      return reply(200);
    }
    if (!live || live.id !== op.id) return reply(410, { error: "ticket_ended" });
    if (live.seen[op.nonce] !== undefined) return reply(409, { error: "seen" });
    // one list for the phone, kept apart from the tickets so a new ticket or another server does not start it again
    const sent = ((await store.get<number[]>("sent")) ?? []).filter((at) => at > op.now - 60_000);
    if (sent.length >= SENDS_PER_MINUTE) return reply(429, { error: "slow_down" });
    const seen = Object.fromEntries(Object.entries(live.seen).filter(([, until]) => until >= op.now));
    await store.put(key, { id: live.id, seen: { ...seen, [op.nonce]: op.until } } satisfies Live);
    await store.put("sent", [...sent, op.now]);
    return reply(200);
  }
}
