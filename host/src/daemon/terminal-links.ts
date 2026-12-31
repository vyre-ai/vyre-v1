// A server reaches its people's own computers over the link they dial (compute/device-link.ts): what the terminal host seam is given for it.
import type { ComputeStream } from "../routes/compute-stream.ts";
import type { createTerminalHostSeam } from "../seams/terminal-host.ts";
import type { HostDb } from "./sqlite.ts";

export function terminalLinks(stream: () => ComputeStream, db: () => HostDb): NonNullable<Parameters<typeof createTerminalHostSeam>[0]["links"]> {
  return {
    devices: (p) => stream().devices(p),
    shell: (node, spec) => stream().shell(node, spec),
    personOf: (deviceId) =>
      (db().all("SELECT person FROM devices_device WHERE id = ? AND revokedAt IS NULL AND deleted_at IS NULL", deviceId)[0] as { person?: string } | undefined)?.person ?? null,
  };
}
