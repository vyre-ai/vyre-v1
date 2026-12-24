// Holds one daemon with the stand-in model until it is killed (message-kill-point.ts names the moments; message-kill-server.ts starts it).
import type { OpenSession } from "../../agent/src/turn-engine/types.ts";
import { boot, standIn } from "../memory-live-kit.ts";

const dir = process.argv[process.argv.indexOf("--data-dir") + 1];
if (!dir) {
  process.stderr.write("missing --data-dir\n");
  process.exit(2);
}
const turnMs = Number(process.env["VYRE_HOLD_TURN_MS"] ?? 0);
const slow: OpenSession = async (...args) => {
  const s = await standIn(...args);
  const send = s.send.bind(s);
  s.send = async function* (input) {
    await new Promise((r) => setTimeout(r, Math.random() * turnMs));
    yield* send(input);
  };
  return s;
};
const d = await boot(dir, turnMs > 0 ? slow : standIn, undefined, { now: () => Date.now() });
setInterval(() => {
  void d.hooks?.pump?.()?.catch?.((e: unknown) => process.stderr.write(`pump: ${String(e)}\n`));
}, 200);
process.stdout.write(`listening ${d.url} ${d.token}\n`);
