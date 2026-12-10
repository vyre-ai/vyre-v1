// The scripted fake model of the parity suite (team/v1/DESIGN-one-engine.md part 7). A script is the steps a model takes: words in pieces, thoughts, tool calls, token counts and
// how the step ends. Each port has an encoder that writes the same script in that port's own wire, so one script run through every port must give the engine the same events.
// No network, no key: the key ports read the encoded stream through the fake fetch of drivers/api/testing.ts.
import { chunked } from "../../drivers/api/testing.ts";
import type { Script } from "../../drivers/api/testing.ts";

export interface FakeCall {
  id: string;
  name: string;
  input: Record<string, unknown>;
}

export interface FakeStep {
  /** Words of the reply, in the pieces they stream in. */
  text?: readonly string[];
  thinking?: readonly string[];
  calls?: readonly FakeCall[];
  inputTokens: number;
  outputTokens: number;
}

/** The wires the key ports speak: Anthropic Messages, OpenAI Chat Completions (OpenAI, OpenRouter, xAI and the compatible endpoints) and Gemini. */
export type KeyWire = "anthropic" | "openai" | "google";

const sse = (data: unknown, event?: string): string =>
  `${event !== undefined ? `event: ${event}\n` : ""}data: ${typeof data === "string" ? data : JSON.stringify(data)}\n\n`;

function anthropicWire(s: FakeStep): string {
  const out: string[] = [];
  out.push(
    sse(
      { type: "message_start", message: { usage: { input_tokens: s.inputTokens, output_tokens: 0 } } },
      "message_start",
    ),
  );
  let index = 0;
  if (s.thinking && s.thinking.length > 0) {
    out.push(sse({ type: "content_block_start", index, content_block: { type: "thinking", thinking: "" } }));
    for (const t of s.thinking)
      out.push(sse({ type: "content_block_delta", index, delta: { type: "thinking_delta", thinking: t } }));
    out.push(sse({ type: "content_block_stop", index }));
    index += 1;
  }
  if (s.text && s.text.length > 0) {
    out.push(sse({ type: "content_block_start", index, content_block: { type: "text", text: "" } }));
    for (const t of s.text)
      out.push(sse({ type: "content_block_delta", index, delta: { type: "text_delta", text: t } }));
    out.push(sse({ type: "content_block_stop", index }));
    index += 1;
  }
  for (const c of s.calls ?? []) {
    out.push(
      sse({
        type: "content_block_start",
        index,
        content_block: { type: "tool_use", id: c.id, name: c.name, input: {} },
      }),
    );
    const json = JSON.stringify(c.input);
    const half = Math.floor(json.length / 2);
    // the arguments arrive in two pieces, as they do on the wire
    for (const part of [json.slice(0, half), json.slice(half)])
      out.push(sse({ type: "content_block_delta", index, delta: { type: "input_json_delta", partial_json: part } }));
    out.push(sse({ type: "content_block_stop", index }));
    index += 1;
  }
  const reason = (s.calls ?? []).length > 0 ? "tool_use" : "end_turn";
  out.push(sse({ type: "message_delta", delta: { stop_reason: reason }, usage: { output_tokens: s.outputTokens } }));
  out.push(sse({ type: "message_stop" }));
  return out.join("");
}

function openaiWire(s: FakeStep): string {
  const out: string[] = [];
  for (const t of s.thinking ?? []) out.push(sse({ choices: [{ index: 0, delta: { reasoning_content: t } }] }));
  for (const t of s.text ?? []) out.push(sse({ choices: [{ index: 0, delta: { content: t } }] }));
  (s.calls ?? []).forEach((c, i) => {
    const json = JSON.stringify(c.input);
    const half = Math.floor(json.length / 2);
    out.push(
      sse({
        choices: [
          {
            index: 0,
            delta: {
              tool_calls: [
                { index: i, id: c.id, type: "function", function: { name: c.name, arguments: json.slice(0, half) } },
              ],
            },
          },
        ],
      }),
    );
    out.push(
      sse({
        choices: [{ index: 0, delta: { tool_calls: [{ index: i, function: { arguments: json.slice(half) } }] } }],
      }),
    );
  });
  const reason = (s.calls ?? []).length > 0 ? "tool_calls" : "stop";
  out.push(sse({ choices: [{ index: 0, delta: {}, finish_reason: reason }] }));
  out.push(sse({ choices: [], usage: { prompt_tokens: s.inputTokens, completion_tokens: s.outputTokens } }));
  out.push(sse("[DONE]"));
  return out.join("");
}

function googleWire(s: FakeStep): string {
  const out: string[] = [];
  for (const t of s.thinking ?? [])
    out.push(sse({ candidates: [{ content: { role: "model", parts: [{ text: t, thought: true }] } }] }));
  for (const t of s.text ?? []) out.push(sse({ candidates: [{ content: { role: "model", parts: [{ text: t }] } }] }));
  const calls = s.calls ?? [];
  out.push(
    sse({
      candidates: [
        {
          content: {
            role: "model",
            parts: calls.map((c) => ({ functionCall: { id: c.id, name: c.name, args: c.input } })),
          },
          finishReason: "STOP",
        },
      ],
      usageMetadata: { promptTokenCount: s.inputTokens, candidatesTokenCount: s.outputTokens },
    }),
  );
  return out.join("");
}

/** One step of the script in a key port's wire, as the fake fetch delivers it: small byte chunks, so a cut falls inside an event as it does on a real connection. */
export function keyWire(wire: KeyWire, s: FakeStep, chunk = 37): Script {
  const text = wire === "anthropic" ? anthropicWire(s) : wire === "openai" ? openaiWire(s) : googleWire(s);
  return { chunks: chunked(text, chunk) };
}
