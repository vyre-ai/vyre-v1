// What a person reads before they let one command use a saved key (design part 10): the whole command, never cut, since whatever was cut could be where the key goes.
import { visibleText } from "./visible-text.ts";

export const KEY_CAP = "terminal.key.allow";
/** One command of an agent's own command line that asks first: its card shows the same rows. */
export const COMMAND_CAP = "terminal.command.allow";

/** Is this waiting request one for a saved key? It is read in full, in its chat, before anyone says yes. */
export const isKeyAsk = (task: { blocks?: unknown }): boolean =>
  Array.isArray(task.blocks) && task.blocks.some((b) => (b as { data?: { cap?: unknown } } | null)?.data?.cap === KEY_CAP);

/** The command, each variable set with it, the folder and the computer, as rows to show whole; hidden characters are shown as codes. */
export function keyCommandRows(input: Record<string, unknown>): { label: string; text: string; whole: true }[] {
  const row = (label: string, v: unknown): { label: string; text: string; whole: true } => {
    const s = typeof v === "string" ? v : "";
    // line breaks and tabs stay as themselves (the card keeps them); every other hidden character shows as its code
    return { label, text: s.split(/([\n\t])/).map((p) => (p === "\n" || p === "\t" ? p : visibleText(p, p.length))).join(""), whole: true };
  };
  const env = typeof input["env"] === "object" && input["env"] !== null ? (input["env"] as Record<string, unknown>) : {};
  const at = (label: string, v: unknown): ReturnType<typeof row>[] => (typeof v === "string" && v !== "" ? [row(label, v)] : []);
  return [row("Command", input["command"]), ...Object.entries(env).map(([k, v]) => row(`With ${visibleText(k, k.length)}`, v)), ...at("Folder", input["folder"]), ...at("Computer", input["computer"])];
}

/** The sentence under the card. `direct`: the command is handed the key itself; terminal.run says so, and a yes to a card without it never covers such a run. */
export function keyCardNote(input: unknown): string {
  const direct = (input as { direct?: unknown } | null)?.direct === true;
  const script = "If the command runs a script, your yes covers whatever the script holds when it runs.";
  // held for the command (terminal.run allows it an hour at most): the agent never has it, but whatever runs in the agent's computer meanwhile may use it, for anyone who works with the agent
  const who = "While the command runs, at most an hour, any program on this agent's computer can use the key, not only this command, also for someone else who works with this agent. It can do anything the key allows, also change or delete, but only where the key is allowed to go.";
  return direct ? `For this command the agent gets the key itself and could send it anywhere. ${script}` : `${who} ${script}`;
}
