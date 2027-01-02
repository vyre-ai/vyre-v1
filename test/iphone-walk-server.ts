// The server for walking the iPhone app by hand or with its screen tests: test/iphone-kit-server.ts with the stand-in AI's answers queued in the order CardsLiveTests asks for them.
//   node test/iphone-walk-server.ts <data dir> <port>   prints the sign in and the chat; with TICKS=1 it also writes "tick <seconds>" into "Hello" every ten seconds (LineRunLiveTests)
import { spawn } from "node:child_process";
import path from "node:path";
import readline from "node:readline";

const [dir = "", port = "0"] = process.argv.slice(2);
const kit = spawn(process.execPath, [path.join(import.meta.dirname, "iphone-kit-server.ts"), dir, port], { stdio: ["pipe", "pipe", "inherit"] });
kit.on("exit", (code) => process.exit(code ?? 1));
const order = (o: unknown): void => void kit.stdin.write(`${JSON.stringify(o)}\n`);

function queue(thread: string, me: string): void {
  const tool = (name: string, args: unknown) => ({ tool: { name, args } });
  const choice = (key: string, label: string) => ({ key, label });
  const plan = (title: string) => tool("plan_propose", { threadId: thread, title, steps: [{ text: "Buy paint" }, { text: "Paint" }] });
  for (const answer of [
    tool("ask_question", { threadId: thread, prompt: "Which green for the shop front?", mode: "single", options: [choice("a", "Sage"), choice("b", "Forest")], allowOther: true }),
    { text: "Sage it is." },
    tool("ask_question", { threadId: thread, prompt: "Which days can the painter come?", mode: "multi", options: [choice("a", "Monday"), choice("b", "Wednesday"), choice("c", "Friday")] }),
    { text: "I told the painter." },
    plan("Paint the shop front"), // the plan call does not wait, so the turn ends with words before the next one
    { text: "Here is the plan." },
    plan("Paint the front and the back"),
    { text: "Here it is again." },
    { text: "Started." },
    tool("tasks_create", { title: "Send the note to the printer?", kind: "approve", assigned: { kind: "person", id: me }, idempotencyKey: "walk-yes" }),
    { text: "Asked." },
    { pieces: ["Working. ", "Still at it. ", "Nearly there. ", "All done."], gapMs: 5000 },
  ])
    order({ do: "script", answer });
}

let thread = "";
for await (const line of readline.createInterface({ input: kit.stdout })) {
  const said = JSON.parse(line) as { ready?: { url: string; username: string; password: string; me: string; threadId: string }; error?: string };
  if (said.error) process.stderr.write(`${said.error}\n`);
  if (!said.ready) continue;
  thread = said.ready.threadId;
  if (process.env.TICKS) {
    let n = 0;
    setInterval(() => order({ do: "call", cap: "chat.post", input: { threadId: thread, body: `tick ${Math.floor(Date.now() / 1000)}`, idempotencyKey: `tick-${++n}` } }), 10_000);
  } else queue(thread, said.ready.me);
  process.stdout.write(`${JSON.stringify(said.ready)}\n`);
}
