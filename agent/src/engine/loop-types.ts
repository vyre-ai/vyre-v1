// The shapes of the engine's loop (loop.ts): what a session's context carries, what the loop is given, and the counts it keeps.
import type { EngineSession, SessionSpec, TurnInput } from "../turn-engine/types.ts";
import type { Summarize } from "../drivers/api/messages.ts";
import type { PrefixStats } from "../drivers/api/prefix.ts";
import type { ApiTool, ImagePart, SystemBlock } from "../drivers/api/types.ts";
import type { Rebuilt } from "./rows.ts";
import type { Reserve } from "./reserve.ts";
import type { SessionStore } from "./store.ts";

export interface SessionContext {
  system: SystemBlock[];
  tools: ApiTool[];
  maxOutputTokens?: number;
  /** The tool set as it stands now. Read again after a step that ran tool_search: what the search loaded is callable in the next step of the same turn. */
  reload?(): Promise<readonly ApiTool[]>;
  /** The most characters of one tool result this chat's model is given. Absent: TOOL_RESULT_CHARS. */
  resultChars?: number;
  /** A file attached to the asker's own message, read as the asker: the picture, or null when it is not a picture the model can take (or cannot be read). */
  readImage?(fileId: string): Promise<ImagePart | null>;
  /** Whether the model can be shown pictures, as the models catalog knows it: false keeps them as their lines; undefined (a model it does not know) sends them. */
  sees?(model: string, provider: string): boolean | undefined;
  /**
   * Whether the person this turn runs for may read what this call read: the access question only, asked now as them (tools/call.ts mayRead, Invoke.decide). The read is never
   * made again: nothing reaches an outside service and no audit row is written. A tool result another person's turn put in a shared log is shown to the model only when this
   * says yes. Absent: no such result is shown.
   */
  mayRead?(name: string, input: unknown): Promise<boolean>;
  /**
   * The ceiling on one turn that a person's rule sets for this chat's project or Space (modules/engine/handlers/checkpoint.ts): steps and tokens, or `off` for none. Absent: the default
   * of lib/stuck-rule.ts turnCeiling. Only a person sets it; the loop only reads it.
   */
  ceiling?: { steps: number; tokens: number; off: boolean };
}

export interface LoopDeps {
  context(spec: SessionSpec, input: TurnInput): SessionContext | Promise<SessionContext>;
  summarize?: Summarize;
  /** Epoch ms, for a limit refusal's reset time. */
  now(): number;
  /** Where the session's log is kept (store.ts). Absent: the conversation is built from the chat on every send. */
  store?: SessionStore;
  /** Holds money for each model step and settles it with the step's usage (reserve.ts, K9). Absent: nothing is held. */
  reserve?: Reserve;
}

export interface SessionStats {
  calls: number;
  retries: number;
  compactions: number;
  prefix: PrefixStats;
  /** The session's own log, counted per send: logs loaded, gone on from, and rebuilt from the chat with the reason. A slice that rebuilds every time shows here, not silently. */
  logs: { loaded: number; wentOn: number; rebuilt: Record<Rebuilt, number> };
}

export interface LoopSession extends EngineSession {
  stats(): SessionStats;
}
