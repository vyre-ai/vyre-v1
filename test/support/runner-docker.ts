// A Docker engine the way vyred sees it on a Team server: through the sites runner and its policy, never the socket itself. The heavy tests that used the socket directly passed with names the runner
// then refused (rc.44: the per-Space browser network "vyre-sbrowser-spc_<24 hex>net" has an underscore and is 45 characters; the runner's path check allowed neither, and no test reached it).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createSitesRunner } from "../../host/src/sites-runner/server.ts";
import { createDockerApi, unixSocketHttp, type DockerHttp } from "../../sandbox/src/docker.ts";

/** A real-shaped Space id: `spc_` and 24 hex, as the Space makes them. */
export const spaceId = (): string =>
  `spc_${[...Array(24)].map(() => Math.floor(Math.random() * 16).toString(16)).join("")}`;

export async function dockerThroughRunner(socket = "/var/run/docker.sock"): Promise<{
  http: DockerHttp;
  refused: string[];
  dir: string;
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
      if (process.env["VYRE_RUNNER_LOG"] === "1") console.error(l);
    },
  });
  await runner.listening;
  runner.server.unref();
  return {
    http: unixSocketHttp(listen, undefined, () => ({ authorization: "Bearer heavy" })),
    refused,
    dir: listen,
    close: async () => {
      await runner.close();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

/**
 * The Space browser the way a Team server runs it: its Docker calls go through the runner, behind a real-shaped Space id, with a stand-in for vyred (a container labelled vyre.ingress, made on the socket as the install makes the real one)
 * that the runner joins to the browser's network. `options` goes into createDockerSpaceBrowser as it is; the test keeps its own socket for looking at containers and cleaning up.
 */
export async function browserViaRunner(image: string): Promise<{
  name: string;
  options: { api: ReturnType<typeof createDockerApi>; http: DockerHttp; runner: { ingress: string } };
  refused: string[];
  close(): Promise<void>;
}> {
  const direct = unixSocketHttp();
  const r = await dockerThroughRunner();
  const ingress = `vyre-ingress-${process.pid}${Math.random().toString(36).slice(2, 6)}`;
  let made: Promise<void> | null = null;
  // made on the first network call: by then the test has built or pulled its image
  const ensure = (): Promise<void> => {
    made ??= (async () => {
      const c = await direct({
        method: "POST",
        path: "/containers/create",
        query: { name: ingress },
        json: { Image: image, Entrypoint: ["sleep", "7200"], Labels: { "vyre.ingress": "1" } },
      });
      if (c.status !== 201) throw new Error(`the stand-in ingress was not made (${c.status})`);
      await direct({ method: "POST", path: `/containers/${ingress}/start` });
    })();
    return made;
  };
  const http: DockerHttp = async (req) => {
    if (/^\/networks\//.test(req.path) && req.method === "POST") await ensure();
    return r.http(req);
  };
  return {
    name: `vyre-sbrowser-${spaceId()}`,
    options: { api: createDockerApi(http), http, runner: { ingress } },
    refused: r.refused,
    close: async () => {
      await direct({ method: "DELETE", path: `/containers/${ingress}`, query: { force: "true" } }).catch(
        () => undefined,
      );
      await r.close();
    },
  };
}

/**
 * A Docker http for a test that keeps its own setup but must reach the engine as vyred does on a Team server: through the runner, started on the first call and gone with the process.
 * Look at containers and clean up on the socket (unixSocketHttp) when the test needs what the runner refuses by design.
 */
export function runnerHttp(socket = "/var/run/docker.sock"): DockerHttp {
  let up: Promise<DockerHttp> | null = null;
  return async (req) => {
    up ??= (async () => {
      const r = await dockerThroughRunner(socket);
      process.once("exit", () => {
        try {
          fs.rmSync(path.dirname(r.dir), { recursive: true, force: true });
        } catch {
          // the temp folder is already gone
        }
      });
      return r.http;
    })();
    return (await up)(req);
  };
}

/**
 * A whole daemon the way a Team server runs it: told the runner's socket (and the ingress container's name), so computers, workspaces and the Space browser reach Docker through the runner's policy. The token is written beside the socket, where the daemon reads it.
 * Pass `sitesRunnerSocket` to boot() and set process.env.VYRE_INGRESS_CONTAINER to `ingress`; `close` removes both.
 */
export async function daemonRunner(image: string): Promise<{
  sitesRunnerSocket: string;
  ingress: string;
  refused: string[];
  close(): Promise<void>;
}> {
  const direct = unixSocketHttp();
  const r = await dockerThroughRunner();
  fs.writeFileSync(path.join(path.dirname(r.dir), "token"), "heavy");
  const ingress = `vyre-ingress-${process.pid}${Math.random().toString(36).slice(2, 6)}`;
  const c = await direct({
    method: "POST",
    path: "/containers/create",
    query: { name: ingress },
    json: { Image: image, Entrypoint: ["sleep", "7200"], Labels: { "vyre.ingress": "1" } },
  });
  if (c.status !== 201) throw new Error(`the stand-in ingress was not made (${c.status})`);
  await direct({ method: "POST", path: `/containers/${ingress}/start` });
  return {
    sitesRunnerSocket: r.dir,
    ingress,
    refused: r.refused,
    close: async () => {
      await direct({ method: "DELETE", path: `/containers/${ingress}`, query: { force: "true" } }).catch(
        () => undefined,
      );
      await r.close();
    },
  };
}
