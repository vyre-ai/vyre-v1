// Starts the license service from its environment. Nothing secret is printed: the log gets the public key, so an operator can
// check it is the one the kernel was built with.
import { createServer } from "node:http";
import { realClock } from "../../../kernel/src/clock/index.ts";
import { createHandler, trustProxyOf } from "./handler.ts";
import { err, out } from "./log.ts";
import { publicOfSeed } from "./keys.ts";
import { createService } from "./service.ts";
import { applyRestore, openStore } from "./store.ts";

const env = (k: string): string | undefined => process.env[k];
const seed = env("LICENSE_SIGNING_SEED");
const adminToken = env("LICENSE_ADMIN_TOKEN");
if (adminToken === undefined || adminToken.length < 32) {
  err("LICENSE_ADMIN_TOKEN is missing or shorter than 32 characters.");
  process.exit(1);
}
const publicKey = publicOfSeed(seed);
const log = (line: string): void => out(`${new Date(realClock.now()).toISOString()} ${line}`);
const trustProxy = trustProxyOf(env("LICENSE_TRUST_PROXY"));
const dbPath = env("LICENSE_DB") ?? "./license.sqlite";
applyRestore(dbPath, realClock.now(), log);
const store = openStore(dbPath);
const service = createService({ store, clock: realClock, signingSeed: seed as string });
const handler = createHandler({ service, adminToken, trustProxy, log, now: realClock.now });
const port = Number(env("PORT") ?? "8787");
createServer((req, res) => void handler(req, res)).listen(port, () => log(`license service listening on ${port}, signing with public key ${publicKey}`));
process.on("SIGTERM", () => {
  store.close();
  process.exit(0);
});
