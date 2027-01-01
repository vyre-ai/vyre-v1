// Every read of the Automations list, as typed names. The sample provider and the live provider both answer exactly these.
export interface Auto {
  id: string;
  name: string;
  ownerId: string;
  status: string;
  /** what starts it, in words */
  when: string;
  /** what it does, in words; "" when its steps say nothing worth telling */
  does: string;
  usesAi: boolean;
  keeper?: string;
  /** when a schedule starts it in the next 24 hours */
  next: number[];
  /** how the last run ended; absent when it never ran */
  last?: string;
  /** planned times that passed without a run; count 0: the schedule cannot be read */
  missed?: { count: number; why: string };
  failedInRow?: number;
}
export interface Keeper {
  id: string;
  name: string;
  face: string;
  /** a person's own agent (kind assistant), and whose */
  assistant: boolean;
  /** their Chief of Staff; a server from before says none */
  chief?: boolean;
  ownerId: string;
}
/** One app the person could let their agent set up: what it is called and the question to ask them. */
export interface Suggestion {
  itemId: string;
  appName: string;
  text: string;
}
export interface Actions {
  /** The first words of the setup session, after the agent has been allowed to build it; refused with one sentence when it cannot be. */
  "autos.suggestion.opening": { in: { itemId: string; agentId: string }; out: { text: string } };
  "autos.suggestion.yes": { in: { itemId: string }; out: { ok: boolean } };
  "autos.suggestion.no": { in: { itemId: string }; out: { ok: boolean } };
  /** Your one chat with your assistant. */
  "autos.main": { in: { agentId: string }; out: { threadId: string } };
  "autos.say": { in: { threadId: string; text: string; key: string }; out: { ok: boolean } };
  "autos.rename": { in: { id: string; name: string }; out: { ok: boolean } };
  "autos.copy": { in: { id: string }; out: { ok: boolean } };
  "autos.setEnabled": { in: { id: string; enabled: boolean }; out: { ok: boolean } };
  "autos.runNow": { in: { id: string }; out: { ok: boolean } };
  "autos.delete": { in: { id: string }; out: { ok: boolean } };
}
export interface Queries {
  /** At most one, decided by the server; null when there is none. */
  "autos.suggestion": { in: Record<string, never>; out: Suggestion | null };
  "autos.list": { in: Record<string, never>; out: { rows: Auto[]; total: number } };
  /** What the person may do with one; refused when its name is hidden from them. */
  "autos.one": { in: { id: string }; out: { canEdit: boolean; kind: string; ownerId: string } };
  "autos.keepers": { in: Record<string, never>; out: { keepers: Keeper[] } };
  /** The person's own assistant; null when they have none. */
  "autos.assistant": { in: Record<string, never>; out: { id: string; name: string } | null };
}
