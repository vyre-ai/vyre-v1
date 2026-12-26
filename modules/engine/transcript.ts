// The canonical transcript of a chat, written by the engine (ARCH 6.9): every turn becomes rows through chat.transcript.append, the person's words and what the agent said and did, so the rolling
// summary (chat.transcript.summarize) can stand for older turns and any line stays one transcript_search away. Written as the asker; a transcript that cannot be written never holds a turn up.
import { turnIdOf } from "../../lib/turn-id.ts";
import { createTurnBuilder } from "../../agent/src/transcript/turns.ts";
import { stepWords } from "../../lib/plain-words.ts";
import { chatAudience, othersRead } from "../../lib/audience.ts";
import { hasShown } from "../../host/src/seams/answer-reads.ts";
import { answerVerdict } from "./answer-audience.ts";
import type { Part } from "../../agent/src/transcript/types.ts";
import type {
  DriverEvent,
  EngineSession,
  OpenSession,
  ToolResult,
  TurnInput,
} from "../../agent/src/turn-engine/types.ts";

type Call = (cap: string, input: unknown, as?: string) => Promise<unknown>;
type Row = { role: string; kind: string; content: unknown; toolName?: string; toolCallId?: string };

/** Summarise again after this many written turns of a thread. */
export const SUMMARIZE_EVERY = 5;

/** Rows for what an agent did in one turn: its words, each tool call with a one-line summary, and each result. */
export function rowsOf(parts: readonly Part[], plain = false): Row[] {
  const out: Row[] = [];
  for (const p of parts) {
    if (p.kind === "text" && p.text.trim() !== "") out.push({ role: "assistant", kind: "text", content: p.text });
    else if (p.kind === "tool_call")
      // in a chat others read, the shared transcript says which step ran, not what it touched (F51): every reader of the chat can read, search and export it
      out.push({
        role: "assistant",
        kind: "tool_call",
        content: plain ? stepWords(p.name) : p.summary,
        toolName: p.name,
        toolCallId: p.id,
      });
    else if (p.kind === "tool_result")
      // a step that failed is marked, so the chat's page can say what not to repeat (chat.transcript.brief)
      out.push({
        role: "tool",
        kind: "tool_result",
        content: p.ok ? p.output : { text: p.output, failed: true },
        toolCallId: p.id,
      });
  }
  return out;
}

/** Engines that keep their own session, with their own tool results in it: they are not given the private results section. */
const CLI_DRIVERS: ReadonlySet<string> = new Set(["claude_code", "codex", "grok"]);
/** Per chat, agent and asker: how many recent turns' tool results are kept, and how much of each. */
const KEEP_RESULT_TURNS = 3;
const RESULT_CHARS = 1_500;
const RESULTS_CHARS = 6_000;

/** One turn's calls and what each returned, as the lines of the private results section. */
function resultLines(parts: readonly Part[]): string[] {
  const out: string[] = [];
  for (const p of parts) {
    if (p.kind !== "tool_result") continue;
    const call = parts.find((c): c is Extract<Part, { kind: "tool_call" }> => c.kind === "tool_call" && c.id === p.id);
    const said = p.output.length > RESULT_CHARS ? `${p.output.slice(0, RESULT_CHARS)}…` : p.output;
    out.push(
      `- ${call ? `${call.name}: ${call.summary}` : "a tool"}${p.ok ? "" : " (failed)"}\n  ${said.replace(/\n/g, "\n  ")}`,
    );
  }
  return out;
}

/** How long the transcript of a turn that read something waits for its answer's check. */
const VERDICT_MS = 60_000;
/** A withheld turn's rows: its calls (shared as one-liners anyway) and results (private to the asker), and in place of its words the one line the chat got. */
function heldRows(rows: readonly Row[], said: string): Row[] {
  const out = rows.filter((r) => r.kind !== "text");
  if (said !== "") out.push({ role: "assistant", kind: "text", content: said });
  return out;
}

export { turnIdOf };

