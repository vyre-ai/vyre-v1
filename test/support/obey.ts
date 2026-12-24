// A model stand-in that makes the tool calls a message names, one after another, and says what each gave.
import type { modelled } from "./model-space.ts";

export type Call = [name: string, args: Record<string, unknown>];
type Message = { role: string; content?: unknown };
type Vendor = Parameters<Parameters<typeof modelled>[0]>[3];

/** What several people wrote in a row comes as one text, each with a name in front; the last one counts. */
const ORDER = /(?:^|\n\n)(?:[^\n:]+: )?Order (\d+) please(?![\s\S]*\n\n(?:[^\n:]+: )?Order \d+ please)/;

/** The model: "Order 7 please" makes the tool calls of order 7, one after another, and then says what every one of them gave. `gave` hears it too, by the number of the order: in a channel the answer does not stand in the main thread. */
export function obey(v: Vendor, gave?: Map<string, string>): Map<string, Call[]> {
  const orders = new Map<string, Call[]>();
  v.script.shift = () => {
    const messages = (JSON.parse(v.requests.at(-1) ?? "{}") as { messages?: Message[] }).messages ?? [];
    const text = (m: Message): string => (typeof m.content === "string" ? m.content : JSON.stringify(m.content ?? ""));
    const at = messages.findLastIndex((m) => m.role === "user" && ORDER.test(text(m)));
    if (at < 0) return { text: "{}" };
    const id = ORDER.exec(text(messages[at]!))![1]!;
    const calls = orders.get(id) ?? [];
    const results = messages.slice(at).filter((m) => m.role === "tool");
    const next = calls.flatMap(([name, args]) => [{ name: "tool_search", args: { query: name } }, { name, args }])[results.length];
    if (!next) gave?.set(id, results.map(text).join("\n"));
    return next ? { tool: next } : { text: `TOOL RESULT ${results.filter((_, i) => i % 2 === 1).map((m) => text(m).slice(0, 300)).join(" ## ")}` };
  };
  return orders;
}
