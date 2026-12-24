// Shared by the agent folder tests: a booted Space on a fake machine, and the shapes of the answers they read.
import { fakePlatform } from "../src/platform/index.ts";
import type { FetchFn } from "../src/platform/probes.ts";
import { loadConfig } from "../src/daemon/config.ts";
import { startDaemon } from "../src/daemon/daemon.ts";
import type { Daemon } from "../src/daemon/daemon.ts";

const caddyFetch: FetchFn = () =>
  Promise.resolve({
    ok: true,
    status: 200,
    headers: { get: () => null },
    text: () => Promise.resolve('{"apps":{"http":{}}}'),
  });
export const KEYS = {
  personKeyByPassword: "cGVyc29uLWJ5LXBhc3N3b3Jk",
  publicKey: "cHVibGljLWtleQ==",
  privateKeyWrapped: "cHJpdmF0ZS13cmFwcGVk",
  spaceKeys: [{ epoch: 1, wrapped: "c3BhY2Uta2V5LTE=" }],
};
export const PASSWORD = "correct horse battery staple 9";
export const SPACE = "spc_agentfolders";

export function bootOn(dir: string): Promise<Daemon> {
  return startDaemon({
    config: loadConfig(
      [
        "--data-dir",
        dir,
        "--port",
        "0",
        "--space",
        SPACE,
        "--space-name",
        "Folders Co",
        "--address",
        "team.example.com",
      ],
      {},
      "1.2.3",
    ),
    platform: fakePlatform({
      os: "linux",
      hostname: "agent-folders",
      free: 80e9,
      commands: {
        [`findmnt -n -o SOURCE --target ${dir}`]: { stdout: "/dev/mapper/vyre\n" },
        "lsblk -s -n -o TYPE /dev/mapper/vyre": { stdout: "crypt\ndisk\n" },
        "docker info --format {{.ServerVersion}}": { stdout: "27.1.1\n" },
      },
    }),
    fetch: caddyFetch,
    intervals: { fast: 3_600_000, slow: 3_600_000, encryption: 3_600_000, commands: 3_600_000, hooks: 3_600_000 },
  });
}

/** the fields this test reads, over all the calls it makes */
export interface Data {
  session: { token: string };
  link: string;
  token: string;
  personId: string;
  agent: { agentId: string; folderId: string };
  file: { fileId: string };
  folder: { folderId: string };
  files: { name: string; fileId: string }[];
  folders: unknown[];
  thread: { threadId: string };
  projectId: string;
  recordId: string;
  text: string;
  agentId?: string;
  requests?: unknown[];
  people?: unknown[];
  privateAgents?: number;
  paused?: boolean;
  pausesPrivateAgents?: number;
  items: { kind: string; count: number }[];
  routine: { routineId: string };
  group: { id: string };
}
export type Reply = { status: number; data?: Data; error?: { code: string; message: string } };
