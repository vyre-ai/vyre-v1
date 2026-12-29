// Where a command an agent asks for can run, and the terminal calls that run it (the card is command.ts).
import type { CapMap } from "../../../../generated/types.ts";
import type { LiveMap, LiveMaps } from "../provider/types.ts";
import type { Where } from "./command.ts";

const obj = (x: unknown): Record<string, unknown> => (x && typeof x === "object" ? (x as Record<string, unknown>) : {});
const str = (x: unknown): string => (typeof x === "string" ? x : "");
const TAB = "Chat commands";

/** The computer the agent asked for; else the one the person is on, when Vyre runs on it; else the team's server, for the people who may use it. */
export const commandWhere: LiveMap = {
  cap: "devices.mine",
  input: () => ({}),
  out: async (raw, i, _also, call): Promise<Where | null> => {
    const asked = str(obj(i)["host"]);
    if (asked === "agent_computer") {
      const got = (await call!("agents.get", { agentId: str(obj(i)["agent"]) }).catch(() => null)) as CapMap["agents.get"]["out"] | null;
      return { host: "agent", label: `${got?.agent.name ?? "the agent"}'s computer` };
    }
    const mine = (raw as CapMap["devices.mine"]["out"]).devices.filter((d) => d.revokedAt === undefined && (d.class === "desktop" || d.class === "daemon"));
    const here = mine.find((d) => d.current === true);
    if (asked !== "space_server" && here) return { host: "device", label: "this computer", device: here.id };
    const role = String(((await call!("spaces.switcher", {})) as CapMap["spaces.switcher"]["out"]).role).toLowerCase(); // said as "Owner" or "owner"
    if (role === "owner" || role === "admin") return { host: "server", label: "your team's server" };
    // a computer of theirs other than this one, only while it is the one and only
    return asked !== "space_server" && mine.length === 1 ? { host: "device", label: mine[0]!.name, device: mine[0]!.id } : null;
  },
};

/** The terminal to run in (the one used before, else a new one), and where its screen is now, so only what comes after is shown. */
export const commandOpen: LiveMap = {
  cap: "terminal.list",
  input: () => ({}),
  out: async (raw, i, _also, call): Promise<{ terminal: string; cursor: number }> => {
    const want = str(obj(i)["host"]) === "server" ? "space_server" : str(obj(i)["host"]) === "agent" ? "agent_computer" : "device";
    const agent = str(obj(i)["agent"]);
    const old = (raw as CapMap["terminal.list"]["out"]).terminals.find((t) => t.name === TAB && t.host === want && t.state !== "exited" && !t.elsewhere && (want !== "agent_computer" || t.agentId === agent));
    let terminal = old?.terminalId;
    if (!terminal) {
      const opened = (await (want === "space_server"
        ? call!("terminal.open_server", { name: TAB, idempotencyKey: crypto.randomUUID() })
        : call!("terminal.open", { host: want, name: TAB, ...(want === "agent_computer" ? { agentId: agent } : { deviceId: str(obj(i)["device"]) }), idempotencyKey: crypto.randomUUID() }))) as CapMap["terminal.open"]["out"];
      terminal = opened.terminal.terminalId;
    }
    const at = (await call!("terminal.read", { terminalId: terminal, lines: 1 }).catch(() => ({ next: 0 }))) as { next: number };
    return { terminal, cursor: at.next };
  },
};

export const commandTail: LiveMap = {
  cap: "terminal.read",
  input: (i) => ({ terminalId: str(obj(i)["terminal"]), since: Number(obj(i)["since"] ?? 0) }),
  out: (raw) => ({ text: (raw as CapMap["terminal.read"]["out"]).text }),
};

const ok = (): { ok: boolean } => ({ ok: true });
export const commandActs: NonNullable<LiveMaps["act"]> = {
  "room.command.open": commandOpen,
  "room.command.run": { cap: "terminal.run", input: (i) => ({ terminalId: str(obj(i)["terminal"]), command: str(obj(i)["command"]), timeoutSec: 600, idempotencyKey: crypto.randomUUID() }) },
  "room.command.type": { cap: "terminal.input", input: (i) => ({ terminalId: str(obj(i)["terminal"]), data: str(obj(i)["data"]) }), out: ok },
  "room.command.stop": { cap: "terminal.interrupt", input: (i) => ({ terminalId: str(obj(i)["terminal"]) }), out: ok },
};