export function withTranscript(open: OpenSession, call: Call, now: () => number = Date.now): OpenSession {
  const written = new Map<string, number>();
  // What a tool returned is the asker's private turn detail: it is not in the shared transcript (chat.transcript.append keeps it for them), so an API engine, which keeps no session of its own
  // between turns, would forget its own work. It is kept here per chat, agent and asker, and only a later turn for that same person is given it.
  // It is kept per talk as well: what a tool returned in one talk of the chat is not given to another (fromSeq).
  // Each entry is stamped with the number of the message that started its turn, so a person who joined the chat later is never given what a tool returned before they came (historyFromSeq).
  const recent = new Map<string, Array<{ seq: number; lines: string[] }>>();
  const keyOf = (i: TurnInput): string => `${i.threadId}|${i.agent.id}|${i.asker}|${i.fromSeq ?? 0}`;
  const append = async (threadId: string, turnId: string, rows: Row[], asker: string): Promise<void> => {
    if (rows.length === 0) return;
    try {
      await call("chat.transcript.append", { threadId, turnId, rows }, asker);
    } catch (e) {
      if (process.env["VYRE_DEBUG_TRANSCRIPT"]) console.log("append failed", e);
    }
  };
  return async (spec) => {
    const session = await open(spec);
    let builder: ReturnType<typeof createTurnBuilder> | null = null;
    return Object.create(session, {
      send: {
        value: (given: TurnInput) =>
          (async function* (): AsyncGenerator<DriverEvent> {
            const api = !CLI_DRIVERS.has(spec.account?.driver ?? "");
            const from = given.context?.historyFromSeq;
            const kept = api
              ? (recent.get(keyOf(given)) ?? [])
                  .filter((e) => from === undefined || e.seq >= from)
                  .flatMap((e) => e.lines)
              : [];
            let text = kept.join("\n");
            if (text.length > RESULTS_CHARS) text = `…${text.slice(text.length - RESULTS_CHARS)}`;
            const input: TurnInput =
              text !== "" && given.context
                ? {
                    ...given,
                    context: {
                      ...given.context,
                      sections: [...given.context.sections, { id: "results", stable: false, text }],
                    },
                  }
                : given;
            for (const t of [...(input.waiting ?? []), input.trigger])
              if (t && t.author.kind === "person" && t.body.trim() !== "" && !input.resumed)
                await append(
                  input.threadId,
                  turnIdOf("p", t.id),
                  [{ role: "user", kind: "text", content: t.body }],
                  input.asker,
                );
            builder = createTurnBuilder({
              threadId: input.threadId,
              authorId: input.agent.id,
              engine: spec.account?.driver ?? "engine",
              model: input.agent.model ?? null,
              now,
            });
            // latched while the events flow: the engine stops reading at "done" and checks the answer (taking the turn's reads) before this generator's finally has run
            let readSomething = false;
            try {
              for await (const ev of session.send(input)) {
                readSomething ||= hasShown(input.threadId, input.agent.id, input.asker);
                builder.push(ev);
                yield ev;
              }
            } finally {
              readSomething ||= hasShown(input.threadId, input.agent.id, input.asker);
              const parts = builder.build().parts;
              // only a turn that made calls needs to know who else reads the chat
              const sharedChat = parts.some((x) => x.kind === "tool_call")
                ? await chatAudience((cap, inp) => call(cap, inp, input.asker), input.threadId).then(
                    (a) => othersRead(a, input.asker),
                    () => true,
                  )
                : true;
              const rows = rowsOf(parts, sharedChat);
              builder = null;
              const lines = resultLines(parts);
              if (api && lines.length > 0)
                recent.set(
                  keyOf(input),
                  [
                    ...(recent.get(keyOf(input)) ?? []),
                    { seq: input.trigger?.threadSeq ?? Number.MAX_SAFE_INTEGER, lines },
                  ].slice(-KEEP_RESULT_TURNS),
                );
              const write = async (out: Row[]): Promise<void> => {
                await append(input.threadId, turnIdOf("a", input.turnId), out, input.asker);
                const n = (written.get(input.threadId) ?? 0) + 1;
                written.set(input.threadId, n);
                if (n % SUMMARIZE_EVERY === 0) {
                  try {
                    await call(
                      "chat.transcript.summarize",
                      { threadId: input.threadId, idempotencyKey: `sum:${input.turnId}` },
                      input.asker,
                    );
                  } catch {
                    /* the next one will */
                  }
                }
              };
              // a turn that read something is checked against everyone in the chat once it ends (answer-audience.ts): its words go into the shared transcript only as the check left them, and
              // the turn never waits for that. A check that does not come (the turn failed) shares none of its words.
              if (readSomething) {
                void answerVerdict(input.turnId, VERDICT_MS)
                  .then((v) => write(v && !v.withheld ? rows : heldRows(rows, v?.body ?? "")))
                  .catch(() => undefined);
              } else await write(rows);
            }
          })(),
      },
      sendToolResult: {
        value: (id: string, r: ToolResult) => {
          builder?.toolResult(id, r);
          session.sendToolResult(id, r);
        },
      },
    }) as EngineSession;
  };
}
