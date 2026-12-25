// The stand-in model of the package try (scripts/release/try.ts): a small server that speaks Chat Completions, so an agent in the packaged server gets an answer with no key and at no cost.
// What it does is said by the words in the last message a person wrote: "SLOW" streams until the server hangs up, anything else is answered with one sentence that names the word asked for.
import http from "node:http";
import type { AddressInfo } from "node:net";

export const MODEL = "try-model";

export interface TryModel {
  /** The address the packaged server is told, ending in /v1. */
  base: string;
  /** The answers that began, in order: the last words of the person, and how it went. */
  asked: Array<{ words: string; slow: boolean; state: "running" | "finished" | "hung up" }>;
  close(): Promise<void>;
}

/** The answer to a message: the word after "echo" comes back, so an old answer is never taken for a new one. */
export const answerTo = (words: string): string => `The stand-in heard ${/echo (\w+)/.exec(words)?.[1] ?? "nothing"}.`;

type Said = { role?: string; content?: unknown };

/** The last thing a person said that names a job for this model; what the server adds around it is passed over. */
function wordsOf(messages: Said[]): string {
  const text = (c: unknown): string =>
    typeof c === "string" ? c : Array.isArray(c) ? c.map((p) => String((p as { text?: unknown }).text ?? "")).join(" ") : "";
  const all = messages.filter((m) => m.role === "user").map((m) => text(m.content));
  return all.findLast((t) => /echo \w+/.test(t))?.match(/.*echo \w+/g)?.at(-1) ?? "";
}

export async function startModel(host: string): Promise<TryModel> {
  const asked: TryModel["asked"] = [];
  const open = new Set<http.ServerResponse>();
  const server = http.createServer((req, res) => {
    if (req.method === "GET") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ object: "list", data: [{ id: MODEL, object: "model", context_length: 200_000 }] }));
      return;
    }
    let body = "";
    req.setEncoding("utf8");
    req.on("data", (d: string) => (body += d));
    req.on("end", () => answer(body, res));
  });
  function answer(body: string, res: http.ServerResponse): void {
    let messages: Said[];
    try {
      messages = (JSON.parse(body) as { messages?: Said[] }).messages ?? [];
    } catch {
      res.writeHead(400).end();
      return;
    }
    const words = wordsOf(messages);
    const one: TryModel["asked"][number] = { words, slow: words.includes("SLOW"), state: "running" };
    asked.push(one);
    open.add(res);
    const send = (delta: object, end: object = {}): void => {
      res.write(`data: ${JSON.stringify({ id: "try", object: "chat.completion.chunk", model: MODEL, choices: [{ index: 0, delta, finish_reason: null, ...end }] })}\n\n`);
    };
    res.writeHead(200, { "content-type": "text/event-stream" });
    let timer: NodeJS.Timeout | undefined;
    res.on("close", () => {
      clearInterval(timer);
      open.delete(res);
      if (one.state === "running") one.state = "hung up";
    });
    if (one.slow) {
      let n = 0;
      timer = setInterval(() => send({ content: `Line ${++n} of a long answer. ` }), 200); // standard-ok: a stand-in model that streams slowly on purpose, outside the server
      return;
    }
    send({ role: "assistant", content: answerTo(words) });
    send({}, { finish_reason: "stop" });
    res.write(`data: ${JSON.stringify({ id: "try", model: MODEL, choices: [], usage: { prompt_tokens: 10, completion_tokens: 10 } })}\n\n`);
    one.state = "finished";
    res.end("data: [DONE]\n\n");
  }
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, host, resolve);
  });
  return {
    base: `http://${host}:${(server.address() as AddressInfo).port}/v1`,
    asked,
    close: () =>
      new Promise<void>((resolve) => {
        for (const r of open) r.destroy();
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}
