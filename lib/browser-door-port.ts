// The port by which an agent's terminal asks for its own Space browser's DevTools ticket without importing the computers module (modules are leaf nodes).
// The computers module binds its Space browser here (modules/computers/sbrowser/port.ts); unbound, a command runs without a browser doorway.
export interface BrowserDoorTicket {
  ticket: string;
  address: string;
  port: number;
}

export type BrowserDoorTicketFn = (a: { agentId: string; wsBase: string }) => Promise<BrowserDoorTicket | null>;

/** Off unless VYRE_BROWSER_DIRECT is "1": a script on this line can send from a signed-in page with no approval card (guard, 1 Jan 2027). A switch a person can see must say so; only Ivan or the lead turns it on by default. Read at each command. */
export function browserDoorOn(): boolean {
  return process.env["VYRE_BROWSER_DIRECT"] === "1";
}

let bound: BrowserDoorTicketFn | null = null;

export function bindBrowserDoor(fn: BrowserDoorTicketFn | null): void {
  bound = fn;
}

/** A one-use ticket for this agent's own profile, or null when there is no Space browser or it could not be reached. Never a person's own Chrome. */
export async function browserDoorTicket(a: { agentId: string; wsBase: string }): Promise<BrowserDoorTicket | null> {
  if (!browserDoorOn() || bound === null) return null;
  try {
    return await bound(a);
  } catch {
    // fail closed: the command runs with no doorway
    return null;
  }
}
