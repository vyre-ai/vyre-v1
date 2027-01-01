// Whether this computer takes commands from a Space it is linked to, and how it runs them (compute/device-link.ts).
import os from "node:os";
import { commandEnv, machineShell } from "../seams/terminal-host.ts";
import { createComputerAccess, macAsk } from "../compute/computer-access.ts";
import type { DeviceShell } from "../compute/device-shell.ts";

export function deviceShellFor(own: DeviceShell | undefined, dataDir: string) {
  // which Spaces may run commands here: asked on this computer's own screen, the first time
  const computerAccess = createComputerAccess({ dataDir, ask: process.platform === "darwin" ? macAsk : null });
  return (l: { address: string; name: string }): { shell?: DeviceShell } =>
    own
      ? { shell: own }
      : process.platform === "win32"
        ? {}
        : {
            shell: {
              run: machineShell(commandEnv(process.env)),
              home: os.homedir(),
              allowed: (person, justAsked) => computerAccess.allowed(l.address, l.name, person, justAsked),
            },
          };
}
