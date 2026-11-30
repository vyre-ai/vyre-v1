// A Docker engine the way vyred sees it on a Team server: through the sites runner and its policy, never the socket itself. The heavy tests that used the socket directly passed with names the runner
// then refused (rc.44: the per-Space browser network "vyre-sbrowser-spc_<24 hex>net" has an underscore and is 45 characters; the runner's path check allowed neither, and no test reached it).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createSitesRunner } from "../../host/src/sites-runner/server.ts";
import { unixSocketHttp, type DockerHttp } from "../../sandbox/src/docker.ts";

/** A real-shaped Space id: `spc_` and 24 hex, as the Space makes them. */
export const spaceId = (): string =>
  `spc_${[...Array(24)].map(() => Math.floor(Math.random() * 16).toString(16)).join("")}`;

export async function dockerThroughRunner(socket = "/var/run/docker.sock"): Promise<{
  http: DockerHttp;
  refused: string[];
  close(): Promise<void>;
}> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-runner-heavy-"));
  const listen = path.join(dir, "runner.sock");
  const refused: string[] = [];
  const runner = createSitesRunner({
    dockerSocket: socket,
    listen,
    token: "heavy",
    log: (l) => {
      if (/refused/i.test(l)) refused.push(l);
    },
  });
  await runner.listening;
  return {
    http: unixSocketHttp(listen, undefined, () => ({ authorization: "Bearer heavy" })),
    refused,
    close: async () => {
      await runner.close();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}
