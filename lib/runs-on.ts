// Which computer a terminal step really goes to, for the line a person says "yes" under. The terminal module binds the answer; the host asks.
export interface Asker { agentId: string; person: string; thread: string; space: string }
type Ask = (input: Record<string, unknown>, who: Asker) => Promise<"agent_computer" | "space_server" | "device" | undefined>;
let ask: Ask | null = null;
export const bindRunsOn = (f: Ask | null): void => void (ask = f);
export const runsOn: Ask = async (input, who) => ask?.(input, who);
