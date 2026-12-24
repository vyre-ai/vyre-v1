// Can the built-in shell of a turn reach the internet (kernel law 6)? A shell that can marks the chat, whatever the command says: there is always another way to write a fetch.
// It is shut only when the Space lets AI tools reach the AI providers alone and the engine runs behind a wall that holds it to that. Anything not known counts as reaching the internet.
import { ENGINE_EGRESS_HOSTS } from "./sandbox-default.ts";
import type { EgressRule } from "../../sandbox/src/egress-policy.ts";

export interface ShellTurn {
  threadId: string;
  agentId: string;
  asker: string;
}

export interface ShellWalls {
  rule(): Promise<EgressRule>;
  /** The kind of sandbox this host runs engines in (sandbox.ts EngineSandbox). */
  sandbox(): Promise<string>;
  /** engine.placement.decide, as the asker: an engine on a computer that joined has no wall of ours. */
  placement(turn: ShellTurn): Promise<{ placement?: string; nodeId?: string }>;
}

/** The walls that stop a program from going round the proxy. Windows without WSL only names the proxy in variables. */
const HOLDS: ReadonlySet<string> = new Set(["bwrap", "seatbelt", "wsl"]);
const PROVIDERS: ReadonlySet<string> = new Set(ENGINE_EGRESS_HOSTS);

export async function shellReachesInternet(o: ShellWalls, turn: ShellTurn): Promise<boolean> {
  try {
    const rule = await o.rule();
    if (rule.egress === "public" || rule.allow.some((h) => !PROVIDERS.has(h))) return true;
    if (!HOLDS.has(await o.sandbox())) return true;
    const at = await o.placement(turn);
    return at.placement !== "host" || at.nodeId !== undefined;
  } catch {
    return true;
  }
}
