// The key helper as a service (compose.server.yml): see server.ts.
import { createKeyHelper } from "./server.ts";

const helper = createKeyHelper({ listen: process.env["VYRE_KEY_HELPER_SOCKET"] ?? "/run/vyre-keyhelper/helper.sock" });
await helper.listening;
process.stdout.write("vyre-key-helper: listening\n");
const stop = (): void => {
  void helper.close().then(() => process.exit(0));
};
process.once("SIGTERM", stop);
process.once("SIGINT", stop);
