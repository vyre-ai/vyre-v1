// One check of a connector as an agent would use it, and what the answer means in words.
import { get, type Host } from "./host.ts";

export type Health = "ok" | "needs_signin" | "key_refused" | "not_answering" | "unknown";
export interface Checked { health: Health; words: string }
interface Server { key: string; ok: boolean; error?: string; tools?: unknown[] }

export async function check(h: Host, server: string, agentId: string | undefined, oauth: boolean): Promise<Checked> {
  const agent = agentId ?? (await get<{ agents: { agentId: string }[] }>(h, "learn.agents"))?.agents[0]?.agentId;
  if (!agent) return { health: "unknown", words: "There is no agent to check it with." };
  const found = (await get<{ servers: Server[] }>(h, "learn.mcp.tools", { agentId: agent, server }))?.servers.find((s) => s.key === server);
  if (!found) return { health: "unknown", words: "This connector is not available to your agent." };
  const n = found.tools?.length ?? 0;
  if (found.ok) return { health: "ok", words: `It works. ${n} ${n === 1 ? "tool" : "tools"}.` };
  const why = found.error ?? "";
  const signIn: Checked = { health: "needs_signin", words: "It needs you to sign in." };
  if (/needs to be signed in|sign(ed)? in first/i.test(why)) return signIn;
  if (/answered 401|answered 403|unauthori[sz]ed|forbidden/i.test(why)) return oauth ? signIn : { health: "key_refused", words: "The server refused the key." };
  return { health: "not_answering", words: "The server did not answer." };
}
