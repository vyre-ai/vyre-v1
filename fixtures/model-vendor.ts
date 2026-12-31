// A local stand-in for the OpenAI chat completions endpoint: streams whatever a test scripts next. Used by the Ask live tests; the daemon, engine and OpenAI driver stay real.
import http from "node:http";

/** The model vendor: one streamed chat completion per request, with whatever the test scripts next (an answer, or an HTTP error). */
const usageOf = (u?: { prompt_tokens: number; completion_tokens: number }) => {
  const p = u?.prompt_tokens ?? 50;
  const c = u?.completion_tokens ?? 20;
  return { prompt_tokens: p, completion_tokens: c, total_tokens: p + c };
};

export async function vendor(opts: { scriptOnlyTurns?: boolean } = {}) {
  let calls = 0;
  const script: Array<{ status?: number; text?: string; hold?: boolean; pieces?: string[]; gapMs?: number; tool?: { name: string; args: unknown }; usage?: { prompt_tokens: number; completion_tokens: number } }> = [];
  const requests: string[] = [];
  /** The Authorization header of each request, so a test can prove the key reached the vendor (and only there). */
  const auth: string[] = [];
  /** What the key check lists (GET /models). A test may change it in place, for a key that serves no chat model. */
  const models: string[] = ["gpt-4o-mini", "gpt-4o"];
  const server = http.createServer((req, res) => {
    // a key check (the Vault asks the provider for its models before it saves a key) is not a turn: it answers at once and never takes a scripted answer. A key with "invalid" in it is refused, as a real provider refuses a bad one.
    if (req.method === "GET" && /\/models\/?$/.test(String(req.url))) {
      if (/invalid/i.test(String(req.headers.authorization ?? ""))) {
        res.writeHead(401, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: { message: "Incorrect API key provided", type: "invalid_request_error" } }));
        return;
      }
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ data: models.map((id) => ({ id })) }));
      return;
    }
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      requests.push(body);
      auth.push(String(req.headers.authorization ?? ""));
      // as a real vendor: a request with no model, or an empty one, is refused before anything is scripted
      let model: unknown;
      try {
        model = (JSON.parse(body) as { model?: unknown }).model;
      } catch {
        model = undefined;
      }
      if (typeof model !== "string" || model.trim() === "") {
        res.writeHead(400, { "content-type": "application/json" });
        res.end(
          JSON.stringify({ error: { message: "you must provide a model parameter", type: "invalid_request_error" } }),
        );
        return;
      }
      // where a test scripts a whole conversation (the phone's kit), a scripted answer goes to an agent's turn, which offers tools; the small calls beside it (a chat's title) get nothing and take none
      const beside = opts.scriptOnlyTurns === true && !(JSON.parse(body) as { tools?: unknown[] }).tools?.length;
      const next = beside ? { text: "{}" } : (script.shift() ?? { text: "{}" });
      if (next.status && next.status !== 200) {
        res.writeHead(next.status, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: { message: "vendor says no", type: "invalid_request_error" } }));
        return;
      }
      res.writeHead(200, { "content-type": "text/event-stream" });
      const chunk = (o: unknown): void => {
        res.write(`data: ${JSON.stringify(o)}\n\n`);
      };
      // held: the stream stays open until the client hangs up (the turn is stopped). It must not end on the REQUEST closing: that event fires as soon as the request body has been read, which would end the "held" answer at once and let the Ask finish before the test can cancel it.
      if (next.hold) {
        chunk({ id: "1", choices: [{ index: 0, delta: { role: "assistant", content: "thinking" } }] });
        return;
      }
      // the answer in pieces with a pause between them, for a test that watches it being written
      if (next.pieces) {
        const left = [...next.pieces];
        const step = (): void => {
          if (res.destroyed) return;
          const content = left.shift();
          if (content !== undefined) {
            chunk({ id: "1", choices: [{ index: 0, delta: { role: "assistant", content } }] });
            setTimeout(step, next.gapMs ?? 50);
            return;
          }
          chunk({ id: "1", choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage: usageOf(next.usage) });
          res.write("data: [DONE]\n\n");
          res.end();
        };
        step();
        return;
      }
      // a scripted tool call: the model asks for the tool, the engine runs it and asks again (the next scripted answer)
      if (next.tool) {
        chunk({
          id: "1",
          choices: [
            {
              index: 0,
              delta: {
                role: "assistant",
                content: next.text ?? "",
                tool_calls: [
                  {
                    index: 0,
                    id: `call_stand_in_${++calls}`,
                    type: "function",
                    function: { name: next.tool.name, arguments: JSON.stringify(next.tool.args) },
                  },
                ],
              },
            },
          ],
        });
        chunk({
          id: "1",
          choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }],
          usage: usageOf(next.usage),
        });
        res.write("data: [DONE]\n\n");
        res.end();
        return;
      }
      chunk({ id: "1", choices: [{ index: 0, delta: { role: "assistant", content: next.text ?? "" } }] });
      chunk({
        id: "1",
        choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
        usage: usageOf(next.usage),
      });
      res.write("data: [DONE]\n\n");
      res.end();
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return {
    script,
    requests,
    auth,
    models,
    base: `http://127.0.0.1:${(server.address() as { port: number }).port}`,
    close: () => {
      server.close();
      server.closeAllConnections();
    },
  };
}
